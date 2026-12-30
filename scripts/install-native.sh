#!/usr/bin/env bash
# Installs StreamGenius without Docker, as a systemd service, on Ubuntu or Debian.
# Used inside the Proxmox container. Run it again to update.
set -euo pipefail

REPO="${SG_REPO:-https://github.com/ozeppo/StreamGenius.git}"
BRANCH="${SG_BRANCH:-main}"
APP=/opt/streamgenius DATA=/var/lib/streamgenius STATE=/var/lib/streamgenius-update NODE=/opt/node ENV_FILE=/etc/streamgenius.env

say() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Run this as root."
command -v apt-get >/dev/null || die "This script supports Ubuntu and Debian."
export DEBIAN_FRONTEND=noninteractive

# The new version is prepared next to the one in use, which keeps running until the new one is ready.
SRC="${SG_SRC:-}"
if [ -z "$SRC" ]; then
  if ! command -v git >/dev/null; then apt-get update -qq; apt-get install -y -qq --no-install-recommends ca-certificates git >/dev/null; fi
  if [ -d "$APP/.git" ]; then
    git -C "$APP" diff --quiet HEAD || die "Files in $APP were changed by hand. Undo the changes there, then run this again."
  elif [ -e "$APP" ] && [ -n "$(ls -A "$APP")" ]; then die "$APP already exists and is not StreamGenius."; fi
  say "Downloading StreamGenius"
  rm -rf "$APP.new"
  git clone -q --depth 1 --branch "$BRANCH" "$REPO" "$APP.new"
  # The new version may need other steps, so its own script goes on from here.
  SG_SRC="$APP.new" exec bash "$APP.new/scripts/install-native.sh"
fi
tmp=""
trap 'rm -rf "$APP.new" ${tmp:+"$tmp"}' EXIT

say "Installing ffmpeg and tools"
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl git xz-utils ffmpeg libchromaprint-tools >/dev/null

case "$(dpkg --print-architecture)" in amd64) arch=x64 ;; arm64) arch=arm64 ;; *) die "StreamGenius needs a 64-bit Intel, AMD or ARM processor." ;; esac
sums=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt)
line=$(grep "linux-$arch.tar.xz\$" <<<"$sums") || die "Could not find Node.js 22 for this processor."
file=${line##* } version=$(cut -d- -f2 <<<"${line##* }")
if [ "$("$NODE/bin/node" -v 2>/dev/null || true)" != "$version" ]; then
  say "Installing Node.js $version"
  tmp=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/$version/$file" -o "$tmp/$file"
  (cd "$tmp" && sha256sum -c --quiet <<<"$line") || die "The Node.js download is damaged."
  mkdir "$tmp/node" && tar -xJf "$tmp/$file" -C "$tmp/node" --strip-components 1
  rm -rf "$NODE" && mv "$tmp/node" "$NODE"
fi
export PATH="$NODE/bin:$PATH"

say "Building (this takes a few minutes)"
cd "$SRC"
commit=$(git rev-parse HEAD)
failed="The new version could not be built. Nothing was changed."
npm ci --no-audit --no-fund --loglevel=error || die "$failed"
npm run build --silent || die "$failed"
# After the build only the server's own packages are needed.
rm -rf node_modules
npm ci --omit=dev --workspace server --no-audit --no-fund --loglevel=error || die "$failed"
git checkout -q -- .
printf '{"commit":"%s","repo":"%s","branch":"%s"}\n' "$commit" "$REPO" "$BRANCH" >build.json
cd /

id streamgenius >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin streamgenius
install -d -o streamgenius -g streamgenius -m 750 "$DATA"
[ -f "$ENV_FILE" ] || printf 'PORT=8420\nDATA_DIR=%s\nMUSIC_DIR=/music\nTRUST_PROXY=false\nMAX_UPLOAD_MB=1024\n' "$DATA" >"$ENV_FILE"
mkdir -p /music
install -d -m 755 "$STATE"

say "Starting"
rm -rf "$APP.old"
UNIT=/etc/systemd/system/streamgenius.service
[ ! -d "$APP/.git" ] || { mv "$APP" "$APP.old"; cp "$UNIT" "$APP.old/.unit" 2>/dev/null || true; }
[ ! -d "$APP" ] || rmdir "$APP"
mv "$SRC" "$APP"
cat >"$UNIT" <<EOF
[Unit]
Description=StreamGenius
After=network-online.target
Wants=network-online.target

[Service]
User=streamgenius
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production
Environment=UPDATE_DIR=$STATE
WorkingDirectory=$APP
ExecStart=$NODE/bin/node --disable-warning=ExperimentalWarning server/src/main.ts
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
port=$(sed -n 's/^PORT=//p' "$ENV_FILE")
start() {
  systemctl daemon-reload
  systemctl enable -q streamgenius
  systemctl reset-failed streamgenius 2>/dev/null || true
  systemctl restart streamgenius || return 1
  for _ in $(seq 60); do
    if systemctl is-active -q streamgenius && curl -fs --noproxy '*' "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then return 0; fi
    if systemctl is-failed -q streamgenius; then return 1; fi
    sleep 1
  done
  return 1
}
if ! start; then
  journalctl -u streamgenius -n 30 --no-pager || true
  if [ -d "$APP.old" ]; then
    say "Going back to the version before"
    rm -rf "$APP"
    mv "$APP.old" "$APP"
    [ ! -f "$APP/.unit" ] || mv "$APP/.unit" "$UNIT"
    start || die "The new version did not start, and neither did the one before. The lines above say why."
    die "The new version did not start, so the one before is running again."
  fi
  die "StreamGenius did not start. The lines above say why."
fi
rm -rf "$APP.old"
SG_REPO=$REPO SG_BRANCH=$BRANCH SG_DIR=$APP bash "$APP/scripts/setup-updater.sh" "$STATE" "$DATA/update-request" "$APP/scripts/install-native.sh"
say "StreamGenius is running: http://$(hostname -I | awk '{print $1}'):$port"
