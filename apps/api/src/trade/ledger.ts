import { sql, type Tx } from '@platform/database'
import { AppError } from '../common/errors.ts'
import { today } from './choices.ts'

/** Accounts beyond the starting chart are added the first time something is posted to them. */
const EXTRA = {
  safe: ['1005', 'الخزنة', 'Safe', 'asset'], in_transit: ['1210', 'بضاعة مع التوصيل', 'Goods out for delivery', 'asset'],
} as const
export type AccountKey = keyof typeof EXTRA | 'cash' | 'cash_in_delivery' | 'inventory' | 'payable' | 'owner_equity' | 'sales' | 'sales_discounts' | 'sales_returns' | 'delivery_income' | 'cogs' | 'stock_loss' | 'cash_difference'

async function account(tx: Tx, tenant_id: string, key: AccountKey): Promise<string> {
  const found = await tx.selectFrom('accounts').select('id').where('system_key', '=', key).executeTakeFirst()
  if (found) return found.id
  const extra = EXTRA[key as keyof typeof EXTRA]
  await tx.insertInto('accounts').values({ tenant_id, code: extra[0], system_key: key, name_ar: extra[1], name_en: extra[2], type: extra[3] }).onConflict((c) => c.doNothing()).execute()
  return (await tx.selectFrom('accounts').select('id').where('system_key', '=', key).executeTakeFirstOrThrow()).id
}
export const nextNumber = async (tx: Tx, kind: string): Promise<number> => (await sql<{ n: number }>`select next_document_number(${kind}) as n`.execute(tx)).rows[0]!.n

export interface Posting { tenantId: string; userId: string | null; source: string; sourceId: string; text: string; date?: string; branchId?: string | null }
/**
 * Posts one double-entry record. Amounts are signed: positive debits the account, negative credits it.
 * Zero lines are dropped. The database refuses the whole transaction if debits and credits differ.
 */
export async function post(tx: Tx, p: Posting, lines: [AccountKey | { id: string }, number][]): Promise<string | null> {
  const real = lines.filter(([, amount]) => amount !== 0)
  if (!real.length) return null
  const entry = await tx.insertInto('journal_entries').values({ tenant_id: p.tenantId, number: await nextNumber(tx, 'journal'), entry_date: p.date ? sql<Date>`${p.date}::date` : sql<Date>`(now() at time zone 'Asia/Baghdad')::date`, description: p.text, source_type: p.source, source_id: p.sourceId, created_by: p.userId }).returning('id').executeTakeFirstOrThrow()
  for (const [key, amount] of real) {
    await tx.insertInto('journal_entry_lines').values({ tenant_id: p.tenantId, entry_id: entry.id, account_id: typeof key === 'string' ? await account(tx, p.tenantId, key) : key.id, branch_id: p.branchId ?? null, debit: Math.max(amount, 0), credit: Math.max(-amount, 0) }).execute()
  }
  return entry.id
}

export interface Move { warehouseId: string; variantId: string; quantity: number; kind: string; source: string; sourceId: string; value?: number; reason?: string | null; userId: string | null; approvalId?: string | null; batchId?: string | null; /** For goods coming back: the sale or order they left with. */ undo?: string }
/** Moves stock and returns what it cost. The database works out the cost of stock going out, at weighted average. */
export async function moveStock(tx: Tx, tenant_id: string, m: Move): Promise<number> {
  if (m.batchId !== undefined) return moveOne(tx, tenant_id, m)
  const { tracks_batches } = await tx.selectFrom('product_variants as v').innerJoin('products as p', 'p.id', 'v.product_id').select('p.tracks_batches').where('v.id', '=', m.variantId).executeTakeFirst() ?? { tracks_batches: false }
  if (!tracks_batches) return moveOne(tx, tenant_id, m)
  if (m.quantity > 0) {
    // Goods that come back join the batch that expires first, so nothing old is ever sold as fresher than it is.
    const from = m.undo && await tx.selectFrom('inventory_movements as i').innerJoin('product_batches as b', 'b.id', 'i.batch_id').select('b.id').where('i.source_id', '=', m.undo).where('i.variant_id', '=', m.variantId).orderBy('b.expires_on').executeTakeFirst()
    return moveOne(tx, tenant_id, { ...m, batchId: from ? from.id : null })
  }
  await sql`select pg_advisory_xact_lock(hashtextextended(${`batch:${m.variantId}`}, 0))`.execute(tx)
  const batches = (await sql<{ id: string; left: number; expired: boolean }>`select b.id, sum(i.quantity)::float8 as left, coalesce(b.expires_on < ${today}, false) as expired from inventory_movements i join product_batches b on b.id = i.batch_id
    where i.variant_id = ${m.variantId} and i.warehouse_id = ${m.warehouseId} group by b.id, b.expires_on having sum(i.quantity) > 0 order by b.expires_on nulls last, b.id`.execute(tx)).rows
  const held = await tx.selectFrom('inventory').select('on_hand').where('variant_id', '=', m.variantId).where('warehouse_id', '=', m.warehouseId).executeTakeFirst()
  const selling = m.kind === 'sale' || m.kind === 'online_sale', milli = (n: number) => Math.round(n * 1000)
  // First what was in stock before dates were kept, then whatever expires soonest. Expired goods are never sold.
  const loose = Math.max(0, milli(Number(held?.on_hand ?? 0)) - batches.reduce((s, b) => s + milli(b.left), 0))
  let need = milli(-m.quantity), cost = 0
  for (const b of [{ id: null, left: loose / 1000, expired: false }, ...batches]) {
    if (!need || (selling && b.expired)) continue
    const take = Math.min(need, milli(b.left)); if (!take) continue
    cost += await moveOne(tx, tenant_id, { ...m, quantity: -take / 1000, batchId: b.id }); need -= take
  }
  if (need && selling && batches.some((b) => b.expired)) throw new AppError('EXPIRED_STOCK')
  return need ? cost + await moveOne(tx, tenant_id, { ...m, quantity: -need / 1000, batchId: null }) : cost
}
async function moveOne(tx: Tx, tenant_id: string, m: Move): Promise<number> {
  const row = await tx.insertInto('inventory_movements').values({ tenant_id, warehouse_id: m.warehouseId, variant_id: m.variantId, quantity: String(m.quantity), kind: m.kind, source_type: m.source, source_id: m.sourceId, value_delta: m.value ?? null, reason: m.reason ?? null, created_by: m.userId, override_approval_id: m.approvalId ?? null, batch_id: m.batchId ?? null }).returning('value_delta').executeTakeFirstOrThrow()
  return Math.abs(row.value_delta ?? 0)
}
export const mainWarehouse = (tx: Tx) => tx.selectFrom('warehouses').select(['id', 'branch_id']).where('is_default', '=', true).executeTakeFirstOrThrow()

/** Tells open screens that something happened. `notify` wakes them once the transaction is saved. */
export async function announce(tx: Tx, tenant_id: string, kind: string, payload: object): Promise<void> {
  await tx.insertInto('notifications').values({ tenant_id, kind, payload: JSON.stringify(payload) }).execute()
}
