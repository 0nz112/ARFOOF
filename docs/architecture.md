# Architecture and decisions

A modular monolith: one API, one PostgreSQL database, one Redis, and a separate web app for each interface.

```mermaid
flowchart LR
  A[Platform admin app] -->|same-origin /api| API
  D[Merchant dashboard app] -->|same-origin /api| API
  T[POS app] -->|same-origin /api| API
  S[Storefront app] -->|public part only| API
  API -->|login app_tenant, one merchant per transaction| PG[(PostgreSQL)]
  API -->|login app_platform, no access to merchant data| PG
  API --> R[(Redis: rate limits)]
  M[Migration job] -->|login that owns the tables| PG
```

Browsers never call the API directly. Each web app forwards `/api/*` to it, so session cookies stay first-party, and each app can reach only its own half of the API.

## Decisions

| Decision | Why |
| --- | --- |
| **Kysely and SQL migrations instead of Prisma.** The specification allows an equivalent. | Isolation depends on row security policies, composite foreign keys, triggers and per-transaction settings. Prisma describes none of these in its schema. Types are generated from the real database, so a query on a missing column does not compile. |
| **Primary keys are `(tenant_id, id)`.** | Foreign keys then include the merchant, so PostgreSQL itself refuses a link to another merchant's record. |
| **Money is a whole number of minor units.** For IQD, 1 means 1 dinar. | No floating point anywhere. ISO 4217 gives IQD three decimals, but fils do not circulate. Another currency uses its own number of digits. |
| **Stock stores its total cost, not a rounded average.** | Weighted average is `stock_value / on_hand`. The last unit sold takes what is left, so stock and accounting always agree to the dinar. |
| **Balances are written only by database triggers.** | The application cannot change stock without a movement record, even through a bug. |
| **Every sellable thing is a variant.** | A simple product has one variant. Barcodes, stock and prices work one way for everything. |
| **Platform staff and merchant users are separate tables, sessions and database logins.** | A flaw on one side does not open the other. |
| **Merchants sign in with a business code, username and password.** | Usernames such as `cashier` can repeat across shops, and no lookup ever searches all merchants. |
| **Expired merchants become read-only after the grace period.** | Data is kept and stays readable. A payment restores editing immediately. |
| **Revenue is recorded when an order is delivered.** | Goods leave stock when handed to delivery and are held as goods in transit. Cash is "with delivery" until someone records receiving it. |
| **The cash drawer and the safe are separate accounts.** | Moving cash between them never looks like income or an expense. |
| **Offline sales are resent, never forced.** | Each keeps its key, so it is recorded once. If a price or stock changed, it stays on the till for a manager instead of being altered silently. |
| **Templates are compositions, not copies.** | Header, opening, card, categories, product page and page order are chosen per template; all share one store engine. |
| **Live updates use long polling.** | It works through every proxy, and carrying on from the last event number means nothing is missed after a lost connection. |

## Assumptions to confirm

1. **Chart of accounts.** The starting accounts are a sensible retail default. An accountant familiar with Iraqi practice should review them before Phase 5.
2. **Tax.** No tax is assumed. Sales have a tax amount that stays zero until it is configured.
3. **Cash rounding.** The default is 250 dinars, the smallest common note. Sales totals are rounded to it.
4. **Subscription prices.** All prices are entered by you. The amounts in `seed:dev` are examples only.

## Rules for new code

- Every route must state who may call it with `@Public`, `@Tenant` or `@Platform`. A route without one is refused, and a test fails.
- Merchant data is reached only through `db.withTenant(...)`.
- A change and its audit entry are saved in the same transaction.
- A new table with `tenant_id` gets its policy in its migration. A test reads the live schema and fails if any is missing.
- An applied migration is never edited. A migration that removes data needs `ALLOW_DESTRUCTIVE_MIGRATIONS=yes`.

## How trades and looks work

- `packages/commerce/src/trades.ts` is the one place that says what each trade gets: tools, option sets, product details and starting categories. The setup wizard, the product editor and the till all read it.
- A shop's tools and look are in `tenant_settings`. A tool only shows or hides screens. Rules that protect data hang on the product itself (`tracks_serials`, `tracks_batches`), so turning a tool off never weakens them.
- The looks are design tokens in `packages/ui/src/styles.css`, keyed by `data-look`. The matching store designs are in `packages/themes` and the last part of `apps/storefront/src/app/shop.css`.
- An open table bill is a held sale with a table, a version and a copy of what the kitchen has. The version stops two tills from overwriting or charging for a bill the other has changed. The kitchen receives the difference between the copy and the bill.
- Stock with expiry dates is split over batches in `moveStock`, so every way of selling follows the same rule.
