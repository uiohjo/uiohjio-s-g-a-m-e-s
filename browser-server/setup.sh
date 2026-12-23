#!/usr/bin/env bash
# Sets up the browser server on a fresh Ubuntu server with its own address. Safe to run again.
#   ./setup.sh browser.example.com name1 name2 ...
# Needs: the address already points at this server, and ports 80 and 443 are open.
set -euo pipefail
cd "$(dirname "$0")"
say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }

DOMAIN=${1:-}; [ $# -gt 0 ] && shift
[[ $DOMAIN =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || stop "give the address first, in small letters, like: ./setup.sh browser.example.com max"
for n in "$@"; do [[ $n =~ ^[a-z0-9]{1,20}$ ]] || stop "'$n' is not a usable name. Use 1 to 20 small letters and digits."; done
command -v apt-get >/dev/null || stop "this script is for Ubuntu. On another system, follow README.md."
getent hosts "$DOMAIN" >/dev/null || stop "$DOMAIN does not point anywhere yet. Add the DNS record, wait a few minutes, and run this again."

say "Installing Docker"
sudo apt-get update -q
sudo apt-get install -y -q docker.io docker-compose-v2 docker-buildx cron
dc() { sudo docker compose "$@"; }

if [ -f .env ]; then say "Keeping the settings in .env"
  grep -qx "DOMAIN=$DOMAIN" .env || stop ".env is for another address. Change DOMAIN in it, or delete the file, and run this again."
else say "Writing .env"
  gb=$(($(awk '/^MemTotal/ {print $2}' /proc/meminfo) / 1048576)); mem=$((gb > 4 ? gb - 2 : 2))
  printf 'DOMAIN=%s\nCOMPOSE_PROFILES=web\nMAX_PEOPLE=%s\nMEMORY=%sg\n' "$DOMAIN" "$(($# > 3 ? $# : 3))" "$mem" > .env
  cat .env
fi

say "Building (this takes a few minutes)"
dc build --pull browser

say "Checking that Chromium starts with its sandbox on"
works() { dc run --rm -T --no-deps browser sh -c 'timeout 40 "$CHROME" --headless=new --disable-dev-shm-usage --user-data-dir=/tmp/check --dump-dom "data:text/html,<b>works</b>" 2>/dev/null | grep -q "<b>works"' </dev/null; }
if works; then echo "It does."
else
  # Ubuntu 23.10 and later can refuse the calls the sandbox is made of. This server has no other job, so allow them: a working sandbox is worth more.
  echo "Not yet. Allowing the calls it needs (kernel.apparmor_restrict_unprivileged_userns=0)."
  echo 'kernel.apparmor_restrict_unprivileged_userns=0' | sudo tee /etc/sysctl.d/60-uiohjo-browser.conf >/dev/null
  sudo sysctl -q -p /etc/sysctl.d/60-uiohjo-browser.conf || true
  works || stop "Chromium still does not start. Send the developer what this shows: sudo docker compose run --rm browser sh -c '\"\$CHROME\" --headless=new --dump-dom about:blank'"
  echo "It does now."
fi

say "Starting"
dc up -d

say "Updating every Monday at 04:30 (server time)"
printf 'PATH=/usr/sbin:/usr/bin:/sbin:/bin\n30 4 * * 1 root "%s/update.sh" > /var/log/uiohjo-browser-update.log 2>&1\n' "$PWD" | sudo tee /etc/cron.d/uiohjo-browser >/dev/null

have=$(dc exec -T browser node src/keys.mjs list </dev/null)
for n in "$@"; do
  if grep -q "^$n " <<<"$have"; then say "$n has a key already"; else say "Connection code for $n"; dc exec -T browser node src/keys.mjs add "$n" </dev/null; fi
done

say "Done. Open https://$DOMAIN in a normal browser: it should say that the server is running. The first time can take a minute."
