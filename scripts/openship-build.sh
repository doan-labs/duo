#!/bin/sh
set -eu

apt-get update -qq
apt-get install -y -qq python3 python3-venv git imagemagick >/dev/null
(git rev-parse --git-dir >/dev/null 2>&1 || git init -q)
(git remote get-url origin >/dev/null 2>&1 || git remote add origin https://github.com/doan-labs/duo.git)
python3 -m venv /tmp/usd
/tmp/usd/bin/pip install -q usd-core pillow
/tmp/usd/bin/python scripts/prepare-model.py
bun run build
(cd packages/web && bun run build)
python3 scripts/upload-cdn.py
chown -R 1000:1000 packages/web/dist/client
