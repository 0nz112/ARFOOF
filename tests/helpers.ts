import { randomUUID } from 'node:crypto'
import { DEFAULT_ROLES } from '@platform/permissions'
import { createPlatformDatabase, createTenantDatabase, sql, type Database, type PlatformDatabase, type Tx } from '@platform/database'
import { inject } from 'vitest'

export const open = () => ({ tenantDb: createTenantDatabase(inject('tenant'), 5), platformDb: createPlatformDatabase(inject('platform'), 3) })

export async function makeTenant(platformDb: PlatformDatabase, slug: string, passwordHash = 'x'): Promise<string> {
  return platformDb.transaction(async (tx) => {
    const { id } = await tx.insertInto('tenants').values({ slug, name: `Shop ${slug}`, status: 'active' }).returning('id').executeTakeFirstOrThrow()
    const owner = JSON.stringify({ username: 'owner', fullName: `Owner ${slug}`, phone: '+9647701234567', passwordHash })
    await sql`select provision_tenant(${id}, ${owner}::jsonb, ${JSON.stringify(DEFAULT_ROLES)}::jsonb)`.execute(tx)
    return id
  })
}
export interface Stocked { warehouseId: string; variantId: string; productId: string; userId: string }
/** One product with `quantity` units that cost `value` in total. */
export async function stock(tx: Tx, tenant_id: string, quantity: number, value: number): Promise<Stocked> {
  const warehouse = await tx.selectFrom('warehouses').select('id').executeTakeFirstOrThrow()
  const user = await tx.selectFrom('users').select('id').executeTakeFirstOrThrow()
  const product = await tx.insertInto('products').values({ tenant_id, name_ar: 'قميص', slug: randomUUID() }).returning('id').executeTakeFirstOrThrow()
  const variant = await tx.insertInto('product_variants').values({ tenant_id, product_id: product.id, sku: randomUUID(), selling_price: 25_000 }).returning('id').executeTakeFirstOrThrow()
  if (quantity) await move(tx, tenant_id, warehouse.id, variant.id, quantity, value)
  return { warehouseId: warehouse.id, variantId: variant.id, productId: product.id, userId: user.id }
}
export const move = (tx: Tx, tenant_id: string, warehouse_id: string, variant_id: string, quantity: number, value: number | null = null) =>
  tx.insertInto('inventory_movements').values({ tenant_id, warehouse_id, variant_id, kind: quantity > 0 ? 'receipt' : 'sale', quantity: String(quantity), value_delta: value, source_type: 'test', source_id: randomUUID() })
    .returningAll().executeTakeFirstOrThrow()
export type Dbs = { tenantDb: Database; platformDb: PlatformDatabase }
