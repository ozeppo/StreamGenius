#!/usr/bin/env bash
# Installs StreamGenius without Docker, as a systemd service, on Ubuntu or Debian.
# Used inside the Proxmox container. Run it again to update.
set -euo pipefail

REPO="${SG_REPO:-https://github.com/ozeppo/StreamGenius.git}"
BRANCH="${SG_BRANCH:-main}"
APP=/opt/streamgenius DATA=/var/lib/streamgenius NODE=/opt/node ENV_FILE=/etc/streamgenius.env

say() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Run this as root."
command -v apt-get >/dev/null || die "This script supports Ubuntu and Debian."
export DEBIAN_FRONTEND=noninteractive

say "Installing ffmpeg and tools"
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl git xz-utils ffmpeg libchromaprint-tools >/dev/null

case "$(dpkg --print-architecture)" in amd64) arch=x64 ;; arm64) arch=arm64 ;; *) die "StreamGenius needs a 64-bit Intel, AMD or ARM processor." ;; esac
sums=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt)
line=$(grep "linux-$arch.tar.xz\$" <<<"$sums") || die "Could not find Node.js 22 for this processor."
file=${line##* } version=$(cut -d- -f2 <<<"${line##* }")
if [ "$("$NODE/bin/node" -v 2>/dev/null || true)" != "$version" ]; then
  say "Installing Node.js $version"
  tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
  curl -fsSL "https://nodejs.org/dist/$version/$file" -o "$tmp/$file"
  (cd "$tmp" && sha256sum -c --quiet <<<"$line") || die "The Node.js download is damaged."
  mkdir "$tmp/node" && tar -xJf "$tmp/$file" -C "$tmp/node" --strip-components 1
  rm -rf "$NODE" && mv "$tmp/node" "$NODE"
fi
export PATH="$NODE/bin:$PATH"

if [ -d "$APP/.git" ]; then
  say "Updating StreamGenius"
  git -C "$APP" fetch -q --depth 1 origin "$BRANCH"
  git -C "$APP" checkout -q --detach FETCH_HEAD || die "Files in $APP were changed by hand. Undo the changes there, then run this again."
else
  say "Downloading StreamGenius"
  git clone -q --depth 1 --branch "$BRANCH" "$REPO" "$APP"
fi
say "Building (this takes a few minutes)"
cd "$APP"
npm ci --no-audit --no-fund --loglevel=error
npm run build --silent
# After the build only the server's own packages are needed.
rm -rf node_modules
npm ci --omit=dev --workspace server --no-audit --no-fund --loglevel=error

id streamgenius >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin streamgenius
install -d -o streamgenius -g streamgenius -m 750 "$DATA"
[ -f "$ENV_FILE" ] || printf 'PORT=8420\nDATA_DIR=%s\nMUSIC_DIR=/music\nTRUST_PROXY=false\nMAX_UPLOAD_MB=1024\n' "$DATA" >"$ENV_FILE"
mkdir -p /music

cat >/etc/systemd/system/streamgenius.service <<EOF
[Unit]
Description=StreamGenius
After=network-online.target
Wants=network-online.target

[Service]
User=streamgenius
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production
WorkingDirectory=$APP
ExecStart=$NODE/bin/node --disable-warning=ExperimentalWarning server/src/main.ts
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
cat >/usr/local/bin/streamgenius-update <<EOF
#!/bin/sh
SG_BRANCH="\${SG_BRANCH:-$BRANCH}" SG_REPO="\${SG_REPO:-$REPO}" exec bash $APP/scripts/install-native.sh
EOF
chmod +x /usr/local/bin/streamgenius-update
systemctl daemon-reload
systemctl enable -q streamgenius
systemctl restart streamgenius

port=$(sed -n 's/^PORT=//p' "$ENV_FILE")
for _ in $(seq 60); do
  if systemctl is-active -q streamgenius && curl -fs --noproxy '*' "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
    say "StreamGenius is running: http://$(hostname -I | awk '{print $1}'):$port"
    exit 0
  fi
  sleep 1
done
journalctl -u streamgenius -n 30 --no-pager || true
die "StreamGenius did not start. The lines above say why."
