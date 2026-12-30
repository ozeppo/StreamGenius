#!/usr/bin/env bash
# Used by the install scripts. Lets an administrator start an update from the app: the app leaves a file in its
# data folder, systemd notices it and runs the update as root. The app itself gets no extra rights.
# usage: setup-updater.sh STATE_FOLDER REQUEST_FILE INSTALL_SCRIPT, with SG_REPO, SG_BRANCH and SG_DIR set
set -euo pipefail
umask 022
STATE=$1 REQUEST=$2 INSTALLER=$3 BIN=/usr/local/bin/streamgenius-update CONF=/etc/streamgenius-update.conf

install -d -m 755 "$STATE"
{
  printf 'STATE=%q\nREQUEST=%q\nINSTALLER=%q\n' "$STATE" "$REQUEST" "$INSTALLER"
  for v in SG_REPO SG_BRANCH SG_DIR; do printf '[ -n "${%s:-}" ] || %s=%q\n' "$v" "$v" "${!v}"; done
} >"$CONF.new"
mv "$CONF.new" "$CONF"
# Moved into place, because the script being replaced may be the one that is running.
install -m 755 "$(dirname "$0")/update.sh" "$BIN.new"
mv "$BIN.new" "$BIN"

if [ ! -d /run/systemd/system ]; then rm -f "$STATE/ready"; exit 0; fi
cat >/etc/systemd/system/streamgenius-update.service <<EOF
[Unit]
Description=Update StreamGenius

[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=$BIN
EOF
cat >/etc/systemd/system/streamgenius-update.path <<EOF
[Unit]
Description=Wait for an administrator to start a StreamGenius update

[Path]
PathExists=${REQUEST//%/%%}

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q streamgenius-update.path
systemctl restart streamgenius-update.path
touch "$STATE/ready"
