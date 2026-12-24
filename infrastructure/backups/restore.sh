#!/usr/bin/env bash
# restore.sh --verify FILE        restores into a temporary database, compares it with the live one, then removes it
# restore.sh --into NAME FILE     restores into a NEW database called NAME; it never overwrites an existing one
set -Eeuo pipefail
: "${BACKUP_DATABASE_URL:?}" "${BACKUP_PASSPHRASE:?}"
mode="${1:-}"; case "$mode" in --verify) name="sanad_verify_$$"; file="${2:?}";; --into) name="${2:?}"; file="${3:?}";; *) sed -n 2,3p "$0"; exit 2;; esac
[[ "$name" =~ ^[a-z][a-z0-9_]{0,50}$ ]] || { echo "bad database name" >&2; exit 2; }
target="$(sed -E "s#^(postgres(ql)?://[^/]+)/[^?]*#\1/$name#" <<<"$BACKUP_DATABASE_URL")"; q() { psql "$1" -qAtX -v ON_ERROR_STOP=1 -c "$2"; }
q "$BACKUP_DATABASE_URL" "create database $name" # fails if it exists
[ "$mode" = --verify ] && trap 'q "$BACKUP_DATABASE_URL" "drop database if exists $name with (force)"' EXIT
q "$target" "create extension if not exists pg_trgm; grant usage, create on schema public to app_owner; grant usage on schema public to app_tenant, app_platform"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$file" | { cat > "/tmp/$name.dump"; }
pg_restore -d "$target" --no-owner --role=app_owner --no-comments --exit-on-error -L <(pg_restore -l "/tmp/$name.dump" | grep -vE 'EXTENSION|SCHEMA - public|ACL - SCHEMA') "/tmp/$name.dump"; rm -f "/tmp/$name.dump"
check="select (select count(*) from schema_migrations) || ' migrations, ' || (select count(*) from tenants) || ' merchants, ' || (select count(*) from sales) || ' sales, ledger difference ' || (select coalesce(sum(debit - credit), 0) from journal_entry_lines)"
result="$(q "$target" "$check")"; echo "Restored: $result"
[[ "$result" == *"ledger difference 0" ]] || { echo "the restored accounts do not balance" >&2; exit 1; }
[ "$(q "$target" "select count(*) from pg_policy")" = "$(q "$BACKUP_DATABASE_URL" "select count(*) from pg_policy")" ] || { echo "tenant isolation rules are missing from the restored copy" >&2; exit 1; }
