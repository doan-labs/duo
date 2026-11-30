#!/bin/sh
set -eu

apt-get update -qq
apt-get install -y -qq python3 python3-venv git imagemagick >/dev/null
(git rev-parse --git-dir >/dev/null 2>&1 || git init -q)
(git remote get-url origin >/dev/null 2>&1 || git remote add origin https://github.com/doan-labs/duo.git)
# Only the upload holds the Cloudflare credentials. The build decodes community icons with
# ImageMagick and runs package scripts; none of that should see a token that can write the CDN.
# This checkout has no Git history, so unchanged bundled apps reuse the live release.json
# instead of taking a new build time (scripts/build-app.ts, publishedRelease). The build fails if
# the live site cannot be checked; set DUO_PUBLISHED_ORIGIN to an empty value to deploy without reuse.
export DUO_PUBLISHED_ORIGIN="${DUO_PUBLISHED_ORIGIN-https://duo.doan-labs.com}"
# A deploy that uploaded but never published leaves its release.json only on the mirror.
export DUO_PUBLISHED_MIRROR="${DUO_PUBLISHED_MIRROR-https://cdn.duo.doan-labs.com}"
cdn_account="${CLOUDFLARE_ACCOUNT_ID:-}"
cdn_token="${CLOUDFLARE_API_TOKEN:-}"
unset CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN
python3 -m venv /tmp/usd
/tmp/usd/bin/pip install -q usd-core pillow
/tmp/usd/bin/python scripts/prepare-model.py
# The site build runs the shell build itself (packages/web/scripts/simulator.ts).
(cd packages/web && bun run build)
# The mirror is a cache: every reader falls back to this site's own copy, so a failed upload
# warns instead of blocking the deploy. Only the model document is mirrored; its textures stay
# on this site (packages/shell/main.ts).
CLOUDFLARE_ACCOUNT_ID="$cdn_account" CLOUDFLARE_API_TOKEN="$cdn_token" python3 scripts/upload-cdn.py ||
  echo "cdn: mirror upload failed; the site serves its own copies until the next deploy" >&2
chown -R 1000:1000 packages/web/dist/client
