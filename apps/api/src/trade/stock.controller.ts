import { createHash, randomUUID } from 'node:crypto'
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common'
import { sql, type Database, type Tx } from '@platform/database'
import { serialKind } from '@platform/commerce'
import { adjustStock, id, listSerials, pageQuery, paySupplier, receiveStock, saveSupplier, type Expiring, type Movement, type Page, type Serial, type Supplier, type z } from '@platform/validation'
import { Accepts, Actor, Tenant, TENANT_DB, valid, type TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { fullTitle, today } from './choices.ts'
import { mainWarehouse, moveStock, nextNumber, post } from './ledger.ts'

/** Runs work once per key. A repeat of the same request gets the first answer; a different request with that key is refused. */
export async function once<T extends object>(tx: Tx, tenant_id: string, scope: string, key: string, request: object, work: () => Promise<T>): Promise<T> {
  const request_hash = createHash('sha256').update(JSON.stringify(request)).digest()
  const mine = await tx.insertInto('idempotency_keys').values({ tenant_id, scope, key, request_hash }).onConflict((c) => c.doNothing()).returning('key').executeTakeFirst()
  if (!mine) {
    const seen = await tx.selectFrom('idempotency_keys').select(['request_hash', 'response']).where('scope', '=', scope).where('key', '=', key).executeTakeFirstOrThrow()
    if (!seen.request_hash.equals(request_hash) || !seen.response) throw new AppError('CONFLICT')
    return seen.response as T
  }
  const response = await work()
  await tx.updateTable('idempotency_keys').set({ response: JSON.stringify(response) }).where('scope', '=', scope).where('key', '=', key).execute()
  return response
}

@Controller('v1')
export class StockController {
  constructor(@Inject(TENANT_DB) private readonly db: Database) {}

  @Get('suppliers') @Tenant('inventory.view', 'Suppliers and what is owed to each')
  suppliers(@Actor() actor: TenantActor): Promise<Supplier[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.selectFrom('suppliers as s').select(['id', 'name', 'phone', 'address', 'notes', sql<number>`(select coalesce(sum(total - paid), 0)::bigint from purchases p where p.supplier_id = s.id and p.status = 'received')`.as('balance')]).where('is_active', '=', true).orderBy('name').execute())
      .map((s) => ({ ...s, balance: actor.permissions.has('products.view_cost') ? s.balance : 0 })))
  }
  @Post('suppliers') @Tenant('inventory.manage', 'Add a supplier') @Accepts(saveSupplier)
  addSupplier(@Body(valid(saveSupplier)) b: z.infer<typeof saveSupplier>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => { const s = await tx.insertInto('suppliers').values({ tenant_id: actor.tenantId, ...b }).returning('id').executeTakeFirstOrThrow(); await auditTenant(tx, actor, { action: 'supplier.created', entity: 'supplier', entityId: s.id, after: { nameAr: b.name } }); return s })
  }
  @Patch('suppliers/:id') @HttpCode(204) @Tenant('inventory.manage', 'Change a supplier') @Accepts(saveSupplier)
  editSupplier(@Param('id', valid(id)) supplierId: string, @Body(valid(saveSupplier)) b: z.infer<typeof saveSupplier>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => { if (!(await tx.updateTable('suppliers').set(b).where('id', '=', supplierId).returning('id').executeTakeFirst())) throw new AppError('NOT_FOUND') })
  }
  @Post('suppliers/:id/pay') @HttpCode(204) @Tenant('finance.manage', 'Pay a supplier from the safe, oldest bill first') @Accepts(paySupplier)
  pay(@Param('id', valid(id)) supplierId: string, @Body(valid(paySupplier)) b: z.infer<typeof paySupplier>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const bills = await tx.selectFrom('purchases').select(['id', 'total', 'paid']).where('supplier_id', '=', supplierId).where('status', '=', 'received').whereRef('paid', '<', 'total').orderBy('number').forUpdate().execute()
      let left = b.amount
      for (const bill of bills) { const part = Math.min(left, bill.total - bill.paid); left -= part; if (part) await tx.updateTable('purchases').set({ paid: bill.paid + part }).where('id', '=', bill.id).execute() }
      if (left > 0) throw new AppError('INVALID_INPUT', { amount: 'more_than_owed' })
      await post(tx, { tenantId: actor.tenantId, userId: actor.userId, source: 'supplier_payment', sourceId: supplierId, text: 'دفعة إلى مورد' }, [['payable', b.amount], ['safe', -b.amount]])
      await auditTenant(tx, actor, { action: 'supplier.paid', entity: 'supplier', entityId: supplierId, after: { amount: b.amount } })
    })
  }

  @Post('stock/receive') @HttpCode(200) @Tenant('inventory.manage', 'Receive goods. With a supplier it is a purchase; without one it is opening stock.') @Accepts(receiveStock)
  receive(@Body(valid(receiveStock)) b: z.infer<typeof receiveStock>, @Actor() actor: TenantActor): Promise<{ total: number }> {
    return this.db.withTenant(actor.tenantId, (tx) => once(tx, actor.tenantId, 'receive', b.idempotencyKey, b, async () => {
      const tenant_id = actor.tenantId, wh = await mainWarehouse(tx), total = b.items.reduce((s, i) => s + i.lineCost, 0), sourceId = randomUUID()
      if (b.paid > total) throw new AppError('INVALID_INPUT', { paid: 'more_than_owed' })
      if (b.supplierId) {
        await tx.insertInto('purchases').values({ id: sourceId, tenant_id, number: await nextNumber(tx, 'purchase'), supplier_id: b.supplierId, warehouse_id: wh.id, supplier_reference: b.reference || null, status: 'received', subtotal: total, total, paid: b.paid, received_at: new Date(), created_by: actor.userId }).execute()
      }
      const kinds = new Map((await tx.selectFrom('product_variants as v').innerJoin('products as p', 'p.id', 'v.product_id').select(['v.id', 'p.tracks_serials', 'p.tracks_batches']).where('v.id', 'in', b.items.map((i) => i.variantId)).execute()).map((r) => [r.id, r]))
      for (const [at, i] of [...b.items.entries()].sort(([, x], [, y]) => x.variantId.localeCompare(y.variantId))) {
        const kind = kinds.get(i.variantId); let batchId: string | null = null
        if (kind?.tracks_serials) { if (new Set(i.serials).size !== i.quantity) throw new AppError('INVALID_INPUT', { [`items.${at}.serials`]: 'serials_count' }); await takeIn(tx, tenant_id, i.variantId, wh.id, i.serials) }
        if (kind?.tracks_batches) {
          if (!i.expiresOn) throw new AppError('INVALID_INPUT', { [`items.${at}.expiresOn`]: 'required' })
          // Without a number on the box, the date itself names the batch.
          const row = await tx.insertInto('product_batches').values({ tenant_id, variant_id: i.variantId, batch_number: i.batchNumber || i.expiresOn, expires_on: sql<Date>`${i.expiresOn}::date` }).onConflict((c) => c.columns(['tenant_id', 'variant_id', 'batch_number']).doUpdateSet({ expires_on: sql<Date>`${i.expiresOn}::date` })).returning('id').executeTakeFirstOrThrow(); batchId = row.id
        }
        if (b.supplierId) await tx.insertInto('purchase_items').values({ tenant_id, purchase_id: sourceId, variant_id: i.variantId, batch_id: batchId, quantity: String(i.quantity), line_cost: i.lineCost }).execute()
        await moveStock(tx, tenant_id, { warehouseId: wh.id, variantId: i.variantId, quantity: i.quantity, kind: 'receipt', source: b.supplierId ? 'purchase' : 'opening', sourceId, value: i.lineCost, userId: actor.userId, batchId })
      }
      await post(tx, { tenantId: tenant_id, userId: actor.userId, source: b.supplierId ? 'purchase' : 'opening_stock', sourceId, text: b.supplierId ? 'شراء بضاعة' : 'بضاعة أول المدة' }, b.supplierId ? [['inventory', total], ['payable', b.paid - total], ['safe', -b.paid]] : [['inventory', total], ['owner_equity', -total]])
      await auditTenant(tx, actor, { action: 'stock.received', entity: 'purchase', entityId: sourceId, after: { items: b.items.length, total } })
      return { total }
    }))
  }
  @Post('stock/adjust') @HttpCode(204) @Tenant('inventory.manage', 'Correct stock after damage, expiry or a count') @Accepts(adjustStock)
  adjust(@Body(valid(adjustStock)) b: z.infer<typeof adjustStock>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const wh = await mainWarehouse(tx), sourceId = randomUUID()
      let quantity = b.quantity, value: number | undefined
      const p = await tx.selectFrom('product_variants as v').innerJoin('products as p', 'p.id', 'v.product_id').select('p.tracks_serials').where('v.id', '=', b.variantId).executeTakeFirst(); if (!p) throw new AppError('NOT_FOUND')
      const now = await tx.selectFrom('inventory').select(['on_hand', 'stock_value']).where('variant_id', '=', b.variantId).where('warehouse_id', '=', wh.id).executeTakeFirst()
      if (b.kind === 'damage' || b.kind === 'expiry') quantity = -Math.abs(quantity)
      if (p.tracks_serials) {
        if (Math.abs(quantity) !== 1 || !b.serial) throw new AppError('INVALID_INPUT', { serial: 'required' })
        if (quantity > 0) await takeIn(tx, actor.tenantId, b.variantId, wh.id, [b.serial])
        else if (!(await tx.updateTable('serial_numbers').set({ status: 'damaged' }).where('serial', '=', b.serial).where('variant_id', '=', b.variantId).where('status', '=', 'in_stock').returning('id').executeTakeFirst())) throw new AppError('SERIAL_UNAVAILABLE')
      }
      if (quantity > 0) { const onHand = Number(now?.on_hand ?? 0); value = onHand > 0 ? Math.round(((now?.stock_value ?? 0) / onHand) * quantity) : 0 }
      const cost = await moveStock(tx, actor.tenantId, { warehouseId: wh.id, variantId: b.variantId, quantity, kind: b.kind, source: 'adjustment', sourceId, value, reason: b.reason, userId: actor.userId, ...(b.batchId && { batchId: b.batchId }) })
      const signed = quantity > 0 ? cost : -cost
      await post(tx, { tenantId: actor.tenantId, userId: actor.userId, source: 'adjustment', sourceId, text: b.reason }, [['inventory', signed], ['stock_loss', -signed]])
      await auditTenant(tx, actor, { action: 'stock.adjusted', entity: 'variant', entityId: b.variantId, after: { quantity, kind: b.kind }, reason: b.reason })
    })
  }
  /** Find a device by its number, or everything a customer bought by their phone number. */
  @Get('serials') @Tenant('products.view', 'Serial and IMEI numbers, where each device is, and its warranty')
  serials(@Query(valid(listSerials)) q: z.infer<typeof listSerials>, @Actor() actor: TenantActor): Promise<Page<Serial>> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const seesPeople = actor.permissions.has('customers.view'), digits = q.search.replace(/\D/g, '').replace(/^0/, '')
      let f = tx.selectFrom('serial_numbers as n').innerJoin('product_variants as v', 'v.id', 'n.variant_id').innerJoin('products as p', 'p.id', 'v.product_id').leftJoin('sales as s', 's.id', 'n.sale_id').leftJoin('orders as o', 'o.id', 'n.order_id').leftJoin('customers as c', (j) => j.on(sql<boolean>`c.id = coalesce(s.customer_id, o.customer_id)`))
      if (q.variantId) f = f.where('n.variant_id', '=', q.variantId)
      if (q.status !== 'all') f = f.where('n.status', '=', q.status)
      if (q.search) { const like = (x: string) => `%${x.replace(/[\\%_]/g, '\\$&')}%`; f = f.where((e) => e.or([e('n.serial', 'like', like(q.search.toUpperCase().replace(/\s/g, ''))), e('p.name_ar', 'ilike', like(q.search)), ...(seesPeople && digits.length >= 6 ? [e('c.phone', 'like', like(digits))] : [])])) }
      const { total } = await f.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const rows = await f.select(['n.serial', 'n.kind', 'n.status', 'n.variant_id', 'n.received_at', 'n.sold_at', sql<string | null>`n.warranty_ends_on::text`.as('ends'), 'p.name_ar', 'v.title', 's.number as sale', 'o.number as order', 'c.full_name', 'c.phone']).orderBy((e) => e.fn.coalesce('n.sold_at', 'n.received_at'), 'desc').orderBy('n.serial').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute()
      return { total, page: q.page, pageSize: q.pageSize, items: rows.map((r) => ({ serial: r.serial, kind: r.kind, status: r.status, variantId: r.variant_id, name: fullTitle([r.name_ar, r.title].filter(Boolean).join('، '), null), receivedAt: r.received_at.toISOString(), soldAt: r.sold_at?.toISOString() ?? null, saleNumber: r.sale, orderNumber: r.order, customer: seesPeople && r.full_name !== r.phone ? r.full_name : null, phone: seesPeople ? r.phone : null, warrantyEndsOn: r.ends })) }
    })
  }
  @Get('stock/expiring') @Tenant('inventory.view', 'Batches that have expired or will within 90 days, soonest first')
  expiring(@Actor() actor: TenantActor): Promise<Expiring[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => (await sql<{ id: string; variant_id: string; name_ar: string; title: string; batch_number: string; expires_on: string; days: number; quantity: number }>`
      select b.id, b.variant_id, p.name_ar, v.title, b.batch_number, b.expires_on::text as expires_on, (b.expires_on - ${today}) as days, sum(m.quantity)::float8 as quantity
      from product_batches b join inventory_movements m on m.batch_id = b.id join product_variants v on v.id = b.variant_id join products p on p.id = v.product_id
      where b.expires_on <= ${today} + 90 group by b.id, b.variant_id, p.name_ar, v.title, b.batch_number, b.expires_on having sum(m.quantity) > 0 order by b.expires_on, p.name_ar limit 500`.execute(tx)).rows
      .map((r) => ({ batchId: r.id, variantId: r.variant_id, name: [r.name_ar, r.title].filter(Boolean).join('، '), batchNumber: r.batch_number, expiresOn: r.expires_on, days: r.days, quantity: r.quantity })))
  }
  @Get('stock/movements') @Tenant('inventory.view', 'Every stock movement, newest first')
  movements(@Query(valid(pageQuery)) q: z.infer<typeof pageQuery>, @Actor() actor: TenantActor): Promise<Page<Movement>> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const base = tx.selectFrom('inventory_movements as m').innerJoin('product_variants as v', 'v.id', 'm.variant_id').innerJoin('products as p', 'p.id', 'v.product_id').leftJoin('users as u', 'u.id', 'm.created_by').where((e) => (q.search ? e('p.name_ar', 'ilike', `%${q.search.replace(/[\\%_]/g, '\\$&')}%`) : e.val(true)))
      const { total } = await base.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const rows = await base.select(['m.id', 'm.created_at', 'p.name_ar', 'v.title', 'm.kind', 'm.quantity', 'm.on_hand_after', 'm.reason', 'u.full_name']).orderBy('m.created_at', 'desc').orderBy('m.id').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute()
      return { total, page: q.page, pageSize: q.pageSize, items: rows.map((r) => ({ id: r.id, at: r.created_at.toISOString(), product: r.name_ar, variant: r.title, kind: r.kind, quantity: Number(r.quantity), onHandAfter: Number(r.on_hand_after), reason: r.reason, by: r.full_name })) }
    })
  }
}

/** Puts devices on the shelf. One that was sold or came back earlier may return under the same number; one already here may not. */
export async function takeIn(tx: Tx, tenant_id: string, variant_id: string, warehouse_id: string, serials: string[]): Promise<void> {
  for (const serial of serials) {
    const back = { variant_id, warehouse_id, status: 'in_stock', sale_id: null, order_id: null, sold_at: null, warranty_ends_on: null, received_at: new Date() }
    const row = await tx.insertInto('serial_numbers').values({ tenant_id, serial, kind: serialKind(serial), ...back }).onConflict((c) => c.columns(['tenant_id', 'serial']).doUpdateSet(back).where('serial_numbers.status', '<>', 'in_stock')).returning('id').executeTakeFirst()
    if (!row) throw new AppError('INVALID_INPUT', { serials: 'serial_taken' })
  }
}
/** Marks one device as sold. Two tills asking for the same device: the second is refused. */
export async function handOver(tx: Tx, serial: string, variantId: string, to: { sale_id: string } | { order_id: string }, warrantyMonths: number | null): Promise<string> {
  const row = await tx.updateTable('serial_numbers').set({ status: 'sold', sold_at: new Date(), sale_id: null, order_id: null, ...to, warranty_ends_on: warrantyMonths ? sql<Date>`(${today} + make_interval(months => ${warrantyMonths}))::date` : null }).where('serial', '=', serial).where('variant_id', '=', variantId).where('status', '=', 'in_stock').returning('id').executeTakeFirst()
  if (!row) throw new AppError('SERIAL_UNAVAILABLE')
  return row.id
}
