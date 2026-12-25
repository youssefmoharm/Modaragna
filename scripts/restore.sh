#!/bin/sh
# Restores a backup made by infra/backup/backup.sh, replacing ALL current data.
#   sh scripts/restore.sh backup/modaragna-<time>.dump backup/recordings-<time>.tgz
# Works on a fresh server too: copy the repository, .env and the two files there, then run this.
set -eu
[ $# -eq 2 ] && [ -f "$1" ] && [ -f "$2" ] || { echo "Usage: sh scripts/restore.sh <database .dump> <recordings .tgz>" >&2; exit 1; }
if [ "${CONFIRM:-}" != "replace" ]; then
  printf 'This replaces all current data with %s. Type "replace" to continue: ' "$(basename "$1")"
  read -r answer
  [ "$answer" = "replace" ] || { echo "Nothing was changed."; exit 1; }
fi
failed() {
  echo "The restore did not finish. The application is still stopped, so nothing new is being saved." >&2
  echo "The error is above. Fix it and run this again, or start with the data as it is now: docker compose up -d --wait" >&2
}
trap '[ $? -eq 0 ] || failed' EXIT
# Everything that could write is stopped; only the database runs during the restore.
docker compose stop
docker compose up -d --wait db
# All in one transaction: if anything fails, the current data stays as it was.
docker compose exec -T db pg_restore -U postgres -d modaragna --clean --if-exists --single-transaction --exit-on-error < "$1"
docker compose run --rm --no-deps -T --user root --entrypoint sh lecture -c 'find /data/recordings -mindepth 1 -delete && tar xzf - -C /data/recordings && chown -R node:node /data/recordings' < "$2"
docker compose up -d --wait
echo "Restored. Sign in and check a few records before telling people it is back."
