#!/usr/bin/env bash
# Rebuilds the browser server with the newest Chromium and restarts it. Tabs come back; if the build fails, the old one keeps running.
set -euo pipefail
cd "$(dirname "$0")"
sudo docker compose build --pull --no-cache browser
sudo docker compose pull --ignore-buildable -q || echo "Could not fetch the other programs; keeping the ones here."
sudo docker compose up -d
sudo docker image prune -f
