import { randomUUID } from 'node:crypto'
import { sql, type Tx } from '@platform/database'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { makeTenant, move, open, stock } from '../helpers.ts'

const { tenantDb, platformDb } = open()
let t: string
const run = <T>(work: (tx: Tx) => Promise<T>) => tenantDb.withTenant(t, work)
const balance = (tx: Tx, variant: string) => tx.selectFrom('inventory').select(['on_hand', 'reserved', 'stock_value']).where('variant_id', '=', variant).executeTakeFirstOrThrow()
beforeAll(async () => { t = await makeTenant(platformDb, 'ledger') })
afterAll(async () => { await tenantDb.close(); await platformDb.close() })

async function order(tx: Tx) {
  const warehouse = await tx.selectFrom('warehouses').select('id').executeTakeFirstOrThrow()
  const customer = await tx.insertInto('customers').values({ tenant_id: t, full_name: 'زبون' }).returning('id').executeTakeFirstOrThrow()
  const number = (await sql<{ n: number }>`select next_document_number('order') as n`.execute(tx)).rows[0]!.n
  return tx.insertInto('orders').values({ tenant_id: t, number, tracking_token_hash: Buffer.from(randomUUID()), customer_id: customer.id, warehouse_id: warehouse.id, currency: 'IQD', subtotal: 25_000, delivery_fee: 5_000, total: 30_000, customer_name: 'زبون', phone: '+9647701234567', governorate: 'baghdad', city: 'الكرادة', idempotency_key: randomUUID() }).returning('id').executeTakeFirstOrThrow()
}

describe('stock ledger', () => {
  it('costs stock at weighted average and leaves no rounding residue', async () => run(async (tx) => {
    const g = await stock(tx, t, 3, 10_000) // 3,333.33 each
    await move(tx, t, g.warehouseId, g.variantId, 2, 9_000)
    expect(await balance(tx, g.variantId)).toMatchObject({ stock_value: 19_000 })
    const costs = []
    for (let i = 0; i < 5; i++) costs.push((await move(tx, t, g.warehouseId, g.variantId, -1)).value_delta)
    expect(costs[0]).toBe(-3_800)
    expect(costs.reduce((x, y) => x! + y!, 0)).toBe(-19_000)
    expect(await balance(tx, g.variantId)).toMatchObject({ on_hand: '0.000', stock_value: 0 })
  }))
  it('sells the last unit once when 20 tills race for it', async () => {
    const g = await run((tx) => stock(tx, t, 1, 5_000))
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => run((tx) => move(tx, t, g.warehouseId, g.variantId, -1))))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    for (const r of results) if (r.status === 'rejected') expect(String(r.reason)).toContain('INSUFFICIENT_STOCK')
  })
  it('reserves for an online order, blocks the till from that stock, and never deducts twice', async () => {
    const g = await run((tx) => stock(tx, t, 2, 8_000))
    const reservation = await run(async (tx) => tx.insertInto('stock_reservations').values({ tenant_id: t, warehouse_id: g.warehouseId, variant_id: g.variantId, order_id: (await order(tx)).id, quantity: '2' }).returning('id').executeTakeFirstOrThrow())
    await expect(run((tx) => move(tx, t, g.warehouseId, g.variantId, -1))).rejects.toThrow('INSUFFICIENT_STOCK')
    await expect(run(async (tx) => tx.insertInto('stock_reservations').values({ tenant_id: t, warehouse_id: g.warehouseId, variant_id: g.variantId, order_id: (await order(tx)).id, quantity: '1' }).execute())).rejects.toThrow('INSUFFICIENT_STOCK')
    const set = (status: string) => run((tx) => tx.updateTable('stock_reservations').set({ status }).where('id', '=', reservation.id).execute())
    await run(async (tx) => {
      await tx.updateTable('stock_reservations').set({ status: 'consumed' }).where('id', '=', reservation.id).execute()
      await move(tx, t, g.warehouseId, g.variantId, -2)
    })
    await expect(set('released')).rejects.toThrow('IMMUTABLE_RECORD')
    expect(await run((tx) => balance(tx, g.variantId))).toMatchObject({ on_hand: '0.000', reserved: '0.000', stock_value: 0 })
  })
  it('refuses direct edits to balances and to past movements', async () => {
    const g = await run((tx) => stock(tx, t, 5, 5_000))
    await expect(run((tx) => tx.updateTable('inventory').set({ on_hand: '500' }).where('variant_id', '=', g.variantId).execute())).rejects.toThrow(/permission denied/)
    await expect(run((tx) => tx.updateTable('inventory_movements').set({ quantity: '50' }).execute())).rejects.toThrow(/permission denied/)
    await expect(run((tx) => tx.deleteFrom('inventory_movements').execute())).rejects.toThrow(/permission denied/)
  })
  it('allows negative stock only with a matching approval', async () => {
    const g = await run((tx) => stock(tx, t, 1, 1_000))
    const sell = (override_approval_id: string | null) => run((tx) => tx.insertInto('inventory_movements').values({ tenant_id: t, warehouse_id: g.warehouseId, variant_id: g.variantId, kind: 'adjustment', quantity: '-3', source_type: 'test', source_id: randomUUID(), override_approval_id }).execute())
    const approval = await run((tx) => tx.insertInto('approval_requests').values({ tenant_id: t, requested_by: g.userId, operation: 'inventory.negative', details: '{}', reason: 'late receipt', expires_at: new Date(Date.now() + 60_000) }).returning('id').executeTakeFirstOrThrow())
    await expect(sell(approval.id)).rejects.toThrow('INSUFFICIENT_STOCK')
    await run((tx) => tx.updateTable('approval_requests').set({ status: 'approved' }).where('id', '=', approval.id).execute())
    await sell(approval.id)
  })
})

describe('accounting ledger', () => {
  const post = (tx: Tx, lines: [string, number, number][], entry_date = new Date('2026-12-01')) => (async () => {
    const number = (await sql<{ n: number }>`select next_document_number('journal') as n`.execute(tx)).rows[0]!.n
    const entry = await tx.insertInto('journal_entries').values({ tenant_id: t, number, entry_date, description: 'test', source_type: 'test' }).returning('id').executeTakeFirstOrThrow()
    for (const [key, debit, credit] of lines) {
      const account = await tx.selectFrom('accounts').select('id').where('system_key', '=', key).executeTakeFirstOrThrow()
      await tx.insertInto('journal_entry_lines').values({ tenant_id: t, entry_id: entry.id, account_id: account.id, debit, credit }).execute()
    }
    return entry.id
  })()
  it('accepts balanced entries and rejects anything else when the work is saved', async () => {
    await run((tx) => post(tx, [['cash', 25_000, 0], ['sales', 0, 25_000]]))
    await expect(run((tx) => post(tx, [['cash', 25_000, 0], ['sales', 0, 24_999]]))).rejects.toThrow('UNBALANCED_ENTRY')
    await expect(run((tx) => post(tx, []))).rejects.toThrow('UNBALANCED_ENTRY')
  })
  it('never lets a posted entry change, not even with extra balanced lines', async () => {
    const id = await run((tx) => post(tx, [['cash', 100, 0], ['sales', 0, 100]]))
    await expect(run((tx) => tx.deleteFrom('journal_entries').where('id', '=', id).execute())).rejects.toThrow(/permission denied/)
    const account = await run((tx) => tx.selectFrom('accounts').select('id').executeTakeFirstOrThrow())
    await expect(run((tx) => tx.insertInto('journal_entry_lines').values([{ tenant_id: t, entry_id: id, account_id: account.id, debit: 5 }, { tenant_id: t, entry_id: id, account_id: account.id, credit: 5 }]).execute())).rejects.toThrow('IMMUTABLE_RECORD')
  })
  it('refuses to post into a closed month', async () => {
    await run((tx) => tx.insertInto('accounting_periods').values({ tenant_id: t, starts_on: new Date('2026-10-01'), ends_on: new Date('2026-10-31'), closed_at: new Date() }).execute())
    await expect(run((tx) => post(tx, [['cash', 1, 0], ['sales', 0, 1]], new Date('2026-10-15')))).rejects.toThrow('PERIOD_CLOSED')
  })
})

describe('cash shifts', () => {
  it('computes the difference and locks a closed shift', async () => {
    const register = await run((tx) => tx.selectFrom('cash_registers').select('id').executeTakeFirstOrThrow())
    const user = await run((tx) => tx.selectFrom('users').select('id').executeTakeFirstOrThrow())
    const start = () => run((tx) => tx.insertInto('shifts').values({ tenant_id: t, register_id: register.id, user_id: user.id, opening_cash: 100_000 }).returning('id').executeTakeFirstOrThrow())
    const shift = await start()
    await expect(start()).rejects.toThrow(/one_open_shift/)
    const closed = await run((tx) => tx.updateTable('shifts').set({ status: 'closed', expected_cash: 175_000, counted_cash: 174_000, closed_by: user.id, closed_at: new Date() }).where('id', '=', shift.id).returning('cash_difference').executeTakeFirstOrThrow())
    expect(closed.cash_difference).toBe(-1_000)
    await expect(run((tx) => tx.updateTable('shifts').set({ counted_cash: 175_000 }).where('id', '=', shift.id).execute())).rejects.toThrow('IMMUTABLE_RECORD')
    await expect(run((tx) => tx.insertInto('cash_movements').values({ tenant_id: t, shift_id: shift.id, kind: 'deposit', amount: 1, created_by: user.id }).execute())).rejects.toThrow('SHIFT_CLOSED')
  })
})

describe('audit log', () => {
  const log = (n: number) => run((tx) => tx.insertInto('audit_logs').values({ tenant_id: t, seq: 0, hash: Buffer.alloc(0), actor_type: 'system', action: 'test.event', entity_type: 'test', entity_id: String(n), after: JSON.stringify({ n }) }).execute())
  const broken = async () => (await run((tx) => sql<{ s: number | null }>`select first_broken_audit_seq() as s`.execute(tx))).rows[0]!.s
  it('numbers entries without gaps under load and cannot be edited', async () => {
    await Promise.all(Array.from({ length: 25 }, (_, i) => log(i)))
    const rows = await run((tx) => tx.selectFrom('audit_logs').select('seq').orderBy('seq').execute())
    expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
    expect(await broken()).toBeNull()
    await expect(run((tx) => tx.updateTable('audit_logs').set({ action: 'x' }).execute())).rejects.toThrow(/permission denied/)
  })
  it('reveals tampering by someone with full database access', async () => {
    const admin = new pg.Client({ connectionString: inject('admin') })
    await admin.connect()
    await admin.query('alter table audit_logs disable trigger append_only')
    await admin.query(`update audit_logs set after = '{"n": 999}' where tenant_id = $1 and seq = 7`, [t])
    await admin.query('alter table audit_logs enable trigger append_only')
    await admin.end()
    expect(await broken()).toBe(7)
  })
})
