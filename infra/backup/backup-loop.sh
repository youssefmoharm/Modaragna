#!/bin/sh
# Runs backup.sh once a day at BACKUP_HOUR_UTC, and once at start when there is no backup from the last day.
set -u
trap 'exit 0' TERM INT
recent() { [ -n "$(find /backup -maxdepth 1 -name 'modaragna-*.dump' -mmin -1440 | head -n 1)" ]; }
run() { sh /scripts/backup.sh || echo "BACKUP FAILED at $(date -u)" >&2; }
recent || run
while :; do
  now=$(date -u +%s)
  next=$(( now - now % 86400 + ${BACKUP_HOUR_UTC:-1} * 3600 ))
  [ "$next" -gt "$now" ] || next=$(( next + 86400 ))
  sleep $(( next - now )) & wait $!
  run
done
