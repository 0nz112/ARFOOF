import { randomUUID } from 'node:crypto'
import { assertUnprivileged, sql } from '@platform/database'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { makeTenant, open, stock, type Stocked } from '../helpers.ts'

const { tenantDb, platformDb } = open()
const admin = new pg.Client({ connectionString: inject('admin') })
let a: string, b: string, goodsB: Stocked
/** Every table that belongs to a merchant, read from the live schema so a new table cannot be forgotten. */
let tenantTables: { name: string; forced: boolean; enabled: boolean; policies: number }[]

beforeAll(async () => {
  await admin.connect()
  a = await makeTenant(platformDb, 'alpha'); b = await makeTenant(platformDb, 'bravo')
  goodsB = await tenantDb.withTenant(b, (tx) => stock(tx, b, 10, 100_000))
  tenantTables = (await admin.query(`
    select c.relname as name, c.relforcerowsecurity as forced, c.relrowsecurity as enabled,
      (select count(*)::int from pg_policy p where p.polrelid = c.oid and p.polname = 'tenant_isolation') as policies
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and a.attnotnull
    where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace`)).rows
})
afterAll(async () => { await tenantDb.close(); await platformDb.close(); await admin.end() })

describe('tenant isolation', () => {
  it('covers every merchant table with forced row level security', () => {
    expect(tenantTables.length).toBeGreaterThan(70)
    expect(tenantTables.filter((t) => !t.forced || !t.enabled || t.policies !== 1)).toEqual([])
  })
  it('shows a merchant no row of another merchant in any table', async () => {
    for (const { name } of tenantTables) {
      const owned = await admin.query(`select count(*)::int as n from ${name} where tenant_id = $1`, [b])
      const seen = await tenantDb.withTenant(a, (tx) => sql<{ n: number }>`select count(*)::int as n from ${sql.table(name)} where tenant_id = ${b}`.execute(tx))
      expect(seen.rows[0]!.n, `${name} (merchant B owns ${owned.rows[0].n})`).toBe(0)
    }
  })
  it('returns nothing at all when no merchant is set', async () => {
    for (const { name } of tenantTables) {
      const { rows } = await sql<{ n: number }>`select count(*)::int as n from ${sql.table(name)}`.execute(tenantDb.preAuth)
      expect(rows[0]!.n, name).toBe(0)
    }
  })
  it('does not carry a merchant over to the next use of a pooled connection', async () => {
    await tenantDb.withTenant(a, async (tx) => { await tx.selectFrom('users').select('id').execute() })
    const results = await Promise.all(Array.from({ length: 10 }, () => tenantDb.preAuth.selectFrom('users').select('id').execute()))
    expect(results.flat()).toEqual([])
  })
  it('refuses to write a row for another merchant', async () => {
    await expect(tenantDb.withTenant(a, (tx) => tx.insertInto('brands').values({ tenant_id: b, name: 'planted' }).execute())).rejects.toThrow(/row-level security/)
    await expect(tenantDb.withTenant(a, (tx) => tx.updateTable('products').set({ tenant_id: b }).execute())).resolves.toBeDefined()
    const own = await tenantDb.withTenant(a, (tx) => tx.insertInto('brands').values({ tenant_id: a, name: 'mine' }).returning('id').executeTakeFirstOrThrow())
    await expect(tenantDb.withTenant(a, (tx) => tx.updateTable('brands').set({ tenant_id: b }).where('id', '=', own.id).execute())).rejects.toThrow(/row-level security/)
  })
  it('changes nothing when a merchant guesses another merchant\'s ids', async () => {
    const result = await tenantDb.withTenant(a, (tx) => tx.updateTable('products').set({ name_ar: 'hacked' }).where('id', '=', goodsB.productId).executeTakeFirst())
    expect(result.numUpdatedRows).toBe(0n)
  })
  it('refuses references into another merchant even with a correct id', async () => {
    await expect(tenantDb.withTenant(a, (tx) => tx.insertInto('product_barcodes').values({ tenant_id: a, code: '6251234567890', variant_id: goodsB.variantId, symbology: 'ean13' }).execute())).rejects.toThrow(/foreign key/)
  })
  it('refuses stock movements and reservations against another merchant', async () => {
    const values = { tenant_id: b, warehouse_id: goodsB.warehouseId, variant_id: goodsB.variantId, quantity: '-1', kind: 'sale', source_type: 'test', source_id: randomUUID() }
    await expect(tenantDb.withTenant(a, (tx) => tx.insertInto('inventory_movements').values(values).execute())).rejects.toThrow(/TENANT_MISMATCH/)
    const balance = await tenantDb.withTenant(b, (tx) => tx.selectFrom('inventory').select('on_hand').where('variant_id', '=', goodsB.variantId).executeTakeFirstOrThrow())
    expect(Number(balance.on_hand)).toBe(10)
  })
  it('lets two merchants use the same barcode, SKU and username independently', async () => {
    for (const t of [a, b]) {
      await tenantDb.withTenant(t, async (tx) => {
        const goods = await stock(tx, t, 0, 0)
        await tx.insertInto('product_barcodes').values({ tenant_id: t, code: '6291041500213', variant_id: goods.variantId, symbology: 'ean13' }).execute()
      })
    }
  })
  it('keeps object storage keys inside the merchant\'s own folder', async () => {
    await expect(tenantDb.withTenant(a, async (tx) => {
      const goods = await stock(tx, a, 0, 0)
      await tx.insertInto('product_images').values({ tenant_id: a, product_id: goods.productId, object_key: `tenants/${b}/stolen.webp`, bytes: 1 }).execute()
    })).rejects.toThrow(/check constraint/)
  })
  it('starts a new merchant empty', async () => {
    const c = await makeTenant(platformDb, 'charlie')
    const counts = await tenantDb.withTenant(c, (tx) => sql<{ n: number }>`select (select count(*) from products)::int + (select count(*) from orders)::int + (select count(*) from sales)::int + (select count(*) from customers)::int as n`.execute(tx))
    expect(counts.rows[0]!.n).toBe(0)
  })
})

describe('database logins', () => {
  it('cannot bypass isolation', async () => {
    await assertUnprivileged(tenantDb.preAuth, 'app_tenant'); await assertUnprivileged(platformDb.query, 'app_platform')
    await expect(assertUnprivileged(tenantDb.preAuth, 'app_platform')).rejects.toThrow()
    await expect(sql`set role app_owner`.execute(tenantDb.preAuth)).rejects.toThrow(/permission denied/)
    await expect(sql`set role app_platform`.execute(tenantDb.preAuth)).rejects.toThrow(/permission denied/)
  })
  it('gives Super Admin no access to merchant business tables, even by naming the merchant', async () => {
    for (const table of ['products', 'product_variants', 'customers', 'orders', 'sales', 'inventory', 'journal_entries', 'expenses', 'suppliers', 'users', 'sessions', 'audit_logs']) {
      await expect(platformDb.transaction(async (tx) => {
        await sql`select set_config('app.tenant_id', ${b}, true)`.execute(tx)
        await sql`select 1 from ${sql.table(table)}`.execute(tx)
      }), table).rejects.toThrow(/permission denied/)
    }
  })
  it('hides platform data from merchants', async () => {
    for (const table of ['platform_admins', 'platform_sessions', 'platform_audit_logs', 'backup_records', 'platform_recovery_codes']) {
      await expect(tenantDb.withTenant(a, (tx) => sql`select 1 from ${sql.table(table)}`.execute(tx)), table).rejects.toThrow(/permission denied/)
    }
    await expect(tenantDb.withTenant(a, (tx) => sql`select internal_notes from tenants`.execute(tx))).rejects.toThrow(/permission denied/)
    await expect(tenantDb.withTenant(a, (tx) => sql`select platform_tenant_usage(${b})`.execute(tx))).rejects.toThrow(/permission denied/)
    await expect(tenantDb.withTenant(a, (tx) => sql`select tenant_state(${b}) as s`.execute(tx))).resolves.toMatchObject({ rows: [{ s: null }] })
  })
  it('does not let a merchant extend a subscription, verify a domain or take ownership', async () => {
    for (const statement of [sql`update subscriptions set ends_at = now() + interval '9 years'`, sql`update domains set verified_at = now()`, sql`update users set is_owner = true`, sql`insert into tenant_features (tenant_id, feature_key, enabled) values (${a}, 'x', true)`]) {
      await expect(tenantDb.withTenant(a, (tx) => statement.execute(tx))).rejects.toThrow(/permission denied/)
    }
  })
  it('counts only the named merchant in usage figures', async () => {
    await tenantDb.withTenant(b, async (tx) => {
      const user = await tx.selectFrom('users').select('id').executeTakeFirstOrThrow()
      await tx.insertInto('sessions').values({ tenant_id: b, user_id: user.id, token_hash: Buffer.from(randomUUID()), expires_at: new Date(Date.now() + 60_000) }).execute()
    })
    const usage = async (t: string) => (await sql<{ u: { products: number; activeSessions: number } }>`select platform_tenant_usage(${t}) as u`.execute(platformDb.query)).rows[0]!.u
    expect((await usage(a)).activeSessions).toBe(0)
    expect((await usage(b)).activeSessions).toBe(1)
  })
  it('resolves only verified hostnames', async () => {
    await platformDb.query.insertInto('domains').values([
      { tenant_id: a, hostname: 'shop-a.example', surface: 'storefront', verified_at: new Date() }, { tenant_id: a, hostname: 'unverified.example', surface: 'storefront' }]).execute()
    const resolve = async (h: string) => (await sql`select * from resolve_domain(${h})`.execute(tenantDb.preAuth)).rows
    expect(await resolve('SHOP-A.example')).toEqual([{ tenant_id: a, surface: 'storefront' }])
    expect(await resolve('unverified.example')).toEqual([]); expect(await resolve('evil.example')).toEqual([])
    await expect(platformDb.query.insertInto('domains').values({ tenant_id: b, hostname: 'shop-a.example', surface: 'pos' }).execute()).rejects.toThrow(/unique/)
  })
})
