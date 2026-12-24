import { randomUUID } from 'node:crypto'
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common'
import { hashPassword, hashToken, newToken, verifyPassword } from '@platform/auth'
import { allocate, kitchenChanges, lineGross, partial, saleTotals, type KitchenLine } from '@platform/commerce'
import { sql, type Database, type Tx } from '@platform/database'
import type { Permission } from '@platform/permissions'
import { cashMovement, closeShift, createReturn, createSale, holdSale, id, openShift, pageQuery, setPin, z, type Page, type PosItem, type PosStart, type Sale, type SaleRow, type Shift } from '@platform/validation'
import { Accepts, Actor, Tenant, TENANT_DB, valid, type TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { RateLimiter } from '../common/rate-limit.ts'
import { imageUrl, listCategories } from './catalog.controller.ts'
import { expiredUnits, fullTitle, groupsFor, listGroups, today, type LineOptions } from './choices.ts'
import { goodsFor, priceLine } from './goods.ts'
import { kitchenLine, orderedIds, readTables, shopTools, tellKitchen } from './kitchen.ts'
import { announce, moveStock, nextNumber, post } from './ledger.ts'
import { handOver, once } from './stock.controller.ts'

type Approval = { username: string; pin: string } | undefined

export async function readShift(tx: Tx, shiftId: string, reveal: boolean): Promise<Shift> {
  const s = await tx.selectFrom('shifts as s').innerJoin('users as u', 'u.id', 's.user_id').selectAll('s').select('u.full_name').where('s.id', '=', shiftId).executeTakeFirstOrThrow()
  const m = await tx.selectFrom('cash_movements').select(['kind', sql<number>`sum(amount)::bigint`.as('total'), sql<number>`count(*)`.as('n')]).where('shift_id', '=', shiftId).groupBy('kind').execute()
  const sum = (kind: string) => m.find((x) => x.kind === kind)?.total ?? 0, expected = s.opening_cash + sum('sale') + sum('deposit') - sum('refund') - sum('withdrawal') - sum('expense')
  // While a blind count is on, nothing here lets the cashier work out what the drawer should hold.
  const show = reveal || s.status === 'closed'
  return { id: s.id, registerId: s.register_id, userName: s.full_name, openedAt: s.opened_at.toISOString(), openingCash: s.opening_cash, closedAt: s.closed_at?.toISOString() ?? null, countedCash: s.counted_cash, expectedCash: show ? (s.expected_cash ?? expected) : null, difference: s.cash_difference, sales: m.find((x) => x.kind === 'sale')?.n ?? 0,
    salesTotal: show ? sum('sale') : 0, refunds: show ? sum('refund') : 0, deposits: show ? sum('deposit') : 0, withdrawals: show ? sum('withdrawal') : 0, expenses: show ? sum('expense') : 0 }
}

@Controller('v1/pos')
export class PosController {
  constructor(@Inject(TENANT_DB) private readonly db: Database, @Inject(RateLimiter) private readonly limiter: RateLimiter) {}

  @Get('start') @Tenant('sales.create', 'Everything a till needs to begin: goods, registers, the open shift, held sales')
  start(@Actor() actor: TenantActor): Promise<PosStart> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const settings = await tx.selectFrom('tenant_settings').selectAll().executeTakeFirstOrThrow()
      const registers = await tx.selectFrom('cash_registers as r').innerJoin('branches as b', 'b.id', 'r.branch_id').select(['r.id', 'r.name', 'b.name as branch']).where('r.is_active', '=', true).orderBy('r.created_at').execute()
      const shift = await tx.selectFrom('shifts').select('id').where('status', '=', 'open').where('user_id', '=', actor.userId).executeTakeFirst()
      const held = await tx.selectFrom('suspended_sales').select(['id', 'label', 'cart', 'created_at']).where('table_id', 'is', null).where('resumed_at', 'is', null).where('cancelled_at', 'is', null).orderBy('created_at', 'desc').limit(50).execute()
      const tools = settings.tools as string[], popular = await tx.selectFrom('sale_items as i').innerJoin('sales as s', 's.id', 'i.sale_id').select('i.variant_id').where('s.sold_at', '>', sql<Date>`now() - interval '30 days'`).groupBy('i.variant_id').orderBy(sql`sum(i.quantity)`, 'desc').orderBy('i.variant_id').limit(4).execute()
      const { last } = await tx.selectFrom('notifications').select((e) => e.fn.coalesce(e.fn.max('seq'), sql<number>`0::bigint`).as('last')).executeTakeFirstOrThrow()
      return { items: await this.items(tx), categories: await listCategories(tx), registers, shift: shift ? await readShift(tx, shift.id, !settings.blind_cash_count || actor.permissions.has('shifts.view_all')) : null,
        held: held.map((h) => ({ id: h.id, label: h.label, at: h.created_at.toISOString(), cart: h.cart as PosStart['held'][number]['cart'] })), tables: tools.includes('tables') ? await readTables(tx) : [], addonGroups: await listGroups(tx), popular: popular.map((x) => x.variant_id), rounding: settings.cash_rounding, blindCount: settings.blind_cash_count && !actor.permissions.has('shifts.view_all'), maxDiscountBp: this.unlimited(actor) ? 10_000 : actor.permissions.has('sales.discount') ? settings.max_employee_discount_bp : 0,
        receipt: { name: settings.name_ar, phone: settings.phone, address: settings.address, footer: settings.return_policy.slice(0, 300) }, lastNotification: last }
    })
  }
  private async items(tx: Tx): Promise<PosItem[]> {
    const rows = await tx.selectFrom('product_variants as v').innerJoin('products as p', 'p.id', 'v.product_id').leftJoin('inventory as i', (j) => j.onRef('i.variant_id', '=', 'v.id').on('i.warehouse_id', '=', sql<string>`(select id from warehouses where is_default)`)).leftJoin(expiredUnits.as('x'), 'x.variant_id', 'v.id')
      .select(['v.id', 'v.product_id', 'v.options', 'p.tracks_serials', 'x.expired', 'p.name_ar', 'p.name_en', 'v.title', 'v.sku', 'p.category_id', 'p.unit', 'p.tracks_stock', 'v.selling_price', 'v.discount_price', 'v.tenant_id', 'i.on_hand', 'i.reserved', sql<string | null>`(select code from product_barcodes b where b.variant_id = v.id order by b.created_at limit 1)`.as('barcode'), sql<string | null>`(select id from product_images m where m.product_id = p.id and m.deleted_at is null order by sort, created_at limit 1)`.as('image')])
      .where('p.status', '=', 'active').where('p.deleted_at', 'is', null).where('p.visible_in_pos', '=', true).where('v.is_active', '=', true).where('v.deleted_at', 'is', null).orderBy('p.name_ar').orderBy('v.created_at').limit(10_000).execute()
    const groups = await groupsFor(tx, [...new Set(rows.map((r) => r.product_id))])
    return rows.map((r) => ({ variantId: r.id, productId: r.product_id, options: r.options as Record<string, string>, tracksSerials: r.tracks_serials, addonGroupIds: (groups.get(r.product_id) ?? []).map((g) => g.id), name: r.name_ar, nameEn: r.name_en, title: r.title, sku: r.sku, barcode: r.barcode, categoryId: r.category_id, unit: r.unit, price: r.discount_price ?? r.selling_price, fullPrice: r.selling_price, available: r.tracks_stock ? Number(r.on_hand ?? 0) - Number(r.reserved ?? 0) - Number(r.expired ?? 0) : null, image: r.image && imageUrl(r.tenant_id, r.image, true) }))
  }
  private unlimited(actor: TenantActor) { return actor.isOwner || actor.permissions.has('approvals.decide') }

  /** A manager types their own name and PIN at the till. The approval, or the refusal, is kept. */
  private async approve(actor: TenantActor, given: Approval, operation: string, amount: number, details: object): Promise<string> {
    if (!given) throw new AppError('APPROVAL_NEEDED')
    await this.limiter.hit(`pin:${actor.tenantId}:${given.username}`, 6, 900)
    const manager = await this.db.withTenant(actor.tenantId, (tx) => tx.selectFrom('users as u').select(['u.id', 'u.approval_pin_hash', 'u.is_owner', sql<boolean>`exists (select 1 from user_roles r join role_permissions p on p.role_id = r.role_id where r.user_id = u.id and r.branch_id is null and p.permission_key = 'approvals.decide')`.as('may')]).where('u.username', '=', given.username).where('u.status', '=', 'active').executeTakeFirst())
    const ok = await verifyPassword(manager?.approval_pin_hash ?? undefined, given.pin)
    if (!manager || !ok || manager.id === actor.userId || !(manager.is_owner || manager.may)) {
      await this.db.withTenant(actor.tenantId, (tx) => auditTenant(tx, actor, { action: 'approval.refused', entity: 'approval', after: { operation, amount } }))
      throw new AppError('APPROVAL_WRONG')
    }
    await this.limiter.clear(`pin:${actor.tenantId}:${given.username}`)
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const row = await tx.insertInto('approval_requests').values({ tenant_id: actor.tenantId, requested_by: actor.userId, operation, details: JSON.stringify(details), amount, reason: operation, status: 'approved', decided_by: manager.id, decided_at: new Date(), expires_at: new Date(Date.now() + 5 * 60_000) }).returning('id').executeTakeFirstOrThrow()
      await auditTenant(tx, actor, { action: 'approval.given', entity: 'approval', entityId: row.id, after: { operation, amount, managerId: manager.id } })
      return row.id
    })
  }
  private async need(actor: TenantActor, permission: Permission, given: Approval, amount: number, details: object): Promise<string | null> { return actor.permissions.has(permission) ? null : this.approve(actor, given, permission, amount, details) }

  @Post('pin') @HttpCode(204) @Tenant('approvals.decide', 'Set your own approval PIN') @Accepts(setPin)
  async pin(@Body(valid(setPin)) b: z.infer<typeof setPin>, @Actor() actor: TenantActor): Promise<void> {
    await this.limiter.hit(`change-password:${actor.userId}`, 10, 900)
    const user = await this.db.withTenant(actor.tenantId, (tx) => tx.selectFrom('users').select('password_hash').where('id', '=', actor.userId).executeTakeFirstOrThrow())
    if (!(await verifyPassword(user.password_hash, b.currentPassword))) throw new AppError('INVALID_INPUT', { currentPassword: 'wrong_password' })
    const approval_pin_hash = await hashPassword(b.pin)
    await this.db.withTenant(actor.tenantId, async (tx) => { await tx.updateTable('users').set({ approval_pin_hash }).where('id', '=', actor.userId).execute(); await auditTenant(tx, actor, { action: 'approval.pin_set', entity: 'user', entityId: actor.userId }) })
  }

  @Post('shifts') @Tenant('shifts.open', 'Open a shift on a register') @Accepts(openShift)
  open(@Body(valid(openShift)) b: z.infer<typeof openShift>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (await tx.selectFrom('shifts').select('id').where('status', '=', 'open').where('user_id', '=', actor.userId).executeTakeFirst()) throw new AppError('SHIFT_OPEN')
      const s = await tx.insertInto('shifts').values({ tenant_id: actor.tenantId, register_id: b.registerId, user_id: actor.userId, opening_cash: b.openingCash, opening_notes: b.notes }).returning('id').executeTakeFirstOrThrow()
      await auditTenant(tx, actor, { action: 'shift.opened', entity: 'shift', entityId: s.id, after: { openingCash: b.openingCash } }); return s
    })
  }
  @Post('shifts/:id/close') @HttpCode(200) @Tenant('shifts.close', 'Count the drawer and close') @Accepts(closeShift)
  close(@Param('id', valid(id)) shiftId: string, @Body(valid(closeShift)) b: z.infer<typeof closeShift>, @Actor() actor: TenantActor): Promise<Shift> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await tx.selectFrom('shifts').select(['id', 'user_id', 'status']).where('id', '=', shiftId).forUpdate().executeTakeFirst()
      if (!s || (s.user_id !== actor.userId && !actor.permissions.has('shifts.view_all'))) throw new AppError('NOT_FOUND')
      if (s.status === 'closed') throw new AppError('SHIFT_CLOSED')
      const expected = (await readShift(tx, shiftId, true)).expectedCash!, difference = b.countedCash - expected
      await tx.updateTable('shifts').set({ status: 'closed', expected_cash: expected, counted_cash: b.countedCash, closing_notes: b.notes, closed_at: new Date(), closed_by: actor.userId }).where('id', '=', shiftId).execute()
      await post(tx, { tenantId: actor.tenantId, userId: actor.userId, source: 'shift', sourceId: shiftId, text: 'فرق صندوق الوردية' }, [['cash', difference], ['cash_difference', -difference]])
      await auditTenant(tx, actor, { action: 'shift.closed', entity: 'shift', entityId: shiftId, after: { expected, counted: b.countedCash, difference } })
      if (Math.abs(difference) >= 5_000) {
        await tx.insertInto('security_alerts').values({ tenant_id: actor.tenantId, kind: difference < 0 ? 'cash_shortage' : 'cash_surplus', severity: 'warning', subject_user_id: s.user_id, details: JSON.stringify({ shiftId, difference }) }).execute()
        await announce(tx, actor.tenantId, 'cash_difference', { shiftId, difference })
      }
      return readShift(tx, shiftId, true)
    })
  }
  @Get('shifts') @Tenant('shifts.view_all', 'Shifts, newest first')
  shifts(@Query(valid(pageQuery)) q: z.infer<typeof pageQuery>, @Actor() actor: TenantActor): Promise<Shift[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => { const out: Shift[] = []; for (const s of await tx.selectFrom('shifts').select('id').orderBy('opened_at', 'desc').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute()) out.push(await readShift(tx, s.id, true)); return out })
  }
  private async myShift(tx: Tx, actor: TenantActor, registerId: string) {
    const s = await tx.selectFrom('shifts as s').innerJoin('cash_registers as r', 'r.id', 's.register_id').select(['s.id', 'r.branch_id', 'r.warehouse_id']).where('s.register_id', '=', registerId).where('s.status', '=', 'open').where('s.user_id', '=', actor.userId).executeTakeFirst()
    if (!s) throw new AppError('SHIFT_CLOSED')
    return s
  }
  @Post('cash') @HttpCode(204) @Tenant('sales.create', 'Move cash between the drawer and the safe') @Accepts(cashMovement)
  async cash(@Body(valid(cashMovement)) b: z.infer<typeof cashMovement>, @Actor() actor: TenantActor): Promise<void> {
    const approvalId = b.kind === 'withdrawal' ? await this.need(actor, 'cash.withdraw', b.approval, b.amount, { note: b.note }) : null
    await this.db.withTenant(actor.tenantId, async (tx) => {
      const shift = await tx.selectFrom('shifts').select('id').where('status', '=', 'open').where('user_id', '=', actor.userId).executeTakeFirst()
      if (!shift) throw new AppError('SHIFT_CLOSED')
      const m = await tx.insertInto('cash_movements').values({ tenant_id: actor.tenantId, shift_id: shift.id, kind: b.kind, amount: b.amount, note: b.note, approval_id: approvalId, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow()
      const into = b.kind === 'deposit' ? b.amount : -b.amount
      await post(tx, { tenantId: actor.tenantId, userId: actor.userId, source: 'cash_movement', sourceId: m.id, text: b.note }, [['cash', into], ['safe', -into]])
      await auditTenant(tx, actor, { action: `cash.${b.kind}`, entity: 'shift', entityId: shift.id, after: { amount: b.amount }, reason: b.note })
    })
  }

  @Post('sales') @HttpCode(200) @Tenant('sales.create', 'Complete a cash sale. The server sets every price and total itself.') @Accepts(createSale)
  async sell(@Body(valid(createSale)) b: z.infer<typeof createSale>, @Actor() actor: TenantActor): Promise<Sale> {
    const discounts = b.invoiceDiscount + b.lines.reduce((s, l) => s + l.discount, 0)
    // Work out whether a manager is needed first: the PIN check is slow on purpose and must not hold a transaction open.
    let approvalId: string | null = null
    if (discounts > 0 || !this.unlimited(actor)) {
      const reason = await this.db.withTenant(actor.tenantId, (tx) => this.exceeds(tx, actor, b, discounts))
      if (reason && !(await this.done(actor, b.idempotencyKey))) approvalId = await this.approve(actor, b.approval, reason, discounts, { lines: b.lines.length })
    }
    const { approval: _pin, ...request } = b // never kept
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const { id: saleId } = await once(tx, actor.tenantId, 'sale', b.idempotencyKey, request, async () => {
        const tenant_id = actor.tenantId, shift = await this.myShift(tx, actor, b.registerId), settings = await tx.selectFrom('tenant_settings').select(['currency', 'cash_rounding']).executeTakeFirstOrThrow()
        const goods = await goodsFor(tx, b.lines.map((l) => l.variantId))
        const lines = b.lines.map((l) => { const { good: g, unitPrice, addons } = priceLine(goods, l), gross = lineGross(unitPrice, l.quantity); if (g.serials && (!l.serial || l.quantity !== 1)) throw new AppError('SERIALS_NEEDED'); if (l.discount > gross) throw new AppError('INVALID_INPUT', { discount: 'discount_too_high' }); return { ...l, g, unitPrice, addons, total: gross - l.discount } })
        const t = saleTotals(lines.map((l) => ({ unitPrice: l.unitPrice, quantity: l.quantity, discount: l.discount })), b.invoiceDiscount, settings.cash_rounding)
        if (t.lineDiscount + t.invoiceDiscount > t.subtotal) throw new AppError('INVALID_INPUT', { discount: 'discount_too_high' })
        if (t.total !== b.expectedTotal) throw new AppError('PRICE_CHANGED')
        if (b.cashReceived < t.total) throw new AppError('NOT_ENOUGH_CASH')
        let customer_id: string | null = null
        if (b.customerPhone) customer_id = await customer(tx, tenant_id, b.customerPhone, b.customerName || b.customerPhone)
        const bill = b.heldId ? await tx.selectFrom('suspended_sales').select(['id', 'table_id', 'version', 'sent', 'resumed_at', 'cancelled_at']).where('id', '=', b.heldId).forUpdate().executeTakeFirst() : undefined, tableId = bill?.table_id ?? b.tableId
        // Two tills cannot both take the money for one table, nor can one charge for a bill the other has since added to.
        if (bill?.table_id && (bill.resumed_at || bill.cancelled_at || bill.version !== b.billVersion)) throw new AppError('STALE')
        if (tableId && !bill?.table_id && await tx.selectFrom('suspended_sales').select('id').where('table_id', '=', tableId).where('resumed_at', 'is', null).where('cancelled_at', 'is', null).executeTakeFirst()) throw new AppError('STALE')
        const id = randomUUID(), number = await nextNumber(tx, 'sale'), service = tableId ? 'dine_in' : b.service, ids = orderedIds(lines.length)
        await tx.insertInto('sales').values({ id, tenant_id, number, branch_id: shift.branch_id, register_id: b.registerId, shift_id: shift.id, cashier_id: actor.userId, customer_id, service, table_id: tableId, currency: settings.currency, subtotal: t.subtotal, line_discount: t.lineDiscount, invoice_discount: t.invoiceDiscount, rounding: t.rounding, total: t.total, cash_received: b.cashReceived, change_given: b.cashReceived - t.total, approval_id: approvalId, receipt_token_hash: hashToken(newToken()), idempotency_key: b.idempotencyKey }).execute()
        // Always lock stock in the same order, so two tills selling the same goods wait instead of deadlocking.
        const costs = new Map<number, number>(); let cost = 0
        for (const [i, l] of [...lines.entries()].sort((x, y) => x[1].variantId.localeCompare(y[1].variantId))) { const c = l.g.tracks ? await moveStock(tx, tenant_id, { warehouseId: shift.warehouse_id, variantId: l.variantId, quantity: -l.quantity, kind: 'sale', source: 'sale', sourceId: id, userId: actor.userId }) : 0; costs.set(i, c); cost += c }
        const until = async (months: number) => (await sql<{ d: string }>`select (${today} + make_interval(months => ${months}))::date::text as d`.execute(tx)).rows[0]!.d
        const extras: LineOptions[] = [], serialIds: (string | null)[] = []
        for (const l of lines) {
          serialIds.push(l.g.serials ? await handOver(tx, l.serial!, l.variantId, { sale_id: id }, l.g.warranty) : null)
          extras.push({ ...(l.addons.length && { addons: l.addons.map((a) => ({ name: a.nameAr, price: a.price })) }), ...(l.note && { note: l.note }), ...(l.g.warranty && { warrantyEndsOn: await until(l.g.warranty) }) })
        }
        await tx.insertInto('sale_items').values(lines.map((l, i) => ({ id: ids[i]!, tenant_id, sale_id: id, variant_id: l.variantId, serial_id: serialIds[i], options: JSON.stringify(extras[i]), product_name: l.g.name, variant_title: l.g.title, sku: l.g.sku, quantity: String(l.quantity), unit_price: l.unitPrice, discount: l.discount, line_total: l.total, cost: costs.get(i)! }))).execute()
        if (t.total > 0) await tx.insertInto('cash_movements').values({ tenant_id, shift_id: shift.id, kind: 'sale', amount: t.total, source_type: 'sale', source_id: id, created_by: actor.userId }).execute()
        await post(tx, { tenantId: tenant_id, userId: actor.userId, source: 'sale', sourceId: id, text: `فاتورة بيع ${number}`, branchId: shift.branch_id }, [['cash', t.total], ['sales_discounts', t.lineDiscount + t.invoiceDiscount - t.rounding], ['sales', -t.subtotal], ['cogs', cost], ['inventory', -cost]])
        if (approvalId) await tx.updateTable('approval_requests').set({ status: 'used', result: JSON.stringify({ saleId: id }) }).where('id', '=', approvalId).execute()
        if (service !== 'retail' && (await shopTools(tx)).includes('kitchen')) {
          const change = kitchenChanges((bill?.sent ?? []) as KitchenLine[], lines.map((l) => kitchenLine({ ...l, addons: [] }, [l.g.name, l.g.title].filter(Boolean).join('، '), l.addons.map((a) => a.nameAr))))
          await tellKitchen(tx, { tenantId: tenant_id, userId: actor.userId, branchId: shift.branch_id, service, tableId, billId: bill?.table_id ? bill.id : null, saleId: id }, change.added, change.cancelled)
        }
        if (b.heldId) await tx.updateTable('suspended_sales').set({ resumed_at: new Date() }).where('id', '=', b.heldId).execute()
        if (discounts > 0) await auditTenant(tx, actor, { action: 'sale.discounted', entity: 'sale', entityId: id, after: { number, discount: discounts, total: t.total } })
        return { id }
      })
      return readSale(tx, saleId)
    })
  }
  private async done(actor: TenantActor, key: string) { return this.db.withTenant(actor.tenantId, (tx) => tx.selectFrom('sales').select('id').where('idempotency_key', '=', key).executeTakeFirst()) }
  /** Why this sale needs a manager: too large a discount, or selling below what the goods cost. */
  private async exceeds(tx: Tx, actor: TenantActor, b: z.infer<typeof createSale>, discounts: number): Promise<string | null> {
    if (this.unlimited(actor)) return null
    const s = await tx.selectFrom('tenant_settings').select(['max_employee_discount_bp', 'allow_below_cost']).executeTakeFirstOrThrow(), goods = await goodsFor(tx, b.lines.map((l) => l.variantId))
    const gross = b.lines.reduce((sum, l) => sum + (goods.has(l.variantId) ? lineGross(priceLine(goods, l).unitPrice, l.quantity) : 0), 0)
    if (discounts > 0 && (!actor.permissions.has('sales.discount') || discounts * 10_000 > gross * s.max_employee_discount_bp)) return 'sales.discount'
    if (s.allow_below_cost) return null
    const cost = await tx.selectFrom('inventory').select(['variant_id', 'on_hand', 'stock_value']).where('variant_id', 'in', b.lines.map((l) => l.variantId)).execute()
    const total = b.lines.reduce((sum, l) => { const c = cost.find((x) => x.variant_id === l.variantId); return sum + (c && Number(c.on_hand) > 0 ? (c.stock_value / Number(c.on_hand)) * l.quantity : 0) }, 0)
    return gross - discounts < Math.floor(total) ? 'sales.below_cost' : null
  }

  @Get('sales') @Tenant('sales.create', 'Recent sales; a number finds one sale')
  sales(@Query(valid(pageQuery)) q: z.infer<typeof pageQuery>, @Actor() actor: TenantActor): Promise<Page<SaleRow>> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const number = /^\d{1,12}$/.test(q.search) ? Number(q.search) : null
      const base = tx.selectFrom('sales as s').innerJoin('users as u', 'u.id', 's.cashier_id').where((e) => e.and([q.search ? e('s.number', '=', number ?? -1) : e.val(true), actor.permissions.has('shifts.view_all') || q.search ? e.val(true) : e('s.cashier_id', '=', actor.userId)]))
      const { total } = await base.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const rows = await base.select(['s.id', 's.number', 's.sold_at', 's.total', 'u.full_name', sql<number>`(select coalesce(sum(refund_total), 0)::bigint from returns r where r.sale_id = s.id)`.as('refunded')]).orderBy('s.number', 'desc').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute()
      return { total, page: q.page, pageSize: q.pageSize, items: rows.map((r) => ({ id: r.id, number: r.number, at: r.sold_at.toISOString(), cashier: r.full_name, total: r.total, refunded: r.refunded })) }
    })
  }
  @Get('sales/:id') @Tenant('sales.create', 'One sale with what can still be returned')
  sale(@Param('id', valid(id)) saleId: string, @Actor() actor: TenantActor): Promise<Sale> { return this.db.withTenant(actor.tenantId, (tx) => readSale(tx, saleId)) }
  @Post('sales/:id/printed') @HttpCode(204) @Tenant('receipts.print', 'Record that a receipt was printed. A second copy needs permission to reprint.')
  async printed(@Param('id', valid(id)) saleId: string, @Actor() actor: TenantActor): Promise<void> {
    await this.db.withTenant(actor.tenantId, async (tx) => {
      const before = await tx.selectFrom('receipt_print_events').select('id').where('sale_id', '=', saleId).executeTakeFirst()
      if (before && !actor.permissions.has('receipts.reprint')) throw new AppError('FORBIDDEN')
      await tx.insertInto('receipt_print_events').values({ tenant_id: actor.tenantId, sale_id: saleId, is_reprint: Boolean(before), printed_by: actor.userId }).execute()
      if (before) await auditTenant(tx, actor, { action: 'receipt.reprinted', entity: 'sale', entityId: saleId })
    })
  }

  @Post('returns') @HttpCode(200) @Tenant('sales.create', 'Return some or all of a sale. Needs the return permission or a manager.') @Accepts(createReturn)
  async giveBack(@Body(valid(createReturn)) b: z.infer<typeof createReturn>, @Actor() actor: TenantActor): Promise<{ number: number; refund: number }> {
    const seen = await this.db.withTenant(actor.tenantId, (tx) => tx.selectFrom('returns').select('id').where('idempotency_key', '=', b.idempotencyKey).executeTakeFirst())
    const approvalId = seen ? null : await this.need(actor, 'sales.return', b.approval, 0, { saleId: b.saleId })
    const { approval: _pin, ...request } = b
    return this.db.withTenant(actor.tenantId, (tx) => once(tx, actor.tenantId, 'return', b.idempotencyKey, request, async () => {
      const tenant_id = actor.tenantId, shift = await this.myShift(tx, actor, b.registerId)
      await sql`select pg_advisory_xact_lock(hashtextextended(${`return:${b.saleId}`}, 0))`.execute(tx) // two tills cannot return the same item at once
      const sale = await tx.selectFrom('sales').select(['id', 'number', 'total']).where('id', '=', b.saleId).executeTakeFirst()
      if (!sale) throw new AppError('NOT_FOUND')
      const items = await saleItems(tx, sale.id, sale.total), returnId = randomUUID(), number = await nextNumber(tx, 'return'); let refund = 0, restocked = 0, lost = 0; const rows = []
      for (const r of b.items) {
        const item = items.find((i) => i.id === r.saleItemId)
        if (!item || b.items.filter((x) => x.saleItemId === r.saleItemId).length > 1 || item.returned + r.quantity > item.quantity + 1e-9) throw new AppError('INVALID_INPUT', { items: 'too_many_returned' })
        const money = partial(item.paid, item.quantity, item.returned, r.quantity), cost = partial(item.cost, item.quantity, item.returned, r.quantity)
        refund += money; if (r.restock) restocked += cost; else lost += cost
        rows.push({ tenant_id, return_id: returnId, sale_item_id: item.id, quantity: String(r.quantity), refund: money, cost, restock: r.restock, variantId: item.variantId, tracks: item.tracks, serialId: item.serialId })
      }
      await tx.insertInto('returns').values({ id: returnId, tenant_id, number, sale_id: sale.id, shift_id: shift.id, reason: b.reason, refund_total: refund, processed_by: actor.userId, approval_id: approvalId, idempotency_key: b.idempotencyKey }).execute()
      await tx.insertInto('return_items').values(rows.map(({ variantId: _v, tracks: _t, serialId: _s, ...r }) => r)).execute()
      for (const r of rows.filter((x) => x.restock && x.tracks).sort((x, y) => x.variantId.localeCompare(y.variantId))) await moveStock(tx, tenant_id, { warehouseId: shift.warehouse_id, variantId: r.variantId, quantity: Number(r.quantity), kind: 'sale_return', source: 'return', sourceId: returnId, value: r.cost, userId: actor.userId, reason: b.reason, undo: sale.id })
      for (const r of rows) if (r.serialId) await tx.updateTable('serial_numbers').set(r.restock ? { status: 'in_stock', sale_id: null, sold_at: null, warranty_ends_on: null } : { status: 'damaged' }).where('id', '=', r.serialId).execute()
      if (refund > 0) await tx.insertInto('cash_movements').values({ tenant_id, shift_id: shift.id, kind: 'refund', amount: refund, source_type: 'return', source_id: returnId, approval_id: approvalId, created_by: actor.userId }).execute()
      await post(tx, { tenantId: tenant_id, userId: actor.userId, source: 'return', sourceId: returnId, text: `إرجاع من فاتورة ${sale.number}`, branchId: shift.branch_id }, [['sales_returns', refund], ['cash', -refund], ['inventory', restocked], ['stock_loss', lost], ['cogs', -restocked - lost]])
      await auditTenant(tx, actor, { action: 'sale.returned', entity: 'sale', entityId: sale.id, after: { number: sale.number, refund }, reason: b.reason })
      return { number, refund }
    }))
  }

  @Post('held') @Tenant('sales.create', 'Put a sale aside') @Accepts(holdSale)
  hold(@Body(valid(holdSale)) b: z.infer<typeof holdSale>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, (tx) => tx.insertInto('suspended_sales').values({ tenant_id: actor.tenantId, register_id: b.registerId, user_id: actor.userId, label: b.label, cart: JSON.stringify(b.cart) }).returning('id').executeTakeFirstOrThrow())
  }
  @Delete('held/:id') @HttpCode(204) @Tenant('sales.create', 'Drop a held sale')
  async drop(@Param('id', valid(id)) heldId: string, @Actor() actor: TenantActor): Promise<void> { await this.db.withTenant(actor.tenantId, (tx) => tx.updateTable('suspended_sales').set({ cancelled_at: new Date() }).where('id', '=', heldId).where('table_id', 'is', null).where('resumed_at', 'is', null).execute()) }
}

export async function customer(tx: Tx, tenant_id: string, phone: string, full_name: string): Promise<string> {
  const row = await tx.insertInto('customers').values({ tenant_id, phone, full_name }).onConflict((c) => c.columns(['tenant_id', 'phone']).where('deleted_at', 'is', null).doUpdateSet({ updated_at: new Date() })).returning('id').executeTakeFirstOrThrow()
  return row.id
}
async function saleItems(tx: Tx, saleId: string, total: number) {
  const rows = await tx.selectFrom('sale_items as i').innerJoin('product_variants as v', 'v.id', 'i.variant_id').innerJoin('products as p', 'p.id', 'v.product_id').leftJoin('serial_numbers as n', 'n.id', 'i.serial_id').selectAll('i').select(['p.tracks_stock', 'n.serial', sql<string>`(select coalesce(sum(quantity), 0) from return_items r where r.sale_item_id = i.id)`.as('returned')]).where('i.sale_id', '=', saleId).orderBy('i.id').execute()
  // Invoice discount and cash rounding are shared over the lines, so refunds add up to exactly what was paid.
  const paid = allocate(total, rows.map((r) => r.line_total))
  return rows.map((r, i) => ({ id: r.id, variantId: r.variant_id, name: r.product_name, title: fullTitle(r.variant_title, r.options), note: (r.options as LineOptions).note ?? '', warrantyEndsOn: (r.options as LineOptions).warrantyEndsOn ?? null, serial: r.serial, serialId: r.serial_id, quantity: Number(r.quantity), returned: Number(r.returned), unitPrice: r.unit_price, discount: r.discount, total: r.line_total, paid: paid[i]!, cost: r.cost, tracks: r.tracks_stock }))
}
export async function readSale(tx: Tx, saleId: string): Promise<Sale> {
  const s = await tx.selectFrom('sales as s').innerJoin('users as u', 'u.id', 's.cashier_id').leftJoin('customers as c', 'c.id', 's.customer_id').leftJoin('restaurant_tables as t', 't.id', 's.table_id').selectAll('s').select(['t.name as table_name', 'u.full_name as cashier', 'c.full_name as customer', sql<number>`(select coalesce(sum(refund_total), 0)::bigint from returns r where r.sale_id = s.id)`.as('refunded')]).where('s.id', '=', saleId).executeTakeFirst()
  if (!s) throw new AppError('NOT_FOUND')
  return { id: s.id, number: s.number, at: s.sold_at.toISOString(), cashier: s.cashier, customer: s.customer, subtotal: s.subtotal, discount: s.line_discount + s.invoice_discount, rounding: s.rounding, total: s.total, cashReceived: s.cash_received, change: s.change_given, refunded: s.refunded, service: s.service as Sale['service'], table: s.table_name,
    items: (await saleItems(tx, s.id, s.total)).map((i) => ({ id: i.id, name: i.name, title: i.title, note: i.note, serial: i.serial, warrantyEndsOn: i.warrantyEndsOn, quantity: i.quantity, returned: i.returned, unitPrice: i.unitPrice, discount: i.discount, total: i.total, refundable: partial(i.paid, i.quantity, i.returned, i.quantity - i.returned) })) }
}
