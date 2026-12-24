#!/usr/bin/env bash
# خادم معزول لاختبارات المتصفح على قاعدة فارغة
set -e
cd "$(dirname "$0")/.."
export DATABASE_URL="${E2E_DATABASE_URL:-postgresql://app:app@localhost:5432/retail_e2e}" PORT="${E2E_PORT:-3100}" NODE_ENV=production FORCE_HTTPS=false LOGIN_RATE=1000 ORDER_RATE=1000 API_RATE=100000
PGOPTIONS='--client-min-messages=warning' psql "$DATABASE_URL" -qc 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;' >/dev/null
npm run -s migrate
DEMO_PASSWORD=demo-pass-123 ALLOW_DEMO=true npm run -s seed
exec node apps/api/dist/main.js
