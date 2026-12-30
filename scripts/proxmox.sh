#!/usr/bin/env bash
# Creates a Proxmox VE container with StreamGenius in it. Run on the Proxmox host as root.
set -euo pipefail

BRANCH="${SG_BRANCH:-main}"
RAW="${SG_RAW:-https://raw.githubusercontent.com/ozeppo/StreamGenius/$BRANCH}"
say() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'EOF'
Usage: bash proxmox.sh [options]
  --music PATH      folder on this host with your music, shared read-only as /music
  --id N            container ID (default: next free)
  --name NAME       host name (default: streamgenius)
  --storage NAME    storage for the container disk (default: local-lvm, or the first that fits)
  --disk GB         disk size (default: 16; uploads and converted copies are kept here)
  --memory MB       memory (default: 3072)
  --cores N         processor cores (default: 2)
  --bridge NAME     network bridge (default: vmbr0)
  --ip CIDR,gw=IP   fixed address, such as 192.168.1.50/24,gw=192.168.1.1 (default: DHCP)
  --yes             do not ask for confirmation
EOF
}

MUSIC="" ID="" NAME=streamgenius STORAGE="" DISK=16 MEMORY=3072 CORES=2 BRIDGE=vmbr0 IP=dhcp YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --yes|-y) YES=1; shift; continue ;;
    --music|--id|--name|--storage|--disk|--memory|--cores|--bridge|--ip) [ $# -ge 2 ] || die "$1 needs a value." ;;
    *) usage; die "Unknown option: $1" ;;
  esac
  case "$1" in --music) MUSIC=$2 ;; --id) ID=$2 ;; --name) NAME=$2 ;; --storage) STORAGE=$2 ;; --disk) DISK=$2 ;; --memory) MEMORY=$2 ;; --cores) CORES=$2 ;; --bridge) BRIDGE=$2 ;; --ip) IP=$2 ;; esac
  shift 2
done

[ "$(id -u)" -eq 0 ] || die "Run this as root on the Proxmox host."
command -v pct >/dev/null && command -v pveam >/dev/null || die "This is not a Proxmox VE host. On Ubuntu, use install-docker.sh."
for v in "$DISK" "$MEMORY" "$CORES"; do [[ "$v" =~ ^[0-9]+$ ]] || die "Disk, memory and cores have to be whole numbers."; done
if [ -n "$MUSIC" ]; then
  [ -d "$MUSIC" ] || die "$MUSIC is not a folder on this host."
  MUSIC=$(realpath "$MUSIC")
  case "$MUSIC" in *,*) die "Proxmox cannot share a folder with a comma in its name." ;; esac
fi

ID="${ID:-$(pvesh get /cluster/nextid)}"
if pct status "$ID" >/dev/null 2>&1; then die "Container $ID already exists. Update it with: pct exec $ID -- streamgenius-update"; fi
disks=$(pvesm status --content rootdir | awk 'NR > 1 && $3 == "active" { print $1 }')
if [ -z "$STORAGE" ]; then STORAGE=$(grep -x local-lvm <<<"$disks" || head -n 1 <<<"$disks"); fi
grep -qx -- "$STORAGE" <<<"$disks" || die "Storage '$STORAGE' cannot hold containers. Available: $(tr '\n' ' ' <<<"$disks")"
TEMPLATES=$(pvesm status --content vztmpl | awk 'NR > 1 && $3 == "active" { print $1; exit }')
[ -n "$TEMPLATES" ] || die "No storage accepts container templates. Allow them on one under Datacenter, Storage."

cat <<EOF
Container $ID ($NAME): $CORES cores, $MEMORY MB memory, $DISK GB on $STORAGE
Network: $BRIDGE, $IP
Music: ${MUSIC:-none shared, upload in the app or add a folder later}
EOF
if [ "$YES" -eq 0 ]; then
  { : </dev/tty; } 2>/dev/null || die "Add --yes to run this without a terminal."
  read -r -p "Create it? [y/N] " a </dev/tty
  case "$a" in [yY]*) ;; *) echo "Nothing was changed."; exit 0 ;; esac
fi

say "Getting the Debian 12 template"
pveam update >/dev/null || true
template=$(pveam available --section system | awk '$2 ~ /^debian-12-standard/ { print $2 }' | sort -V | tail -n 1)
[ -n "$template" ] || die "Proxmox does not offer a Debian 12 template right now. Check the host's internet connection."
have=$(pveam list "$TEMPLATES")
grep -qF -- "$template" <<<"$have" || pveam download "$TEMPLATES" "$template"

say "Creating container $ID"
created=0
undo() {
  code=$?
  if [ "$code" -ne 0 ] && [ "$created" -eq 1 ]; then
    echo "The installation did not finish. Container $ID was left as it is so you can look inside: pct enter $ID" >&2
    echo "Remove it with: pct stop $ID; pct destroy $ID" >&2
  fi
}
trap undo EXIT
args=(--hostname "$NAME" --cores "$CORES" --memory "$MEMORY" --swap 512 --rootfs "$STORAGE:$DISK" --net0 "name=eth0,bridge=$BRIDGE,ip=$IP"
  --unprivileged 1 --features nesting=1 --onboot 1 --ostype debian --tags music)
[ -z "$MUSIC" ] || args+=(--mp0 "$MUSIC,mp=/music,ro=1")
pct create "$ID" "$TEMPLATES:vztmpl/$template" "${args[@]}"
created=1
pct start "$ID"

say "Waiting for the network"
ok=0
for _ in $(seq 60); do if pct exec "$ID" -- getent hosts github.com >/dev/null 2>&1; then ok=1; break; fi; sleep 1; done
[ "$ok" -eq 1 ] || die "The container has no internet connection. Check the bridge and address."

say "Installing StreamGenius in the container"
pct exec "$ID" -- bash -c "apt-get update -qq && apt-get install -y -qq curl ca-certificates >/dev/null && curl -fsSL '$RAW/scripts/install-native.sh' -o /root/install.sh && SG_BRANCH='$BRANCH' bash /root/install.sh"

if [ -n "$MUSIC" ] && ! pct exec "$ID" -- su -s /bin/sh streamgenius -c 'ls /music >/dev/null 2>&1'; then
  echo "Note: the container may not read $MUSIC. Let everyone read it on the host: chmod -R o+rX '$MUSIC'"
fi
address=$(pct exec "$ID" -- hostname -I | awk '{ print $1 }')
say "Done: http://$address:8420"
echo "    Open it now to create the administrator account: until you do, anyone on your network could."
echo "    Update later in the app, under Server, or with: pct exec $ID -- streamgenius-update"
