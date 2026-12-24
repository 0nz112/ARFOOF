import { randomUUID } from 'node:crypto'
import { ORDER_NEXT, type OrderStatus } from '@platform/commerce'
import { sql, type Tx } from '@platform/database'
import type { OrderDetail } from '@platform/validation'
import type { TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { fullTitle, type LineOptions } from './choices.ts'
import { shopTools, tellKitchen } from './kitchen.ts'
import { announce, moveStock, post } from './ledger.ts'
import { handOver } from './stock.controller.ts'

export async function readOrder(tx: Tx, orderId: string): Promise<OrderDetail> {
  const o = await tx.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst()
  if (!o) throw new AppError('NOT_FOUND')
  const items = await tx.selectFrom('order_items as i').innerJoin('product_variants as v', 'v.id', 'i.variant_id').innerJoin('products as p', 'p.id', 'v.product_id').selectAll('i').select('p.tracks_serials').where('i.order_id', '=', orderId).orderBy('i.id').execute()
  const devices = await tx.selectFrom('serial_numbers').select(['serial', 'variant_id']).where('order_id', '=', orderId).orderBy('serial').execute()
  const history = await tx.selectFrom('order_status_history as h').leftJoin('users as u', 'u.id', 'h.changed_by').select(['h.to_status', 'h.note', 'h.created_at', 'u.full_name']).where('h.order_id', '=', orderId).orderBy('h.created_at').execute()
  return { id: o.id, number: o.number, status: o.status, paymentStatus: o.payment_status, customerName: o.customer_name, phone: o.phone, phoneAlt: o.phone_alt, governorate: o.governorate, city: o.city, district: o.district, street: o.street, landmark: o.landmark, customerNotes: o.customer_notes, subtotal: o.subtotal, discount: o.discount, deliveryFee: o.delivery_fee, total: o.total, at: o.placed_at.toISOString(), cancellationReason: o.cancellation_reason,
    items: items.map((i) => ({ name: i.product_name, title: fullTitle(i.variant_title, i.options), quantity: Number(i.quantity), unitPrice: i.unit_price, total: i.line_total, tracksSerials: i.tracks_serials, serials: devices.filter((d) => d.variant_id === i.variant_id).map((d) => d.serial) })), history: history.map((h) => ({ to: h.to_status, note: h.note, by: h.full_name, at: h.created_at.toISOString() })), next: ORDER_NEXT[o.status as OrderStatus] }
}
async function release(tx: Tx, orderId: string, status: 'released' | 'consumed') { await tx.updateTable('stock_reservations').set({ status }).where('order_id', '=', orderId).where('status', '=', 'active').execute() }
const shippedCost = async (tx: Tx, orderId: string) => (await tx.selectFrom('inventory_movements').select(['variant_id', 'warehouse_id', sql<number>`(-sum(quantity))::float8`.as('quantity'), sql<number>`(-sum(value_delta))::bigint`.as('cost')]).where('source_type', '=', 'order').where('source_id', '=', orderId).groupBy(['variant_id', 'warehouse_id']).execute())

/**
 * Moves an order one step and keeps stock and accounts in step with it:
 *   out for delivery   reserved stock leaves the shelf; its cost is held as goods out for delivery
 *   delivered          revenue and cost are recorded; the money is still with the delivery
 *   returned           goods come back; after delivery, the revenue is reversed too
 *   cancelled          the reservation is released
 */
export async function stepOrder(tx: Tx, actor: TenantActor, orderId: string, to: OrderStatus, note: string, serials: string[] = []): Promise<void> {
  const o = await tx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst()
  if (!o) throw new AppError('NOT_FOUND')
  const from = o.status as OrderStatus
  if (!ORDER_NEXT[from].includes(to)) throw new AppError('WRONG_STEP')
  if (to === 'cancelled' && !note) throw new AppError('INVALID_INPUT', { note: 'required' })
  const p = { tenantId: actor.tenantId, userId: actor.userId, source: 'order', sourceId: o.id, text: `طلب ${o.number}` }
  let stock = o.stock_state
  if (to === 'cancelled') { await release(tx, o.id, 'released'); stock = 'released' }
  if (to === 'preparing' && (await shopTools(tx)).includes('kitchen')) {
    const { branch_id } = await tx.selectFrom('warehouses').select('branch_id').where('id', '=', o.warehouse_id).executeTakeFirstOrThrow(), items = await tx.selectFrom('order_items').selectAll().where('order_id', '=', o.id).orderBy('id').execute()
    await tellKitchen(tx, { tenantId: actor.tenantId, userId: actor.userId, branchId: branch_id, service: 'delivery', orderId: o.id }, items.map((i) => ({ variantId: i.variant_id, name: [i.product_name, i.variant_title].filter(Boolean).join('، '), addons: ((i.options as LineOptions).addons ?? []).map((a) => a.name), note: '', quantity: Number(i.quantity) })))
  }
  if (to === 'cancelled' || to === 'out_for_delivery') await tx.updateTable('kitchen_orders').set({ status: to === 'cancelled' ? 'cancelled' : 'served' }).where('order_id', '=', o.id).where('status', 'in', ['queued', 'preparing', 'ready']).execute()
  if (to === 'out_for_delivery' && stock === 'reserved') await devicesOut(tx, o.id, serials)
  if (to === 'out_for_delivery' && stock === 'reserved') {
    await release(tx, o.id, 'consumed')
    const lines = await tx.selectFrom('order_items as i').innerJoin('product_variants as v', 'v.id', 'i.variant_id').innerJoin('products as g', 'g.id', 'v.product_id').select(['i.variant_id', sql<number>`sum(i.quantity)::float8`.as('quantity')]).where('i.order_id', '=', o.id).where('g.tracks_stock', '=', true).groupBy('i.variant_id').orderBy('i.variant_id').execute()
    let cost = 0
    for (const l of lines) cost += await moveStock(tx, actor.tenantId, { warehouseId: o.warehouse_id, variantId: l.variant_id, quantity: -l.quantity, kind: 'online_sale', source: 'order', sourceId: o.id, userId: actor.userId })
    await post(tx, p, [['in_transit', cost], ['inventory', -cost]]); stock = 'shipped'
  }
  const cost = to === 'delivered' || to === 'returned' ? await shippedCost(tx, o.id) : [], sum = cost.reduce((s, c) => s + c.cost, 0)
  if (to === 'delivered') await post(tx, p, [['cash_in_delivery', o.total], ['sales_discounts', o.discount], ['sales', -o.subtotal], ['delivery_income', -o.delivery_fee], ['cogs', sum], ['in_transit', -sum]])
  let payment = o.payment_status
  if (to === 'returned') {
    for (const c of cost.filter((x) => x.quantity > 0)) await moveStock(tx, actor.tenantId, { warehouseId: c.warehouse_id, variantId: c.variant_id, quantity: c.quantity, kind: 'online_return', source: 'order', sourceId: o.id, value: c.cost, userId: actor.userId, reason: note || null, undo: o.id })
    await tx.updateTable('serial_numbers').set({ status: 'in_stock', order_id: null, sold_at: null, warranty_ends_on: null }).where('order_id', '=', o.id).execute()
    if (from === 'delivered') {
      const collected = o.payment_status === 'collected'
      await post(tx, p, [['sales_returns', o.subtotal - o.discount], ['delivery_income', o.delivery_fee], [collected ? 'safe' : 'cash_in_delivery', -o.total], ['inventory', sum], ['cogs', -sum]])
      if (collected) { payment = 'refunded'; await tx.insertInto('order_payments').values({ tenant_id: actor.tenantId, order_id: o.id, kind: 'refund', amount: o.total, recorded_by: actor.userId, idempotency_key: randomUUID() }).execute() }
    } else await post(tx, p, [['inventory', sum], ['in_transit', -sum]])
    stock = 'restocked'
  }
  await tx.updateTable('orders').set({ status: to, stock_state: stock, payment_status: payment, ...(to === 'cancelled' && { cancellation_reason: note }), ...(to === 'delivered' && { delivered_at: new Date() }) }).where('id', '=', o.id).execute()
  await tx.insertInto('order_status_history').values({ tenant_id: actor.tenantId, order_id: o.id, from_status: from, to_status: to, note: note || null, changed_by: actor.userId }).execute()
  await auditTenant(tx, actor, { action: `order.${to}`, entity: 'order', entityId: o.id, after: { number: o.number }, reason: note || null })
  await announce(tx, actor.tenantId, 'order.changed', { id: o.id, number: o.number, status: to })
}
/** Each device that leaves is named, so the right number is on the warranty. */
async function devicesOut(tx: Tx, orderId: string, serials: string[]): Promise<void> {
  const wanted = await tx.selectFrom('order_items as i').innerJoin('product_variants as v', 'v.id', 'i.variant_id').innerJoin('products as p', 'p.id', 'v.product_id').select(['i.variant_id', 'p.warranty_months', sql<number>`sum(i.quantity)::float8`.as('n')]).where('i.order_id', '=', orderId).where('p.tracks_serials', '=', true).groupBy(['i.variant_id', 'p.warranty_months']).execute()
  if (!wanted.length) return
  const devices = serials.length ? await tx.selectFrom('serial_numbers').select(['serial', 'variant_id']).where('serial', 'in', serials).execute() : []
  for (const w of wanted) { const mine = devices.filter((d) => d.variant_id === w.variant_id); if (mine.length !== w.n) throw new AppError('SERIALS_NEEDED'); for (const d of mine) await handOver(tx, d.serial, w.variant_id, { order_id: orderId }, w.warranty_months) }
}
/** The delivery handed the money over: it moves into the safe. */
export async function collectOrder(tx: Tx, actor: TenantActor, orderId: string): Promise<void> {
  const o = await tx.selectFrom('orders').select(['id', 'number', 'status', 'payment_status', 'total']).where('id', '=', orderId).forUpdate().executeTakeFirst()
  if (!o) throw new AppError('NOT_FOUND')
  if (o.payment_status === 'collected') return
  if (o.status !== 'delivered') throw new AppError('WRONG_STEP')
  if (o.total > 0) await tx.insertInto('order_payments').values({ tenant_id: actor.tenantId, order_id: o.id, kind: 'collection', amount: o.total, recorded_by: actor.userId, idempotency_key: randomUUID() }).execute()
  await tx.updateTable('orders').set({ payment_status: 'collected' }).where('id', '=', o.id).execute()
  await post(tx, { tenantId: actor.tenantId, userId: actor.userId, source: 'order_payment', sourceId: o.id, text: `تحصيل طلب ${o.number}` }, [['safe', o.total], ['cash_in_delivery', -o.total]])
  await auditTenant(tx, actor, { action: 'order.collected', entity: 'order', entityId: o.id, after: { number: o.number, amount: o.total } })
}
