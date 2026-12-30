#!/usr/bin/env bash
# Updates StreamGenius. Run by hand as streamgenius-update, or by systemd when an administrator asks in the app.
# The app can only ask: what is installed, and from where, is set in the file below, which belongs to root.
set -uo pipefail
umask 022
[ "$(id -u)" -eq 0 ] || { echo "Run this as root: sudo streamgenius-update" >&2; exit 1; }
# shellcheck source=/dev/null
. /etc/streamgenius-update.conf || exit 1
export SG_REPO SG_BRANCH SG_DIR

# First of all, or systemd would start this again and again.
rm -f -- "$REQUEST"
exec 9>"$STATE/lock"
flock -n 9 || { echo "An update is already running." >&2; exit 1; }

echo running >"$STATE/state"
# The app takes a state that is no longer refreshed for an update that was cut off.
(while sleep 15; do touch "$STATE/state"; done) >/dev/null 2>&1 9>&- &
beat=$!
bash "$INSTALLER" --yes </dev/null 2>&1 9>&- | tee "$STATE/log"
code=${PIPESTATUS[0]}
kill "$beat" 2>/dev/null
if [ "$code" -eq 0 ]; then echo "done" >"$STATE/state"; else echo failed >"$STATE/state"; fi
exit "$code"
