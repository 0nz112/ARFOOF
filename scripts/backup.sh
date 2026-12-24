#!/usr/bin/env bash
# نسخة احتياطية كاملة (البيانات والصور). الاستخدام: DATABASE_URL=... scripts/backup.sh [مجلد]
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"; dir="${1:-backups}"; mkdir -p "$dir"; f="$dir/rufuf-$(date -u +%Y%m%d-%H%M%S).dump"
pg_dump "$DATABASE_URL" --format=custom --no-owner --file="$f"
pg_restore --list "$f" > /dev/null && echo "$f"
