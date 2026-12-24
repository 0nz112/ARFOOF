// Example plans and one merchant for local development only. Never copied into real accounts.
import { hashPassword } from '@platform/auth'
import { createPlatformDatabase, sql } from '@platform/database'
import { DEFAULT_ROLES } from '@platform/permissions'

try { process.loadEnvFile(`${import.meta.dirname}/../../../.env`) } catch { /* set by the caller */ }
if (process.env.NODE_ENV !== 'development') throw new Error('seed:dev only runs with NODE_ENV=development')
const db = createPlatformDatabase(process.env.DATABASE_PLATFORM_URL!, 1), password = 'change-me-first'
const hash = await hashPassword(password), base = process.env.PLATFORM_BASE_DOMAIN!
await db.transaction(async (tx) => {
  await tx.insertInto('subscription_plans').values([
    { code: 'basic', name_ar: 'الأساسية', name_en: 'Basic', monthly_price: 25_000, annual_price: 250_000, trial_days: 14, grace_days: 3, max_products: 500, max_employees: 3, max_branches: 1, max_storage_mb: 1024 },
    { code: 'growth', name_ar: 'النمو', name_en: 'Growth', monthly_price: 60_000, annual_price: 600_000, trial_days: 14, grace_days: 7, max_products: 5000, max_employees: 15, max_branches: 3, max_storage_mb: 10_240, custom_domain: true },
  ]).onConflict((c) => c.column('code').doNothing()).execute()
  if (await tx.selectFrom('tenants').select('id').where('slug', '=', 'demo').executeTakeFirst()) return
  const plan = await tx.selectFrom('subscription_plans').select(['id', 'grace_days']).where('code', '=', 'basic').executeTakeFirstOrThrow()
  const { id } = await tx.insertInto('tenants').values({ slug: 'demo', name: 'متجر تجريبي', category: 'general' }).returning('id').executeTakeFirstOrThrow()
  await tx.insertInto('subscriptions').values({ tenant_id: id, plan_id: plan.id, billing_cycle: 'trial', starts_at: sql`now()`, ends_at: sql`now() + interval '14 days'`, grace_days: plan.grace_days }).execute()
  await sql`select provision_tenant(${id}, ${JSON.stringify({ username: 'owner', fullName: 'صاحب المتجر', passwordHash: hash })}::jsonb, ${JSON.stringify(DEFAULT_ROLES)}::jsonb)`.execute(tx)
  // The example owner still goes through the setup wizard, which opens the shop.
  await tx.insertInto('domains').values((['storefront', 'pos'] as const).map((surface) => ({ tenant_id: id, surface, hostname: `${surface === 'pos' ? 'pos-' : ''}demo.${base}`, is_default: true, is_primary: true, verified_at: new Date(), certificate_status: 'managed' }))).execute()
})
await db.close()
console.log(`Merchant sign-in: business "demo", username "owner", password "${password}" (must be changed at first sign-in)`)
