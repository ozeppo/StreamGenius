#!/usr/bin/env bash
# Installs StreamGenius with Docker on Ubuntu or Debian. Run it again to update.
set -euo pipefail

REPO="${SG_REPO:-https://github.com/ozeppo/StreamGenius.git}"
BRANCH="${SG_BRANCH:-main}"
DIR="${SG_DIR:-/opt/streamgenius}"
ENV_FILE="$DIR/.env"

say() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'EOF'
Usage: sudo bash install-docker.sh [options]
  --music PATH   folder with your music (default: /srv/music)
  --data PATH    folder for the database, uploads and backups (default: /opt/streamgenius/data)
  --port N       port on this machine (default: 8420)
  --yes          do not ask, use the defaults for anything not given
Run it again at any time to update. Your settings and data are kept.
EOF
}

ARGS=("$@")
MUSIC="" DATA="" PORT="" YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --music|--data|--port) [ $# -ge 2 ] || die "$1 needs a value."; case "$1" in --music) MUSIC=$2 ;; --data) DATA=$2 ;; --port) PORT=$2 ;; esac; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) usage; die "Unknown option: $1" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "Run this as root: sudo bash $0"
[ -r /etc/os-release ] || die "This script supports Ubuntu and Debian."
. /etc/os-release
case "${ID:-}" in ubuntu|debian) ;; *) die "This script supports Ubuntu and Debian, not ${PRETTY_NAME:-this system}. With Docker installed you can use compose.yaml directly." ;; esac

ask() { # ask VARIABLE "Question" default
  local answer=""
  [ -n "${!1}" ] && return
  # Read from the terminal, because standard input is the script itself in "curl | bash".
  if [ "$YES" -eq 0 ] && { : </dev/tty; } 2>/dev/null; then read -r -p "$2 [$3]: " answer </dev/tty || true; fi
  printf -v "$1" '%s' "${answer:-$3}"
}

if ! command -v git >/dev/null || ! command -v curl >/dev/null; then
  say "Installing git and curl"
  apt-get update -qq && apt-get install -y -qq git curl ca-certificates >/dev/null
fi

if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  say "Installing Docker from Docker's own package source"
  apt-get update -qq && apt-get install -y -qq ca-certificates curl >/dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID ${VERSION_CODENAME} stable" >/etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
fi
docker info >/dev/null 2>&1 || die "Docker is installed but not running. Try: systemctl start docker"

OLD="${SG_OLD:-}"
if [ -n "$OLD" ]; then
  : # Already downloaded: this is the new version of the script, started just below.
elif [ -d "$DIR/.git" ]; then
  say "Downloading the update"
  OLD=$(git -C "$DIR" rev-parse HEAD)
  git -C "$DIR" fetch -q --depth 1 origin "$BRANCH"
  git -C "$DIR" checkout -q --detach FETCH_HEAD || die "Files in $DIR were changed by hand. Undo the changes there, then run this again."
  # The new version may need other steps, so its own script goes on from here.
  SG_OLD="$OLD" exec bash "$DIR/scripts/install-docker.sh" ${ARGS[@]+"${ARGS[@]}"}
else
  [ ! -e "$DIR" ] || [ -z "$(ls -A "$DIR")" ] || die "$DIR already exists and is not StreamGenius."
  say "Downloading StreamGenius to $DIR"
  git clone -q --depth 1 --branch "$BRANCH" "$REPO" "$DIR"
fi

if [ -f "$ENV_FILE" ]; then
  say "Keeping the settings in $ENV_FILE"
else
  ask MUSIC "Folder with your music" /srv/music
  ask DATA "Folder for the database, uploads and backups" "$DIR/data"
  ask PORT "Port" 8420
  case "$MUSIC$DATA" in *'"'*|*'$'*) die "Folder names with \" or \$ are not supported." ;; esac
  case "$MUSIC" in /*) ;; *) die "Give the full path of the music folder, starting with /." ;; esac
  case "$DATA" in /*) ;; *) die "Give the full path of the data folder, starting with /." ;; esac
  [[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "The port has to be a number from 1 to 65535."
  mkdir -p "$MUSIC" "$DATA"
  owner="${SUDO_UID:-1000}" group="${SUDO_GID:-1000}"
  [ "$owner" -ne 0 ] || { owner=1000; group=1000; }
  # Only an empty folder is handed over, so a wrong path cannot change anyone's files.
  if [ -z "$(ls -A "$DATA")" ]; then chown "$owner:$group" "$DATA"; else owner=$(stat -c %u "$DATA"); group=$(stat -c %g "$DATA"); fi
  printf 'PORT=%s\nMUSIC_PATH="%s"\nDATA_PATH="%s"\nPUID=%s\nPGID=%s\nTRUST_PROXY=false\nMAX_UPLOAD_MB=1024\n' "$PORT" "$MUSIC" "$DATA" "$owner" "$group" >"$ENV_FILE"
fi

cd "$DIR"
port=$(sed -n 's/^PORT=//p' "$ENV_FILE")
data=$(sed -n 's/^DATA_PATH=//p' "$ENV_FILE" | sed 's/^"\(.*\)"$/\1/')
case "$data" in /*) ;; *) data="$DIR/${data#./}" ;; esac
healthy() {
  for _ in $(seq 60); do
    if curl -fs --noproxy '*' "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}
SG_COMMIT=$(git rev-parse HEAD) SG_REPO=$REPO SG_BRANCH=$BRANCH SG_DIR=$DIR
export SG_COMMIT SG_REPO SG_BRANCH SG_DIR
install -d -m 755 .update

# The version in use keeps running while the new one is built, and is kept in case the new one fails.
# It needs a name of its own, because Docker may delete an image that has lost its name.
before=""
if [ -n "$OLD" ] && docker tag streamgenius:2 streamgenius:previous 2>/dev/null; then before=streamgenius:previous; fi
forget() { [ -z "$before" ] || docker image rm "$before" >/dev/null 2>&1 || true; }
back() { [ -z "$OLD" ] || git checkout -q --detach "$OLD"; }
say "Building (this takes a few minutes)"
docker compose build || { back; forget; die "The new version could not be built. Nothing was changed."; }
say "Starting"
if ! docker compose up -d || ! healthy; then
  docker compose logs --tail 30 || true
  if [ -n "$before" ]; then
    say "Going back to the version before"
    back
    docker tag "$before" streamgenius:2 && docker compose up -d --no-build && healthy || die "The new version did not start, and neither did the one before. The lines above say why."
    forget
    die "The new version did not start, so the one before is running again."
  fi
  die "StreamGenius did not start. The lines above say why."
fi
forget
bash scripts/setup-updater.sh "$DIR/.update" "$data/update-request" "$DIR/scripts/install-docker.sh"

ip=$(hostname -I 2>/dev/null | awk '{print $1}')
say "StreamGenius is running: http://${ip:-localhost}:$port"
[ -n "$OLD" ] || echo "    Open it now to create the administrator account: until you do, anyone on your network could."
echo "    Update later in the app, under Server, or with: sudo streamgenius-update"
