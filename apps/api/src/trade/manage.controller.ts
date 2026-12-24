import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common'
import { sql, type Database } from '@platform/database'
import { ALL_THEMES } from '@platform/themes'
import { TRADE, type Tool } from '@platform/commerce'
import { createExpense, id, listOrders, onboarding, orderStep, reportRange, saveStore, saveWorkspace, saveZone, z, type Expense, type Notification, type OrderDetail, type OrderRow, type Page, type Report, type StoreSettings, type Zone } from '@platform/validation'
import { Accepts, Actor, CONFIG, Tenant, TENANT_DB, valid, type TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { posUrl, storeUrl, type Config } from '../config.ts'
import { nextNumber, post } from './ledger.ts'
import { collectOrder, readOrder, stepOrder } from './orders.ts'

const OPEN = ['new', 'pending_confirmation', 'confirmed', 'preparing', 'out_for_delivery', 'failed_delivery']
const since = z.object({ after: z.coerce.number().int().min(0).optional() })

@Controller('v1')
export class ManageController {
  constructor(@Inject(TENANT_DB) private readonly db: Database, @Inject(CONFIG) private readonly config: Config) {}

  // ------------------------------------------------------------------ orders
  @Get('orders') @Tenant('orders.view', 'Online orders')
  orders(@Query(valid(listOrders)) q: z.infer<typeof listOrders>, @Actor() actor: TenantActor): Promise<Page<OrderRow>> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      let f = tx.selectFrom('orders')
      if (q.status === 'open') f = f.where('status', 'in', OPEN); else if (q.status !== 'all') f = f.where('status', '=', q.status)
      if (q.search) { const like = `%${q.search.replace(/[\\%_]/g, '\\$&')}%`; f = f.where((e) => e.or([e('customer_name', 'ilike', like), e('phone', 'like', `%${q.search.replace(/\D/g, '').replace(/^0/, '') || '-'}%`), ...(/^\d{1,12}$/.test(q.search) ? [e('number', '=', Number(q.search))] : [])])) }
      const { total } = await f.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const rows = await f.select(['id', 'number', 'status', 'payment_status', 'customer_name', 'phone', 'governorate', 'city', 'total', 'placed_at']).orderBy('number', 'desc').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute()
      return { total, page: q.page, pageSize: q.pageSize, items: rows.map((o) => ({ id: o.id, number: o.number, status: o.status, paymentStatus: o.payment_status, customerName: o.customer_name, phone: o.phone, governorate: o.governorate, city: o.city, total: o.total, at: o.placed_at.toISOString() })) }
    })
  }
  @Get('orders/:id') @Tenant('orders.view', 'One order')
  order(@Param('id', valid(id)) orderId: string, @Actor() actor: TenantActor): Promise<OrderDetail> { return this.db.withTenant(actor.tenantId, (tx) => readOrder(tx, orderId)) }
  @Post('orders/:id/step') @HttpCode(200) @Tenant('orders.manage', 'Move an order to its next step. Stock and accounts follow.') @Accepts(orderStep)
  step(@Param('id', valid(id)) orderId: string, @Body(valid(orderStep)) b: z.infer<typeof orderStep>, @Actor() actor: TenantActor): Promise<OrderDetail> { return this.db.withTenant(actor.tenantId, async (tx) => { await stepOrder(tx, actor, orderId, b.to, b.note, b.serials); return readOrder(tx, orderId) }) }
  @Post('orders/:id/collect') @HttpCode(200) @Tenant('orders.manage', 'Record that the delivery handed over the money')
  collect(@Param('id', valid(id)) orderId: string, @Actor() actor: TenantActor): Promise<OrderDetail> { return this.db.withTenant(actor.tenantId, async (tx) => { await collectOrder(tx, actor, orderId); return readOrder(tx, orderId) }) }

  /**
   * Live updates. The call waits up to 20 seconds and answers as soon as something happens. Each answer carries on from
   * the last number seen, so nothing is missed after a lost connection. Kinds a person may not see are left out.
   */
  @Get('live') @Tenant('signed_in', 'Wait for new orders and alerts')
  async live(@Query(valid(since)) q: z.infer<typeof since>, @Actor() actor: TenantActor): Promise<Notification[]> {
    const kinds = [...(actor.permissions.has('orders.view') ? ['order.new', 'order.changed'] : []), ...(actor.permissions.has('shifts.view_all') ? ['cash_difference'] : [])]
    if (!kinds.length) return []
    for (let i = 0; i < 14; i++) {
      const rows = await this.db.withTenant(actor.tenantId, (tx) => tx.selectFrom('notifications').select(['seq', 'kind', 'payload', 'created_at']).where('seq', '>', q.after ?? 0).where('kind', 'in', kinds).orderBy('seq', q.after === undefined ? 'desc' : 'asc').limit(q.after === undefined ? 1 : 50).execute())
      if (rows.length || q.after === undefined) return rows.map((r) => ({ seq: r.seq, kind: r.kind, payload: r.payload as Record<string, unknown>, at: r.created_at.toISOString() }))
      await new Promise((done) => setTimeout(done, 1_000))
    }
    return []
  }

  // ------------------------------------------------------------------ store
  @Get('store-settings') @Tenant('signed_in', 'Template, texts and publication')
  store(@Actor() actor: TenantActor): Promise<StoreSettings> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.selectFrom('stores as s').innerJoin('tenant_settings as t', 't.tenant_id', 's.tenant_id').innerJoin('tenants as n', 'n.id', 's.tenant_id').select(['s.theme_key', 's.is_published', 't.hero_title', 't.hero_text', 't.store_message', 't.return_policy', 'n.slug', 'n.category']).executeTakeFirstOrThrow()
      return { themeKey: r.theme_key, isPublished: r.is_published, heroTitle: r.hero_title, heroText: r.hero_text, storeMessage: r.store_message, returnPolicy: r.return_policy, url: storeUrl(this.config, r.slug), posUrl: posUrl(this.config, r.slug), category: r.category }
    })
  }
  @Put('store-settings') @HttpCode(204) @Tenant('store.design', 'Choose a template, edit the texts, open or close the store') @Accepts(saveStore)
  saveStore(@Body(valid(saveStore)) b: z.infer<typeof saveStore>, @Actor() actor: TenantActor): Promise<void> {
    if (!ALL_THEMES.some((t) => t.key === b.themeKey)) throw new AppError('INVALID_INPUT', { themeKey: 'invalid' })
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await tx.updateTable('stores').set({ theme_key: b.themeKey, is_published: b.isPublished, published_at: sql`case when ${b.isPublished} then coalesce(published_at, now()) end` }).where('tenant_id', '=', actor.tenantId).execute()
      await tx.updateTable('tenant_settings').set({ hero_title: b.heroTitle, hero_text: b.heroText, store_message: b.storeMessage, return_policy: b.returnPolicy }).where('tenant_id', '=', actor.tenantId).execute()
      await auditTenant(tx, actor, { action: 'store.updated', entity: 'store', after: { themeKey: b.themeKey, isPublished: b.isPublished } })
    })
  }
  @Post('onboarding') @HttpCode(204) @Tenant('settings.manage', 'Finish the setup wizard: business, template, delivery') @Accepts(onboarding)
  onboard(@Body(valid(onboarding)) b: z.infer<typeof onboarding>, @Actor() actor: TenantActor): Promise<void> {
    if (!ALL_THEMES.some((t) => t.key === b.themeKey)) throw new AppError('INVALID_INPUT', { themeKey: 'invalid' })
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const tenant_id = actor.tenantId
      await tx.updateTable('tenant_settings').set({ name_ar: b.nameAr, whatsapp: b.whatsapp, governorate: b.governorate, address: b.address, look: b.look, tools: JSON.stringify(TRADE[b.category].tools), version: sql`version + 1` }).where('tenant_id', '=', tenant_id).execute()
      await tx.updateTable('stores').set({ theme_key: b.themeKey, is_published: true, published_at: sql`coalesce(published_at, now())` }).where('tenant_id', '=', tenant_id).execute()
      // One fee for the shop's own governorate and one for the rest of Iraq. Existing areas are left alone, so running this again is safe.
      for (const g of await tx.selectFrom('governorates').select('code').execute()) {
        const zone = await tx.insertInto('delivery_zones').values({ tenant_id, governorate: g.code }).onConflict((c) => c.doNothing()).returning('id').executeTakeFirst()
        if (zone) await tx.insertInto('delivery_fee_rules').values({ tenant_id, zone_id: zone.id, fee: g.code === b.governorate ? b.deliveryFee : b.otherFee }).execute()
      }
      // Empty shelves with sensible names, never sample goods. A shop that already has its own is left alone.
      if (b.shelves && !(await tx.selectFrom('categories').select('id').where('deleted_at', 'is', null).executeTakeFirst())) await tx.insertInto('categories').values(TRADE[b.category].shelves.map(([name_ar, name_en], sort) => ({ tenant_id, name_ar, name_en, sort, slug: `${name_en.toLowerCase().replace(/[^a-z]+/g, '-')}-${sort}` }))).execute()
      if (b.tables && TRADE[b.category].tools.includes('tables')) {
        const branch = await tx.selectFrom('branches').select('id').where('is_default', '=', true).executeTakeFirstOrThrow()
        await tx.insertInto('restaurant_tables').values(Array.from({ length: b.tables }, (_, i) => ({ tenant_id, branch_id: branch.id, name: `طاولة ${i + 1}` }))).onConflict((c) => c.doNothing()).execute()
      }
      await sql`select finish_onboarding(${b.category})`.execute(tx)
      await auditTenant(tx, actor, { action: 'store.set_up', entity: 'store', after: { themeKey: b.themeKey, category: b.category } })
    })
  }
  @Put('workspace') @HttpCode(204) @Tenant('settings.manage', 'Choose the look and the tools of the till and the dashboard') @Accepts(saveWorkspace)
  workspace(@Body(valid(saveWorkspace)) b: z.infer<typeof saveWorkspace>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await tx.selectFrom('tenants').select('onboarded_at').executeTakeFirstOrThrow()).onboarded_at) throw new AppError('WRONG_STEP') // the setup wizard comes first
      const s = await tx.selectFrom('tenant_settings').select(['tools', 'look']).forUpdate().executeTakeFirstOrThrow(), off = (t: Tool) => (s.tools as Tool[]).includes(t) && !b.tools.includes(t)
      // Nothing that is still open may disappear from the screens.
      if (off('tables') && await tx.selectFrom('suspended_sales').select('id').where('table_id', 'is not', null).where('resumed_at', 'is', null).where('cancelled_at', 'is', null).executeTakeFirst()) throw new AppError('TOOL_IN_USE')
      if (off('kitchen') && await tx.selectFrom('kitchen_orders').select('id').where('status', 'in', ['queued', 'preparing']).executeTakeFirst()) throw new AppError('TOOL_IN_USE')
      await tx.updateTable('tenant_settings').set({ look: b.look, tools: JSON.stringify([...new Set(b.tools)]) }).where('tenant_id', '=', actor.tenantId).execute()
      // A store that follows the shop's look changes with it; a store with its own template keeps it.
      await tx.updateTable('stores').set({ theme_key: `sanad-${b.look}` }).where('theme_key', '=', `sanad-${s.look}`).execute()
      await sql`select finish_onboarding(${b.category})`.execute(tx)
      await auditTenant(tx, actor, { action: 'workspace.updated', entity: 'settings', before: s, after: b })
    })
  }
  @Get('zones') @Tenant('signed_in', 'Delivery areas and fees')
  zones(@Actor() actor: TenantActor): Promise<Zone[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.selectFrom('delivery_zones as z').innerJoin('delivery_fee_rules as r', 'r.zone_id', 'z.id').innerJoin('governorates as g', 'g.code', 'z.governorate').select(['z.id', 'z.governorate', 'z.city', 'z.district', 'z.estimated_days', 'r.fee', 'r.min_order', 'r.free_from', 'z.is_active']).orderBy('g.sort').orderBy('z.city').orderBy('z.district').execute())
      .map((r) => ({ id: r.id, governorate: r.governorate, city: r.city, district: r.district, estimatedDays: r.estimated_days, fee: r.fee, minOrder: r.min_order, freeFrom: r.free_from, isActive: r.is_active })))
  }
  @Put('zones') @HttpCode(204) @Tenant('settings.manage', 'Add an area, or change the one with the same place') @Accepts(saveZone)
  saveZone(@Body(valid(saveZone)) b: z.infer<typeof saveZone>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const tenant_id = actor.tenantId, values = { estimated_days: b.estimatedDays, is_active: b.isActive }
      const zone = await tx.insertInto('delivery_zones').values({ tenant_id, governorate: b.governorate, city: b.city, district: b.district, ...values }).onConflict((c) => c.columns(['tenant_id', 'governorate', 'city', 'district']).doUpdateSet(values)).returning('id').executeTakeFirstOrThrow()
      await tx.deleteFrom('delivery_fee_rules').where('zone_id', '=', zone.id).execute()
      await tx.insertInto('delivery_fee_rules').values({ tenant_id, zone_id: zone.id, fee: b.fee, min_order: b.minOrder, free_from: b.freeFrom }).execute()
      await auditTenant(tx, actor, { action: 'delivery.updated', entity: 'zone', entityId: zone.id, after: b })
    })
  }
  @Delete('zones/:id') @HttpCode(204) @Tenant('settings.manage', 'Stop delivering to an area')
  removeZone(@Param('id', valid(id)) zoneId: string, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => { await tx.updateTable('delivery_zones').set({ is_active: false }).where('id', '=', zoneId).execute(); await auditTenant(tx, actor, { action: 'delivery.removed', entity: 'zone', entityId: zoneId }) })
  }

  // ------------------------------------------------------------------ money
  @Get('expenses') @Tenant('finance.view_reports', 'Expenses, newest first')
  expenses(@Actor() actor: TenantActor): Promise<{ items: Expense[]; categories: { id: string; nameAr: string; nameEn: string }[] }> {
    return this.db.withTenant(actor.tenantId, async (tx) => ({
      items: (await tx.selectFrom('expenses as e').innerJoin('expense_categories as c', 'c.id', 'e.category_id').innerJoin('users as u', 'u.id', 'e.created_by').select(['e.id', 'e.number', 'c.name_ar', 'e.amount', sql<string>`e.spent_on::text`.as('spent_on'), 'e.description', 'u.full_name']).orderBy('e.number', 'desc').limit(200).execute()).map((e) => ({ id: e.id, number: e.number, category: e.name_ar, amount: e.amount, spentOn: e.spent_on, description: e.description, by: e.full_name })),
      categories: (await tx.selectFrom('expense_categories').select(['id', 'name_ar', 'name_en']).where('is_active', '=', true).orderBy('created_at').execute()).map((c) => ({ id: c.id, nameAr: c.name_ar, nameEn: c.name_en })),
    }))
  }
  @Post('expenses') @Tenant('cash.expense', 'Record an expense, paid from the safe or from your open drawer') @Accepts(createExpense)
  addExpense(@Body(valid(createExpense)) b: z.infer<typeof createExpense>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const tenant_id = actor.tenantId, c = await tx.selectFrom('expense_categories').select(['id', 'name_ar', 'account_id']).where('id', '=', b.categoryId).executeTakeFirst()
      if (!c) throw new AppError('INVALID_INPUT', { categoryId: 'invalid' })
      const shift = b.fromRegister ? await tx.selectFrom('shifts').select('id').where('status', '=', 'open').where('user_id', '=', actor.userId).executeTakeFirst() : undefined
      if (b.fromRegister && !shift) throw new AppError('SHIFT_CLOSED')
      const number = await nextNumber(tx, 'expense'), entry = (await post(tx, { tenantId: tenant_id, userId: actor.userId, source: 'expense', sourceId: c.id, text: `${c.name_ar}: ${b.description}`, date: b.spentOn }, [[{ id: c.account_id }, b.amount], [shift ? 'cash' : 'safe', -b.amount]]))!
      const e = await tx.insertInto('expenses').values({ tenant_id, number, category_id: c.id, amount: b.amount, spent_on: sql<Date>`${b.spentOn}::date`, description: b.description, shift_id: shift?.id ?? null, journal_entry_id: entry, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow()
      if (shift) await tx.insertInto('cash_movements').values({ tenant_id, shift_id: shift.id, kind: 'expense', amount: b.amount, source_type: 'expense', source_id: e.id, note: b.description, created_by: actor.userId }).execute()
      await auditTenant(tx, actor, { action: 'expense.created', entity: 'expense', entityId: e.id, after: { amount: b.amount, category: c.name_ar } })
      return e
    })
  }

  /** Every figure comes from the posted ledger, so the report and the accounts cannot disagree. */
  @Get('reports') @Tenant('finance.view_reports', 'Sales, profit and loss, stock value and debts for a period')
  report(@Query(valid(reportRange)) q: z.infer<typeof reportRange>, @Actor() actor: TenantActor): Promise<Report> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const from = sql`${q.from}::date`, to = sql`${q.to}::date`, inRange = (c: ReturnType<typeof sql>) => sql<boolean>`(${c} at time zone 'Asia/Baghdad')::date between ${from} and ${to}`
      const accounts = (await sql<{ key: string | null; type: string; period: number; ever: number }>`
        select a.system_key as key, a.type, coalesce(sum(l.debit - l.credit) filter (where e.entry_date between ${from} and ${to}), 0)::bigint as period, coalesce(sum(l.debit - l.credit), 0)::bigint as ever
        from accounts a left join journal_entry_lines l on l.account_id = a.id left join journal_entries e on e.id = l.entry_id group by a.id, a.system_key, a.type`.execute(tx)).rows
      const period = (k: string) => accounts.find((a) => a.key === k)?.period ?? 0, ever = (k: string) => accounts.find((a) => a.key === k)?.ever ?? 0
      const gross = -period('sales'), discounts = period('sales_discounts'), returns = period('sales_returns'), deliveryIncome = -period('delivery_income'), cost = period('cogs'), stockLoss = period('stock_loss'), cashDifference = period('cash_difference')
      const expenses = accounts.filter((a) => a.type === 'expense' && !['cogs', 'stock_loss', 'cash_difference'].includes(a.key ?? '')).reduce((s, a) => s + a.period, 0), netSales = gross - discounts - returns
      const days = (await sql<{ day: string; pos: number; online: number }>`
        select d::date::text as day, (select coalesce(sum(total), 0)::bigint from sales where (sold_at at time zone 'Asia/Baghdad')::date = d::date) as pos,
          (select coalesce(sum(total), 0)::bigint from orders where status = 'delivered' and (delivered_at at time zone 'Asia/Baghdad')::date = d::date) as online
        from generate_series(${from}, ${to}, interval '1 day') d order by d`.execute(tx)).rows
      const products = (await sql<{ name: string; quantity: number; total: number }>`
        select name, sum(quantity)::float8 as quantity, sum(total)::bigint as total from (
          select i.product_name as name, i.quantity, i.line_total as total from sale_items i join sales s on s.id = i.sale_id where ${inRange(sql`s.sold_at`)}
          union all select i.product_name, i.quantity, i.line_total from order_items i join orders o on o.id = i.order_id where o.status = 'delivered' and ${inRange(sql`o.delivered_at`)}) x group by name order by total desc limit 10`.execute(tx)).rows
      const employees = await tx.selectFrom('sales as s').innerJoin('users as u', 'u.id', 's.cashier_id').select(['u.full_name as name', (e) => e.fn.countAll<number>().as('count'), sql<number>`sum(s.total)::bigint`.as('total')]).where(inRange(sql`s.sold_at`)).groupBy('u.full_name').orderBy('total', 'desc').execute()
      const expenseList = await tx.selectFrom('expenses as e').innerJoin('expense_categories as c', 'c.id', 'e.category_id').select(['c.name_ar as name', sql<number>`sum(e.amount)::bigint`.as('total')]).where('e.spent_on', '>=', sql<Date>`${from}`).where('e.spent_on', '<=', sql<Date>`${to}`).groupBy('c.name_ar').orderBy('total', 'desc').execute()
      const v = (await sql<{ sessions: number; views: number; orders: number; pos: number; online: number; value: number }>`select
        (select count(distinct session_key) from analytics_events where ${inRange(sql`occurred_at`)}) as sessions, (select count(*) from analytics_events where kind = 'page_view' and ${inRange(sql`occurred_at`)}) as views,
        (select count(*) from orders where ${inRange(sql`placed_at`)}) as orders, (select count(*) from sales where ${inRange(sql`sold_at`)}) as pos,
        (select count(*) from orders where status = 'delivered' and ${inRange(sql`delivered_at`)}) as online, (select coalesce(sum(stock_value), 0)::bigint from inventory) as value`.execute(tx)).rows[0]!
      return { days, grossSales: gross, discounts, returns, netSales, deliveryIncome, cost, grossProfit: netSales + deliveryIncome - cost, expenses, stockLoss, cashDifference, netProfit: netSales + deliveryIncome - cost - expenses - stockLoss - cashDifference, posCount: v.pos, onlineCount: v.online, cashInDelivery: ever('cash_in_delivery'), stockValue: v.value, payable: -ever('payable'), products, employees, expenseList,
        visitors: { sessions: v.sessions, views: v.views, orders: v.orders }, balanced: accounts.reduce((s, a) => s + a.ever, 0) === 0 && ever('inventory') === v.value }
    })
  }
}
