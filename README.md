# سند Sanad: POS, online stores and management for many merchants

One system, many independent businesses. [docs/roadmap.md](docs/roadmap.md) says exactly what works and what does not exist yet.

**To put it online on your own server:** follow [docs/launch.ar.md](docs/launch.ar.md) (Arabic).

**To put it online with GitHub and Railway:** follow [docs/railway.ar.md](docs/railway.ar.md) (Arabic).

## Run it on your computer

You need Node.js 22.12 or newer, pnpm 10 (`corepack enable`), and Docker (or your own PostgreSQL 16 and Redis 7).

```bash
pnpm install
cp .env.example .env
# Put a different random value in APP_SECRET and MFA_ENCRYPTION_KEY:
openssl rand -base64 32

docker compose up -d          # PostgreSQL and Redis
pnpm db:bootstrap             # creates the database logins
pnpm db:migrate               # creates the tables
pnpm admin:create you@example.com "Your Name"   # prints your password
pnpm seed:dev                 # optional: two example plans and a demo merchant
pnpm dev
```

| App | Address |
| --- | --- |
| Platform admin | http://localhost:3001 |
| Merchant dashboard | http://localhost:3002 |
| POS | http://localhost:3003 |
| Online stores | http://localhost:3004/s/demo, templates at /preview/urban-style |
| API | http://localhost:4000/health/ready |

At the first admin sign-in you scan a code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password).

## Check it

```bash
pnpm typecheck && pnpm lint
pnpm test                     # unit tests, then tests against a real PostgreSQL and Redis
pnpm build && pnpm test:e2e   # drives the finished apps in Chrome
```

The integration tests create and drop their own database. They need the logins from `db:bootstrap` and **clear the Redis database in `REDIS_URL`**, so never point them at a shared one.

## Where things are

```text
apps/api          NestJS API
apps/admin        Platform admin (Next.js)
apps/dashboard    Merchant dashboard: products, stock, orders, reports, store design
apps/pos          Till: sales, returns, shifts, offline selling; installs as an app
apps/storefront   Every shop's website, drawn from 26 templates
packages/database Migrations, tenant-scoped access, generated types
packages/commerce Money, discounts, refunds, delivery fees, barcodes; shared by API and screens
packages/themes   The 26 templates and the five looks
packages/permissions, auth, validation, localization, ui
deploy/           One-command install for a Linux server
infrastructure/backups  Encrypted backup and tested restore
tests/            security, integration, api and e2e
docs/             start with architecture.md
```

Documentation: [architecture and decisions](docs/architecture.md), [tenant isolation](docs/tenant-isolation.md), [database diagram](docs/erd.md), [permission matrix](docs/permission-matrix.md), [API](docs/openapi.json), [deployment](docs/deployment.md), [outside services and hardware](docs/services-and-hardware.md), [دليل صاحب المتجر](docs/merchant-guide.ar.md).
