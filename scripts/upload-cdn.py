#!/usr/bin/env python3
"""Upload static payloads to the production R2 mirror.

The script is a no-op outside credentialed deployments. Release and builder keys are
immutable by name; the rest revalidate daily (see cache_control). Existing objects are
skipped only when their MD5 entity tag matches the local bytes.
"""

import concurrent.futures
import datetime
import gzip
import hashlib
import hmac
import json
import mimetypes
import os
from pathlib import Path
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
CLIENT = ROOT / "packages/web/dist/client"
BUCKET = os.environ.get("DUO_CDN_BUCKET", "duo-cdn")
ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN", "")
IMMUTABLE = "public, max-age=31536000, immutable"
# Keys whose bytes can change without the key changing: blog media, the model, and display
# thumbs derived by the current icon settings. They revalidate daily instead of never.
REVALIDATED = "public, max-age=86400"
# Release folders are named version+hash and builder files by content hash or compiler version,
# so a key under these prefixes can only ever hold one body.
IMMUTABLE_PREFIXES = ("catalog/apps/", "preinstalled/apps/", "builder/")
TYPES = {
    ".avif": "image/avif",
    ".html": "text/html; charset=utf-8",
    ".json": "application/json",
    ".mp4": "video/mp4",
    ".usdc": "application/octet-stream",
    ".wasm": "application/wasm",
    ".webp": "image/webp",
}


def items():
    for prefix in ["catalog/apps", "catalog/thumbs", "preinstalled/apps"]:
        base = CLIENT / prefix
        if base.exists():
            for path in base.rglob("*"):
                if path.is_file():
                    yield path, path.relative_to(CLIENT).as_posix()
    model = CLIENT / "model"
    if model.exists():
        for path in model.rglob("*"):
            if path.is_file():
                yield path, f"model/v2/{path.relative_to(model).as_posix()}"
    for prefix in ["blog", "builder"]:
        base = CLIENT / prefix
        if base.exists():
            for path in base.rglob("*"):
                if path.is_file():
                    yield path, path.relative_to(CLIENT).as_posix()


def cache_control(key: str) -> str:
    return IMMUTABLE if key.startswith(IMMUTABLE_PREFIXES) else REVALIDATED


def sign(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


class R2:
    def __init__(self):
        data = json.loads(
            self.api("GET", f"/accounts/{ACCOUNT}/tokens/verify").read().decode()
        )
        self.access = data["result"]["id"]
        self.secret = hashlib.sha256(TOKEN.encode()).hexdigest()
        self.host = f"{ACCOUNT}.r2.cloudflarestorage.com"

    def api(self, method: str, path: str):
        req = urllib.request.Request(
            f"https://api.cloudflare.com/client/v4{path}",
            method=method,
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        return urllib.request.urlopen(req, timeout=60)

    def existing(self):
        objects = {}
        cursor = ""
        while True:
            query = "per_page=1000" + (f"&cursor={urllib.parse.quote(cursor)}" if cursor else "")
            data = json.loads(self.api("GET", f"/accounts/{ACCOUNT}/r2/buckets/{BUCKET}/objects?{query}").read())
            for obj in data.get("result") or []:
                objects[obj["key"]] = obj
            info = data.get("result_info") or {}
            if not info.get("is_truncated") or not info.get("cursor"):
                return objects
            cursor = info["cursor"]

    def put(self, key: str, data: bytes, content_type: str, encoding=None):
        payload = hashlib.sha256(data).hexdigest()
        now = datetime.datetime.now(datetime.timezone.utc)
        amz = now.strftime("%Y%m%dT%H%M%SZ")
        date = now.strftime("%Y%m%d")
        headers = {
            "host": self.host,
            "x-amz-content-sha256": payload,
            "x-amz-date": amz,
            "content-type": content_type,
            "cache-control": cache_control(key),
        }
        if encoding:
            headers["content-encoding"] = encoding
        signed = ";".join(sorted(headers))
        canonical_headers = "".join(f"{name}:{headers[name]}\n" for name in sorted(headers))
        path = "/" + BUCKET + "/" + "/".join(urllib.parse.quote(part, safe="") for part in key.split("/"))
        canonical = "PUT\n" + path + "\n\n" + canonical_headers + "\n" + signed + "\n" + payload
        scope = f"{date}/auto/s3/aws4_request"
        string = "AWS4-HMAC-SHA256\n" + amz + "\n" + scope + "\n" + hashlib.sha256(canonical.encode()).hexdigest()
        key_sign = sign(("AWS4" + self.secret).encode(), date)
        for part in ["auto", "s3", "aws4_request"]:
            key_sign = sign(key_sign, part)
        signature = hmac.new(key_sign, string.encode(), hashlib.sha256).hexdigest()
        headers["Authorization"] = (
            f"AWS4-HMAC-SHA256 Credential={self.access}/{scope}, SignedHeaders={signed}, Signature={signature}"
        )
        req = urllib.request.Request("https://" + self.host + path, data=data, headers=headers, method="PUT")
        return urllib.request.urlopen(req, timeout=120).status


def main():
    if not ACCOUNT or not TOKEN:
        print("cdn: CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN absent; skipping upload")
        return 0
    if not CLIENT.exists():
        print(f"cdn: missing static output {CLIENT}", file=sys.stderr)
        return 1
    r2 = R2()
    existing = r2.existing()
    uploads = []
    seen = set()
    for path, key in sorted(set(items())):
        if key in seen:
            continue
        seen.add(key)
        data = path.read_bytes()
        encoding = None
        if key == "model/v2/iPhone_Duo_Render.usdc":
            data = gzip.compress(data, compresslevel=9, mtime=0)
            encoding = "gzip"
        etag = hashlib.md5(data).hexdigest()
        current = existing.get(key, {})
        # Same bytes are skipped unless the listing shows a different cache policy, so objects
        # first uploaded as immutable pick up the revalidated header once.
        cached = (current.get("http_metadata") or {}).get("cacheControl")
        if current.get("etag", "").strip('"') == etag and cached in (None, cache_control(key)):
            continue
        content_type = TYPES.get(path.suffix) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        uploads.append((key, data, content_type, encoding))

    def put(item):
        key, data, content_type, encoding = item
        # A transient edge error on one of hundreds of objects should not fail the deployment.
        for attempt in range(4):
            try:
                r2.put(key, data, content_type, encoding)
                return key, len(data)
            except urllib.error.HTTPError as error:
                if error.code < 500 or attempt == 3:
                    raise
            except urllib.error.URLError:
                if attempt == 3:
                    raise
            time.sleep(2**attempt)

    done = 0
    bytes_sent = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for key, size in pool.map(put, uploads):
            done += 1
            bytes_sent += size
            if done % 50 == 0:
                print(f"cdn: {done}/{len(uploads)} objects")
    print(f"cdn: uploaded {done} changed objects ({bytes_sent} bytes); {len(seen) - done} unchanged")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except urllib.error.HTTPError as error:
        print(f"cdn: upload failed with HTTP {error.code}: {error.read().decode()[:500]}", file=sys.stderr)
        raise SystemExit(1)
