#!/usr/bin/env bash
# Creates a Proxmox VE container that runs StreamGenius as a system service. Run it in the shell of the Proxmox host:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/ozeppo/StreamGenius/main/scripts/proxmox.sh)"
# Its menus follow the example of the Proxmox VE Helper-Scripts.
set -euo pipefail

BRANCH="${SG_BRANCH:-main}"
RAW="${SG_RAW:-https://raw.githubusercontent.com/ozeppo/StreamGenius/$BRANCH}"
TITLE="StreamGenius for Proxmox VE"
green=$'\033[1;32m' red=$'\033[1;31m' bold=$'\033[1m' off=$'\033[0m'
die() { printf '%sError:%s %s\n' "$red" "$off" "$*" >&2; exit 1; }
usage() {
  cat <<'EOF'
Creates a container with StreamGenius. Without options it asks everything in menus.
  --disk GB         disk size, uploaded music included (default: 32)
  --storage NAME    storage for the disk (default: local-lvm, or the first that fits)
  --port N          port of the web page (default: 8420)
  --id N            container ID (default: next free)
  --name NAME       host name (default: streamgenius)
  --memory MB       memory (default: 3072)
  --cores N         processor cores (default: 2)
  --bridge NAME     network bridge (default: vmbr0)
  --ip CIDR,gw=IP   fixed address, such as 192.168.1.50/24,gw=192.168.1.1 (default: DHCP)
  --music PATH      also share a folder of this host, read-only (default: none, upload music in the app)
  --yes             no menus, use the options and defaults
EOF
}

MUSIC="" ID="" NAME=streamgenius STORAGE="" DISK=32 MEMORY=3072 CORES=2 BRIDGE="" IP=dhcp PORT=8420 PASSWORD="" YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --yes|-y) YES=1; shift; continue ;;
    --music|--id|--name|--storage|--disk|--memory|--cores|--bridge|--ip|--port) [ $# -ge 2 ] || die "$1 needs a value." ;;
    *) usage; die "Unknown option: $1" ;;
  esac
  case "$1" in --music) MUSIC=$2 ;; --id) ID=$2 ;; --name) NAME=$2 ;; --storage) STORAGE=$2 ;; --disk) DISK=$2 ;; --memory) MEMORY=$2 ;; --cores) CORES=$2 ;; --bridge) BRIDGE=$2 ;; --ip) IP=$2 ;; --port) PORT=$2 ;; esac
  shift 2
done

[ "$(id -u)" -eq 0 ] || die "Run this as root on the Proxmox host."
command -v pct >/dev/null && command -v pveam >/dev/null || die "This is not a Proxmox VE host. On Ubuntu or Debian, use install-docker.sh."

# --- what this host offers ---
# Proxmox complains about every storage it cannot reach, such as a pool that is gone. The others still work.
trouble=$(mktemp)
storages() { pvesm status --content "$1" 2>>"$trouble" || true; }
stores=$(storages rootdir | awk 'NR > 1 && $3 == "active" { print $1, $2, int($6 / 1048576) }')
TEMPLATES=$(storages vztmpl | awk 'NR > 1 && $3 == "active" && !found { print $1; found = 1 }')
said=$(grep . "$trouble" | sort -u || true)
rm -f "$trouble"
[ -n "$stores" ] || die "No storage on this host can hold containers. Allow them on one under Datacenter, Storage.${said:+ Proxmox says: $said}"
[ -n "$TEMPLATES" ] || die "No storage accepts container templates. Allow them on one under Datacenter, Storage.${said:+ Proxmox says: $said}"
names=$(cut -d' ' -f1 <<<"$stores")
[ -n "$STORAGE" ] || STORAGE=$(grep -x local-lvm <<<"$names" || head -n 1 <<<"$names")
bridges=$(for b in /sys/class/net/*/bridge; do [ ! -e "$b" ] || basename "$(dirname "$b")"; done | grep '^vmbr' || true)
[ -n "$BRIDGE" ] || BRIDGE=$(grep -x vmbr0 <<<"$bridges" || head -n 1 <<<"$bridges")
BRIDGE="${BRIDGE:-vmbr0}"
[ -n "$ID" ] || ID=$(pvesh get /cluster/nextid)

# --- checks, used by the menus and for options alike: each prints what is wrong ---
number() { [[ "$1" =~ ^[1-9][0-9]{0,6}$ ]]; }
octets() { local IFS=. n; for n in $1; do [ "$n" -le 255 ] || return 1; done; }
bad_DISK() { number "$1" && [ "$1" -ge 8 ] || echo "Enter a whole number of gigabytes, at least 8."; }
bad_MEMORY() { number "$1" && [ "$1" -ge 1024 ] || echo "Enter a whole number of megabytes, at least 1024."; }
bad_CORES() { number "$1" || echo "Enter a whole number."; }
bad_PORT() { number "$1" && [ "$1" -ge 1024 ] && [ "$1" -le 65535 ] || echo "Enter a port from 1024 to 65535."; }
bad_NAME() { [[ "$1" =~ ^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]] || echo "Use letters, digits and dashes."; }
bad_ID() {
  number "$1" && [ "$1" -ge 100 ] || { echo "Enter a number from 100 up."; return; }
  if pct status "$1" >/dev/null 2>&1 || qm status "$1" >/dev/null 2>&1; then echo "$1 is already in use."; fi
}
bad_STORAGE() { grep -qx -- "$1" <<<"$names" || echo "Storage '$1' cannot hold containers. Available: $(tr '\n' ' ' <<<"$names")"; }
bad_IP() {
  [ "$1" != dhcp ] || return 0
  if [[ "$1" =~ ^(([0-9]{1,3}\.){3}[0-9]{1,3})/([0-9]{1,2}),gw=(([0-9]{1,3}\.){3}[0-9]{1,3})$ ]] && [ "${BASH_REMATCH[3]}" -le 32 ] && octets "${BASH_REMATCH[1]}" && octets "${BASH_REMATCH[4]}"; then return 0; fi
  echo "Enter an address such as 192.168.1.50/24 and a gateway such as 192.168.1.1."
}
bad_MUSIC() {
  [ -n "$1" ] || return 0
  if [ ! -d "$1" ]; then echo "$1 is not a folder on this host. Leave it out to upload music in the app later."; return; fi
  case "$(realpath "$1")" in *,*) echo "Proxmox cannot share a folder with a comma in its name." ;; esac
}
bad_PASSWORD() { [ -z "$1" ] || [ "${#1}" -ge 5 ] || echo "Use at least 5 characters, or leave it empty."; }

# --- menus ---
MENUS=0
if [ "$YES" -eq 0 ]; then
  { : </dev/tty; } 2>/dev/null || die "Add --yes to run this without a terminal."
  command -v whiptail >/dev/null || die "whiptail is missing. Install it with apt-get install whiptail, or add --yes."
  MENUS=1
fi
cancel() { echo "Nothing was changed."; exit 0; }
# The answer goes to standard output, the picture to the terminal.
box() { whiptail --backtitle "$TITLE" "$@" 3>&1 1>/dev/tty 2>&3 </dev/tty; }
ask() { # ask VARIABLE "Title" "Question" [--passwordbox]
  local value="${!1}" wrong="" answer
  while :; do
    answer=$(box --title "$2" "${4:---inputbox}" "${wrong:+$wrong

}$3" 13 68 "$value") || cancel
    wrong=$("bad_$1" "$answer")
    if [ -z "$wrong" ]; then printf -v "$1" '%s' "$answer"; return; fi
    value=$answer
  done
}
ask_storage() {
  local items=() n t f
  while read -r n t f; do items+=("$n" "$(printf '%-9s %6s GB free' "$t" "$f")"); done <<<"$stores"
  STORAGE=$(box --title "Storage" --default-item "$STORAGE" --menu "Where should the disk of the container go? Storage that Proxmox cannot reach right now is not listed." 18 68 8 "${items[@]}") || cancel
}
ask_disk() { ask DISK "Disk size" "How many gigabytes should the container get?

Music you upload is kept here. The app itself needs about 5 GB. You can make the disk larger later, but not smaller."; }
advanced() {
  ask ID "Container ID" "Number of the new container."
  ask NAME "Host name" "Name of the new container."
  ask_storage
  ask_disk
  ask CORES "Processor" "Number of cores. More make the first analysis faster."
  ask MEMORY "Memory" "Megabytes of memory. 2048 is enough to stream, 3072 for search by description and mood."
  if [ "$(grep -c . <<<"$bridges")" -gt 1 ]; then
    local items=() b
    for b in $bridges; do items+=("$b" ""); done
    BRIDGE=$(box --title "Network" --default-item "$BRIDGE" --menu "Network bridge." 16 68 6 "${items[@]}") || cancel
  fi
  local kind address="" gateway="" wrong=""
  kind=$(box --title "Address" --menu "How does the container get its address?" 12 68 2 dhcp "From your router" fixed "I will enter one") || cancel
  IP=dhcp
  while [ "$kind" = fixed ]; do
    address=$(box --title "Address" --inputbox "${wrong:+$wrong

}Address with the network size, such as 192.168.1.50/24." 13 68 "$address") || cancel
    gateway=$(box --title "Gateway" --inputbox "Address of your router, such as 192.168.1.1." 13 68 "$gateway") || cancel
    IP="$address,gw=$gateway"
    wrong=$(bad_IP "$IP")
    [ -n "$wrong" ] || break
  done
  ask PORT "Port" "Port of the web page."
  ask PASSWORD "Root password" "Password for root in the container.

Leave it empty to be signed in on the console in Proxmox without one." --passwordbox
  ask MUSIC "Music on this host (optional)" "Folder on this Proxmox host to share with the container, read-only.

Leave it empty to add music in the app later."
}
summary() {
  local free
  free=$(awk -v s="$STORAGE" '$1 == s { print $3 }' <<<"$stores")
  cat <<EOF
Container:  $ID ($NAME), Debian 12, unprivileged
Disk:       $DISK GB on $STORAGE ($free GB free)
Resources:  $CORES cores, $MEMORY MB memory
Network:    $BRIDGE, $IP
Port:       $PORT
Music:      ${MUSIC:-added in the app later}
EOF
}
if [ "$MENUS" -eq 1 ]; then
  choice=$(box --title "StreamGenius" --menu "This creates a new container and runs StreamGenius in it as a service. You add music afterwards, in the app." 15 68 3 \
    default "Default settings, only asks for storage and disk size" advanced "Choose everything yourself" cancel "Do nothing") || cancel
  case "$choice" in default) ask_storage; ask_disk ;; advanced) advanced ;; *) cancel ;; esac
fi
for v in ID NAME STORAGE DISK CORES MEMORY IP PORT MUSIC; do wrong=$("bad_$v" "${!v}"); [ -z "$wrong" ] || die "$wrong"; done
[ -z "$MUSIC" ] || MUSIC=$(realpath "$MUSIC")
if [ "$MENUS" -eq 1 ]; then box --title "Create this container?" --yesno "$(summary)" 14 68 || cancel; fi

# --- work, with one line for each step and the details in a log ---
printf '\n%sStreamGenius%s\n%s\n\nKeep this console open until it is finished.\n\n' "$bold" "$off" "$(summary)"
LOG=$(mktemp /tmp/streamgenius-XXXXXX.log)
created=0 finished=0
finish() {
  code=$?
  # Not judged by the code alone: when the console closes, it is that of whatever ran last.
  [ "$finished" -eq 0 ] || { rm -f "$LOG"; exit 0; }
  [ "$code" -ne 0 ] || code=1
  echo "The full log is in $LOG" >&2
  [ "$created" -eq 1 ] || exit "$code"
  if [ "$MENUS" -eq 1 ] && box --title "The installation did not finish" --defaultno --yesno "Remove container $ID again?

Choose No to keep it and look inside with: pct enter $ID" 12 68; then
    pct stop "$ID" >/dev/null 2>&1 || true
    pct destroy "$ID" >/dev/null && echo "Container $ID was removed." >&2
  else
    echo "Container $ID was left as it is. Look inside: pct enter $ID" >&2
    echo "Remove it with: pct stop $ID; pct destroy $ID" >&2
  fi
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT TERM
trap 'MENUS=0; exit 129' HUP
step() { # step "What happens" command...
  local text=$1 pid i=0 marks='|/-\' detail started=$SECONDS
  shift
  "$@" >>"$LOG" 2>&1 </dev/null &
  pid=$!
  if [ -t 1 ]; then
    while kill -0 "$pid" 2>/dev/null; do
      # The install script says what it is doing in lines that start with ==>.
      detail=$(tail -n 200 "$LOG" | sed -n 's/\x1b\[[0-9;]*m//g; s/^==> //p' | tail -n 1)
      printf '\r\033[K %s %s%s (%ss)' "${marks:i++%4:1}" "$text" "${detail:+: $detail}" "$((SECONDS - started))"
      sleep 0.2
    done
    printf '\r\033[K'
  fi
  if wait "$pid"; then printf ' %s✓%s %s\n' "$green" "$off" "$text"; return 0; fi
  printf ' %s✗%s %s\n\n' "$red" "$off" "$text"
  tail -n 15 "$LOG" >&2
  return 1
}
in_ct() { pct exec "$ID" -- "$@"; }

template=""
get_template() {
  pveam update || true
  template=$(pveam available --section system | awk '$2 ~ /^debian-12-standard/ { print $2 }' | sort -V | tail -n 1)
  [ -n "$template" ] || { echo "Proxmox does not offer a Debian 12 template right now. Check the internet connection of this host."; return 1; }
  echo "$template" >"$LOG.template"
  local have
  have=$(pveam list "$TEMPLATES")
  grep -qF -- "$template" <<<"$have" || pveam download "$TEMPLATES" "$template"
}
step "Getting the Debian 12 template" get_template
template=$(cat "$LOG.template"); rm -f "$LOG.template"

args=(--hostname "$NAME" --cores "$CORES" --memory "$MEMORY" --swap 512 --rootfs "$STORAGE:$DISK" --net0 "name=eth0,bridge=$BRIDGE,ip=$IP"
  --unprivileged 1 --features nesting=1 --onboot 1 --ostype debian --tags music
  --description "[StreamGenius](https://github.com/ozeppo/StreamGenius), port $PORT. Update it in the app under Server, or with the command: update")
[ -z "$MUSIC" ] || args+=(--mp0 "$MUSIC,mp=/music,ro=1")
step "Creating container $ID" pct create "$ID" "$TEMPLATES:vztmpl/$template" "${args[@]}"
created=1
step "Starting it" pct start "$ID"

network() {
  for _ in $(seq 60); do if in_ct getent hosts github.com; then return 0; fi; sleep 1; done
  echo "The container has no internet connection. Check the bridge, the address and the gateway."
  return 1
}
step "Waiting for the network" network

prepare() {
  # Written before the installation, which keeps settings that are already there.
  in_ct sh -c "printf 'PORT=%s\nDATA_DIR=/var/lib/streamgenius\nMUSIC_DIR=%s\nTRUST_PROXY=false\nMAX_UPLOAD_MB=1024\n' '$PORT' '${MUSIC:+/music}' >/etc/streamgenius.env"
  in_ct sh -c "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates"
  in_ct curl -fsSL "$RAW/scripts/install-native.sh" -o /root/install.sh
}
step "Preparing the system" prepare
step "Installing StreamGenius, a few minutes" in_ct env "SG_BRANCH=$BRANCH" bash /root/install.sh

comforts() {
  in_ct rm -f /root/install.sh
  in_ct ln -sf /usr/local/bin/streamgenius-update /usr/bin/update
  # shellcheck disable=SC2016
  in_ct sh -c 'printf "%s\n" "echo \"StreamGenius: http://\$(hostname -I | cut -d\" \" -f1):$1   Update it with: update\"" >/etc/profile.d/streamgenius.sh' sh "$PORT"
  if [ -z "$PASSWORD" ]; then
    in_ct mkdir -p /etc/systemd/system/container-getty@1.service.d
    # shellcheck disable=SC2016
    in_ct sh -c 'printf "%s\n" "[Service]" "ExecStart=" "ExecStart=-/sbin/agetty --autologin root --noclear --keep-baud tty%I 115200,38400,9600 \$TERM" >/etc/systemd/system/container-getty@1.service.d/override.conf'
    in_ct systemctl daemon-reload
    in_ct systemctl restart container-getty@1.service || true
  fi
}
step "Finishing" comforts
# Not in a step, so that the password never reaches the log or a list of processes.
[ -z "$PASSWORD" ] || printf 'root:%s\n' "$PASSWORD" | pct exec "$ID" -- chpasswd

if [ -n "$MUSIC" ] && ! in_ct su -s /bin/sh streamgenius -c 'ls /music >/dev/null 2>&1'; then
  echo "Note: the container may not read $MUSIC. Let everyone read it on this host: chmod -R o+rX '$MUSIC'"
fi
finished=1
address=$(in_ct hostname -I | awk '{ print $1 }')
cat <<EOF

${green}StreamGenius is running.${off} Open it in your browser:

    ${bold}http://$address:$PORT${off}

Do it now and create the administrator account: until you do, anyone on your network could.
Then add music under "Add music": drop files or whole folders there.

Update:           in the app under Server, or: pct exec $ID -- update
Larger disk:      pct resize $ID rootfs +50G
EOF
