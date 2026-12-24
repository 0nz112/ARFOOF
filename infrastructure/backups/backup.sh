#!/usr/bin/env bash
# Makes one encrypted backup of the database and the product photos, then checks it by restoring it.
#   BACKUP_DATABASE_URL  owner connection          BACKUP_PASSPHRASE  at least 20 characters; without it a backup is useless
#   BACKUP_DIR           where to keep files       STORAGE_DIR        photo folder (optional)
#   BACKUP_REMOTE        rclone target for a second copy, for example r2:sanad-backups (optional, strongly advised)
set -Eeuo pipefail
: "${BACKUP_DATABASE_URL:?}" "${BACKUP_PASSPHRASE:?}"; [ "${#BACKUP_PASSPHRASE}" -ge 20 ] || { echo "BACKUP_PASSPHRASE is too short" >&2; exit 1; }
dir="${BACKUP_DIR:-/backups}"; stamp="$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$dir"; umask 077; work="$(mktemp -d)"
record() { psql "$BACKUP_DATABASE_URL" -qAtX -v ON_ERROR_STOP=1 -v s="$1" -v l="$2" -v b="${3:-0}" -v c="${4:-}" -v e="${5:-}" <<<"insert into backup_records (kind, status, location, size_bytes, checksum, error, finished_at, restore_verified_at) values ('database', :'s', :'l', :'b'::bigint, nullif(:'c',''), nullif(:'e',''), now(), case when :'s' = 'succeeded' then now() end)"; }
trap 'record failed "$stamp" 0 "" "line $LINENO" || true; echo "BACKUP FAILED at line $LINENO" >&2' ERR
trap 'rm -rf "$work"' EXIT
encrypt() { openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -out "$1"; }
db="$dir/sanad-$stamp.dump.enc"
pg_dump "$BACKUP_DATABASE_URL" -Fc --no-owner | encrypt "$db.part"; mv "$db.part" "$db"
if [ -d "${STORAGE_DIR:-/none}" ]; then tar -C "$STORAGE_DIR" -cz . | encrypt "$dir/sanad-$stamp.photos.enc"; fi
sum="$(sha256sum "$db" | cut -d' ' -f1)"
"$(dirname "$0")/restore.sh" --verify "$db"
if [ -n "${BACKUP_REMOTE:-}" ]; then rclone copy "$dir" "$BACKUP_REMOTE" --include "sanad-$stamp.*"; fi
# Keep every backup for 30 days, then Sundays for 12 weeks, then the first of each month for a year.
for f in "$dir"/sanad-*.enc; do d="$(basename "$f" | cut -c7-14)"; age=$(( ($(date -u +%s) - $(date -u -d "$d" +%s)) / 86400 )); if [ "$age" -le 30 ] || { [ "$age" -le 84 ] && [ "$(date -u -d "$d" +%u)" = 7 ]; } || { [ "$age" -le 366 ] && [ "${d:6:2}" = 01 ]; }; then :; else rm -f "$f"; fi; done
record succeeded "$(basename "$db")" "$(stat -c %s "$db")" "$sum"
echo "Backup $stamp made and restored successfully."
