#!/usr/bin/env bash
# استعادة إلى قاعدة فارغة فقط. الاستخدام: DATABASE_URL=<قاعدة جديدة فارغة> scripts/restore.sh backups/ملف.dump
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"; f="${1:?dump file}"
n=$(psql "$DATABASE_URL" -Atc "select count(*) from information_schema.tables where table_schema='public'")
[ "$n" = 0 ] || { echo "The target database is not empty. Restore into a new database." >&2; exit 1; }
psql "$DATABASE_URL" -qc "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='retail_app') THEN CREATE ROLE retail_app NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; EXECUTE format('GRANT retail_app TO %I', current_user); EXCEPTION WHEN others THEN RAISE NOTICE '%', SQLERRM; END \$\$;"
pg_restore --dbname="$DATABASE_URL" --no-owner --exit-on-error "$f" && echo "restored"
