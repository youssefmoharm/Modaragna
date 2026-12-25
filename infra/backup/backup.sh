#!/bin/sh
# One backup: a consistent dump of every schema, and the lecture recordings. Runs inside the backup container:
#   docker compose exec backup sh /scripts/backup.sh
# Each file is written under a temporary name first, so a half-written one is never mistaken for a backup.
set -eu
umask 077
stamp=$(date -u +%Y-%m-%dT%H%M%SZ)
db="/backup/modaragna-$stamp.dump"
rec="/backup/recordings-$stamp.tgz"
trap 'rm -f "$db.part" "$rec.part"' EXIT
pg_dump -Fc -f "$db.part"
pg_restore --list "$db.part" >/dev/null   # readable from start to end of its index
tar czf "$rec.part" -C /recordings .
mv "$rec.part" "$rec"
mv "$db.part" "$db"
# Old backups go only after the new one is complete.
find /backup -maxdepth 1 -type f \( -name 'modaragna-*.dump' -o -name 'recordings-*.tgz' \) -mtime "+${BACKUP_KEEP_DAYS:-14}" -delete
echo "Backup complete: $(basename "$db") and $(basename "$rec")"
