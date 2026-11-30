#!/usr/bin/env python3
"""Upload static payloads to the production R2 mirror.

The script is a no-op outside credentialed deployments. Release and builder keys are
immutable by name; the rest revalidate daily (see cache_control). Existing objects are
skipped only when their MD5 entity tag matches the local bytes. Nothing is deleted: a
pruned release stays readable for tabs that still name it (docs/platform/publishing.md).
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
# Release folders are named version+hash and builder files carry a hash of their bytes, so a key
# under these prefixes can only ever hold one body.
IMMUTABLE_PREFIXES = ("catalog/apps/", "preinstalled/apps/", "builder/")
# v2 names one model and texture set. A day-cached mirror model can meet the origin's newer
# textures, so a change to either bumps it here, in packages/shell/main.ts and in index.html.
MODEL = "model/v2/iPhone_Duo_Render.usdc"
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
    # Only the model document: the shell loads its textures from the origin (packages/shell/main.ts).
    model = CLIENT / "model/iPhone_Duo_Render.usdc"
    if model.exists():
        yield model, MODEL
    for prefix in ["blog", "builder"]:
        base = CLIENT / prefix
        if base.exists():
            for path in base.rglob("*"):
                # builder/runtime.js is a build intermediate the page never fetches, and the
                # only builder file whose name does not change with its bytes.
                if path.is_file() and path.relative_to(CLIENT).as_posix() != "builder/runtime.js":
                    yield path, path.relative_to(CLIENT).as_posix()


def cache_control(key: str) -> str:
    return IMMUTABLE if key.startswith(IMMUTABLE_PREFIXES) else REVALIDATED


def retried(call):
    """A transient edge error or rate limit on one of hundreds of requests should not fail the deploy."""
    for attempt in range(4):
        try:
            return call()
        except urllib.error.HTTPError as error:
            if (error.code < 500 and error.code != 429) or attempt == 3:
                raise
        except OSError:  # URLError, socket timeouts and resets
            if attempt == 3:
                raise
        time.sleep(2**attempt)


def sign(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


class R2:
    def __init__(self):
        data = json.loads(self.api("GET", f"/accounts/{ACCOUNT}/tokens/verify").decode())
        self.access = data["result"]["id"]
        self.secret = hashlib.sha256(TOKEN.encode()).hexdigest()
        self.host = f"{ACCOUNT}.r2.cloudflarestorage.com"

    def api(self, method: str, path: str):
        req = urllib.request.Request(
            f"https://api.cloudflare.com/client/v4{path}",
            method=method,
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        return retried(lambda: urllib.request.urlopen(req, timeout=60).read())

    def existing(self):
        objects = {}
        cursor = ""
        while True:
            query = "per_page=1000" + (f"&cursor={urllib.parse.quote(cursor)}" if cursor else "")
            data = json.loads(self.api("GET", f"/accounts/{ACCOUNT}/r2/buckets/{BUCKET}/objects?{query}"))
            for obj in data.get("result") or []:
                objects[obj["key"]] = obj
            info = data.get("result_info") or {}
            if not info.get("is_truncated") or not info.get("cursor"):
                return objects
            cursor = info["cursor"]

    def put(self, key: str, data: bytes, content_type: str, encoding=None):
        headers = {"content-type": content_type, "cache-control": cache_control(key)}
        if encoding:
            headers["content-encoding"] = encoding
        return self.request("PUT", key, data, headers).status

    def stored_headers(self, key: str):
        """The object's stored Cache-Control, Content-Type and Content-Encoding (the listing lacks them)."""
        headers = self.request("HEAD", key).headers
        return headers.get("cache-control"), headers.get("content-type"), headers.get("content-encoding")

    def request(self, method: str, key: str, data: bytes = b"", extra=None):
        payload = hashlib.sha256(data).hexdigest()
        now = datetime.datetime.now(datetime.timezone.utc)
        amz = now.strftime("%Y%m%dT%H%M%SZ")
        date = now.strftime("%Y%m%d")
        headers = {"host": self.host, "x-amz-content-sha256": payload, "x-amz-date": amz, **(extra or {})}
        signed = ";".join(sorted(headers))
        canonical_headers = "".join(f"{name}:{headers[name]}\n" for name in sorted(headers))
        path = "/" + BUCKET + "/" + "/".join(urllib.parse.quote(part, safe="") for part in key.split("/"))
        canonical = method + "\n" + path + "\n\n" + canonical_headers + "\n" + signed + "\n" + payload
        scope = f"{date}/auto/s3/aws4_request"
        string = "AWS4-HMAC-SHA256\n" + amz + "\n" + scope + "\n" + hashlib.sha256(canonical.encode()).hexdigest()
        key_sign = sign(("AWS4" + self.secret).encode(), date)
        for part in ["auto", "s3", "aws4_request"]:
            key_sign = sign(key_sign, part)
        signature = hmac.new(key_sign, string.encode(), hashlib.sha256).hexdigest()
        headers["Authorization"] = (
            f"AWS4-HMAC-SHA256 Credential={self.access}/{scope}, SignedHeaders={signed}, Signature={signature}"
        )
        req = urllib.request.Request(
            "https://" + self.host + path, data=data if method == "PUT" else None, headers=headers, method=method
        )
        return urllib.request.urlopen(req, timeout=120)


def main():
    if not ACCOUNT or not TOKEN:
        print("cdn: CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN absent; skipping upload")
        return 0
    if not CLIENT.exists():
        print(f"cdn: missing static output {CLIENT}", file=sys.stderr)
        return 1
    r2 = R2()
    existing = r2.existing()
    def stored_headers(key):
        # The listing can lag a delete; an object HEAD cannot find is simply uploaded again.
        try:
            return retried(lambda: r2.stored_headers(key))
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None, None, None
            raise

    uploads = []
    unchanged = []
    conflicts = []
    seen = set()
    for path, key in sorted(set(items())):
        if key in seen:
            continue
        seen.add(key)
        data = path.read_bytes()
        encoding = None
        if key == MODEL:
            data = gzip.compress(data, compresslevel=9, mtime=0)
            encoding = "gzip"
        # Every object goes up in one PUT, so R2's entity tag is the body's MD5. A multipart
        # upload would break that (its tag is not an MD5) and the object would re-upload each run.
        etag = hashlib.md5(data).hexdigest()
        stored = existing.get(key, {}).get("etag", "").strip('"')
        if stored and stored != etag and cache_control(key) == IMMUTABLE:
            # A content-named key never changes body: browsers and the edge may hold the old one
            # for a year. Keep it; the shell's hash check falls back to the origin's copy.
            conflicts.append(key)
            continue
        content_type = TYPES.get(path.suffix) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        item = (key, data, content_type, encoding)
        # Same bytes: re-sending them is safe even under an immutable key, so the headers decide.
        (unchanged if stored == etag else uploads).append(item)

    def normal(value):
        # Directive order and spacing carry no meaning, so neither forces a re-upload.
        return ",".join(sorted((value or "").lower().replace(" ", "").split(",")))

    def current(item):
        key, _, content_type, encoding = item
        stored = stored_headers(key)
        return [normal(v) for v in stored] == [normal(cache_control(key)), normal(content_type), normal(encoding)]

    # Every unchanged object's stored Cache-Control, Content-Type and Content-Encoding are checked
    # (a HEAD each), so headers set by an earlier upload are corrected once and then left alone.
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        stale = [item for item, ok in zip(unchanged, pool.map(current, unchanged)) if not ok]
    uploads += stale

    def put(item):
        key, data, content_type, encoding = item
        retried(lambda: r2.put(key, data, content_type, encoding))
        return len(data)

    done = 0
    bytes_sent = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for size in pool.map(put, uploads):
            done += 1
            bytes_sent += size
            if done % 50 == 0:
                print(f"cdn: {done}/{len(uploads)} objects")
    print(
        f"cdn: uploaded {done - len(stale)} changed objects and re-sent {len(stale)} for their headers "
        f"({bytes_sent} bytes); {len(unchanged) - len(stale)} unchanged"
    )
    if conflicts:
        # Readers still get these from the origin after a failed hash check, one wasted request each.
        print(f"cdn: {len(conflicts)} immutable keys changed bytes and kept the published object:", file=sys.stderr)
        for key in conflicts:
            print(f"cdn:   {key}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except urllib.error.HTTPError as error:
        print(f"cdn: upload failed with HTTP {error.code}: {error.read().decode()[:500]}", file=sys.stderr)
        raise SystemExit(1)
