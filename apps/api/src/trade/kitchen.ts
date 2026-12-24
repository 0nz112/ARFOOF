import { randomUUID } from 'node:crypto'
import type { KitchenLine, Tool } from '@platform/commerce'
import { sql, type Tx } from '@platform/database'
import type { CartLine, KitchenTicket, SavedCart, Table } from '@platform/validation'
import { nextNumber } from './ledger.ts'

export const shopTools = async (tx: Tx): Promise<Tool[]> => (await tx.selectFrom('tenant_settings').select('tools').executeTakeFirstOrThrow()).tools as Tool[]
/** Ids that sort in the order the lines were entered, so receipts and tickets list them the same way. */
export const orderedIds = (n: number): string[] => Array.from({ length: n }, () => randomUUID()).sort()

interface Send { tenantId: string; userId: string | null; branchId: string; service: KitchenTicket['service']; tableId?: string | null; billId?: string | null; saleId?: string | null; orderId?: string | null }
/** Makes a kitchen ticket out of new and stopped portions. Nothing to say means no ticket. */
export async function tellKitchen(tx: Tx, s: Send, added: KitchenLine[], cancelled: KitchenLine[] = []): Promise<KitchenTicket | null> {
  if (!added.length && !cancelled.length) return null
  const { id } = await tx.insertInto('kitchen_orders').values({ tenant_id: s.tenantId, number: await nextNumber(tx, 'kitchen'), branch_id: s.branchId, service: s.service, table_id: s.tableId ?? null, bill_id: s.billId ?? null, sale_id: s.saleId ?? null, order_id: s.orderId ?? null, created_by: s.userId }).returning('id').executeTakeFirstOrThrow()
  const all = [...added.map((l) => ({ l, stop: false })), ...cancelled.map((l) => ({ l, stop: true }))], ids = orderedIds(all.length)
  await tx.insertInto('kitchen_order_items').values(all.map(({ l, stop }, i) => ({ id: ids[i]!, tenant_id: s.tenantId, kitchen_order_id: id, variant_id: l.variantId, product_name: l.name, quantity: String(l.quantity), options: JSON.stringify({ addons: l.addons }), notes: l.note, cancelled: stop }))).execute()
  return (await readTickets(tx, id))[0]!
}
export async function readTickets(tx: Tx, only?: string): Promise<KitchenTicket[]> {
  let q = tx.selectFrom('kitchen_orders as k').leftJoin('restaurant_tables as t', 't.id', 'k.table_id').leftJoin('orders as o', 'o.id', 'k.order_id').select(['k.id', 'k.number', 'k.service', 'k.status', 'k.created_at', 'k.ready_at', 't.name', 'o.number as order_number'])
  q = only ? q.where('k.id', '=', only) : q.where((e) => e.or([e('k.status', 'in', ['queued', 'preparing', 'ready']), e.and([e('k.status', '=', 'served'), e('k.updated_at', '>', sql<Date>`now() - interval '15 minutes'`)])]))
  const rows = await q.orderBy('k.created_at').limit(200).execute(); if (!rows.length) return []
  const items = await tx.selectFrom('kitchen_order_items').select(['kitchen_order_id', 'product_name', 'quantity', 'options', 'notes', 'cancelled']).where('kitchen_order_id', 'in', rows.map((r) => r.id)).orderBy('id').execute()
  return rows.map((r) => ({ id: r.id, number: r.number, service: r.service as KitchenTicket['service'], table: r.name, orderNumber: r.order_number, status: r.status as KitchenTicket['status'], at: r.created_at.toISOString(), readyAt: r.ready_at?.toISOString() ?? null,
    items: items.filter((i) => i.kitchen_order_id === r.id).map((i) => ({ name: i.product_name, quantity: Number(i.quantity), addons: (i.options as { addons?: string[] }).addons ?? [], note: i.notes, cancelled: i.cancelled })) }))
}
export async function readTables(tx: Tx, all = false): Promise<Table[]> {
  let q = tx.selectFrom('restaurant_tables as t').leftJoin('suspended_sales as b', (j) => j.onRef('b.table_id', '=', 't.id').on('b.resumed_at', 'is', null).on('b.cancelled_at', 'is', null))
    .select(['t.id', 't.name', 't.seats', 't.is_active', 'b.id as bill', 'b.version', 'b.cart', 'b.created_at as since', sql<number>`(select count(*) from kitchen_orders k where k.bill_id = b.id and k.status in ('queued', 'preparing'))`.as('waiting'), sql<boolean>`exists (select 1 from kitchen_orders k where k.bill_id = b.id and k.status = 'ready')`.as('ready')])
  if (!all) q = q.where('t.is_active', '=', true)
  // "Table 2" comes before "Table 10": sort by the number in the name first.
  return (await q.orderBy(sql`nullif(substring(t.name from '[0-9]+'), '')::numeric nulls last`).orderBy('t.name').execute())
    .map((t) => ({ id: t.id, name: t.name, seats: t.seats, isActive: t.is_active, bill: t.bill ? { id: t.bill, version: t.version!, cart: t.cart as SavedCart, since: t.since!.toISOString(), waiting: t.waiting, ready: t.ready } : null }))
}
export const kitchenLine = (l: CartLine, name: string, addons: string[]): KitchenLine => ({ variantId: l.variantId, name, addons, note: l.note ?? '', quantity: l.quantity })
