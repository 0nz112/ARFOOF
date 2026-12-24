import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common'
import { hashPassword, temporaryPassword } from '@platform/auth'
import { sql, type PlatformDatabase, type Tx } from '@platform/database'
import { DEFAULT_ROLES } from '@platform/permissions'
import { createTenant, extendSubscription, id, listTenants, renewSubscription, savePlan, withReason,
  type NewCredentials, type Page, type Plan, type PlatformOverview, type SubscriptionInfo, type TenantDetail, type TenantRow, type TenantState, type z } from '@platform/validation'
import { Accepts, Actor, CONFIG, Platform, PLATFORM_DB, valid, type PlatformActor } from '../common/access.ts'
import { auditPlatform } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { posUrl, storeUrl, type Config } from '../config.ts'

interface Usage { products: number; employees: number; activeSessions: number; storageBytes: number; lastActivityAt: string | null; owner: { fullName: string; username: string; phone: string | null } | null }
const STATES: TenantState[] = ['pending', 'trial', 'active', 'expiring', 'grace', 'expired', 'suspended', 'archived']
const inIraq = sql`now() at time zone 'Asia/Baghdad'`
const monthStart = sql<Date>`date_trunc('month', ${inIraq}) at time zone 'Asia/Baghdad'`

@Controller('v1/platform')
export class TenantsController {
  constructor(@Inject(PLATFORM_DB) private readonly db: PlatformDatabase, @Inject(CONFIG) private readonly config: Config) {}

  private rows(tx: Tx | PlatformDatabase['query']) {
    return tx.selectFrom('tenants as t').leftJoin('subscriptions as s', (j) => j.onRef('s.tenant_id', '=', 't.id').on('s.is_current', '=', true)).leftJoin('subscription_plans as p', 'p.id', 's.plan_id')
      .select(['t.id', 't.name', 't.slug', 't.category', 't.created_at', 't.internal_notes', 't.suspended_reason', 's.plan_id', 's.billing_cycle', 's.starts_at', 's.ends_at', 's.grace_days', 'p.name_ar', 'p.name_en',
        sql<TenantState>`tenant_state(t.id)`.as('state'), sql<Usage>`platform_tenant_usage(t.id)`.as('usage')])
  }
  private toRow(r: Awaited<ReturnType<ReturnType<TenantsController['rows']>['execute']>>[number]): TenantRow {
    const subscription: SubscriptionInfo | null = r.plan_id && r.starts_at && r.ends_at ? { planId: r.plan_id, planNameAr: r.name_ar!, planNameEn: r.name_en!, billingCycle: r.billing_cycle as SubscriptionInfo['billingCycle'], startsAt: r.starts_at.toISOString(), endsAt: r.ends_at.toISOString(), graceDays: r.grace_days! } : null
    return { id: r.id, name: r.name, slug: r.slug, category: r.category, state: r.state, createdAt: r.created_at.toISOString(), subscription, ownerName: r.usage.owner?.fullName ?? null, ownerPhone: r.usage.owner?.phone ?? null, employees: r.usage.employees, products: r.usage.products, lastActivityAt: r.usage.lastActivityAt }
  }

  @Get('overview') @Platform('tenants.view', 'Real totals for the platform company')
  async overview(): Promise<PlatformOverview> {
    const states = await sql<{ state: TenantState; n: number }>`select tenant_state(id) as state, count(*) as n from tenants group by 1`.execute(this.db.query)
    const byState = Object.fromEntries(STATES.map((s) => [s, states.rows.find((r) => r.state === s)?.n ?? 0])) as Record<TenantState, number>
    const today = sql`(date_trunc('day', ${inIraq}) at time zone 'Asia/Baghdad')`
    const n = (await sql<{ new_month: number; d1: number; d3: number; d7: number; mrr: number; collected: number }>`
      with live as (select s.*, p.monthly_price, p.annual_price from subscriptions s join subscription_plans p on p.id = s.plan_id join tenants t on t.id = s.tenant_id
                    where s.is_current and t.status in ('active','pending') and s.ends_at > now() and p.currency = 'IQD')
      select (select count(*) from tenants where created_at >= ${monthStart}) as new_month,
        (select count(*) from live where ends_at < ${today} + interval '1 day') as d1, (select count(*) from live where ends_at < ${today} + interval '3 days') as d3,
        (select count(*) from live where ends_at < ${today} + interval '7 days') as d7,
        (select coalesce(sum(case billing_cycle when 'monthly' then monthly_price when 'annual' then round(annual_price / 12.0) else 0 end), 0)::bigint from live) as mrr,
        (select coalesce(sum(amount), 0)::bigint from subscription_payments where currency = 'IQD' and paid_at >= ${monthStart}) as collected`.execute(this.db.query)).rows[0]!
    const attention = await this.rows(this.db.query).where('t.status', 'in', ['active', 'pending']).where('s.ends_at', '<', sql<Date>`now() + interval '7 days'`).orderBy('s.ends_at').limit(8).execute()
    return { total: STATES.reduce((sum, s) => sum + byState[s], 0), byState, newThisMonth: n.new_month, expiringToday: n.d1, expiring3Days: n.d3, expiring7Days: n.d7, monthlyRecurring: n.mrr, collectedThisMonth: n.collected, currency: 'IQD', attention: attention.map((r) => this.toRow(r)) }
  }

  @Get('tenants') @Platform('tenants.view', 'Search and filter merchants')
  async list(@Query(valid(listTenants)) q: z.infer<typeof listTenants>): Promise<Page<TenantRow>> {
    let filter = this.db.query.selectFrom('tenants as t').select('t.id')
    if (q.search) {
      const like = `%${q.search.replace(/[\\%_]/g, '\\$&')}%`
      filter = filter.where((e) => e.or([e('t.name', 'ilike', like), e('t.slug', 'ilike', like)]))
    }
    if (q.state !== 'all') filter = filter.where(sql<boolean>`tenant_state(t.id) = ${q.state}`)
    const { total } = await this.db.query.selectFrom(filter.as('f')).select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
    const page = await filter.orderBy('t.created_at', 'desc').orderBy('t.id').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute()
    const items = page.length ? await this.rows(this.db.query).where('t.id', 'in', page.map((p) => p.id)).orderBy('t.created_at', 'desc').orderBy('t.id').execute() : []
    return { items: items.map((r) => this.toRow(r)), total, page: q.page, pageSize: q.pageSize }
  }

  @Post('tenants') @Platform('tenants.create', 'Create a merchant. The temporary password is shown once.') @Accepts(createTenant)
  async create(@Body(valid(createTenant)) body: z.infer<typeof createTenant>, @Actor() actor: PlatformActor): Promise<NewCredentials & { id: string }> {
    const password = temporaryPassword()
    const passwordHash = await hashPassword(password)
    const tenantId = await this.db.transaction(async (tx) => {
      const plan = await tx.selectFrom('subscription_plans').selectAll().where('id', '=', body.planId).where('is_active', '=', true).executeTakeFirst()
      if (!plan) throw new AppError('INVALID_INPUT', { planId: 'invalid' })
      if (body.billingCycle === 'trial' && plan.trial_days === 0) throw new AppError('INVALID_INPUT', { billingCycle: 'no_trial' })
      const tenant = await tx.insertInto('tenants').values({ slug: body.slug, name: body.name, category: body.category, internal_notes: body.notes || null, created_by: actor.adminId }).returning('id').executeTakeFirstOrThrow()
      await tx.insertInto('subscriptions').values({ tenant_id: tenant.id, plan_id: plan.id, billing_cycle: body.billingCycle, starts_at: sql`now()`, grace_days: plan.grace_days,
        ends_at: body.billingCycle === 'trial' ? sql`now() + make_interval(days => ${plan.trial_days})` : sql`now() + ${body.billingCycle === 'annual' ? '1 year' : '1 month'}::interval` }).execute()
      const owner = JSON.stringify({ username: body.username, fullName: body.ownerName, phone: body.phone, email: body.email, passwordHash })
      await sql`select provision_tenant(${tenant.id}, ${owner}::jsonb, ${JSON.stringify(DEFAULT_ROLES)}::jsonb)`.execute(tx)
      const base = this.config.PLATFORM_BASE_DOMAIN
      await tx.insertInto('domains').values((['storefront', 'pos'] as const).map((surface) => ({ tenant_id: tenant.id, surface, hostname: `${surface === 'pos' ? 'pos-' : ''}${body.slug}.${base}`, is_default: true, is_primary: true, verified_at: new Date(), certificate_status: 'managed' }))).execute()
      await auditPlatform(tx, actor, { action: 'tenant.created', entity: 'tenant', entityId: tenant.id, tenantId: tenant.id, after: { name: body.name, slug: body.slug, plan: plan.code, billingCycle: body.billingCycle } })
      return tenant.id
    })
    return { id: tenantId, business: body.slug, username: body.username, temporaryPassword: password }
  }

  @Get('tenants/:id') @Platform('tenants.view', 'One merchant: subscription, payments and platform history')
  async detail(@Param('id', valid(id)) tenantId: string): Promise<TenantDetail> {
    const r = await this.rows(this.db.query).where('t.id', '=', tenantId).executeTakeFirst()
    if (!r) throw new AppError('NOT_FOUND')
    const [domains, payments, history] = await Promise.all([
      this.db.query.selectFrom('domains').select(['hostname', 'surface']).where('tenant_id', '=', tenantId).where('is_primary', '=', true).execute(),
      this.db.query.selectFrom('subscription_payments').selectAll().where('tenant_id', '=', tenantId).orderBy('paid_at', 'desc').limit(50).execute(),
      this.db.query.selectFrom('platform_audit_logs as l').leftJoin('platform_admins as a', 'a.id', 'l.admin_id').select(['l.id', 'l.action', 'l.reason', 'l.occurred_at', 'a.full_name']).where('l.tenant_id', '=', tenantId).orderBy('l.id', 'desc').limit(30).execute(),
    ])
    const host = (surface: string) => domains.find((d) => d.surface === surface)?.hostname
    return { ...this.toRow(r), notes: r.internal_notes, suspendedReason: r.suspended_reason, storeUrl: storeUrl(this.config, r.slug, host('storefront')), posUrl: posUrl(this.config, r.slug, host('pos')), ownerUsername: r.usage.owner?.username ?? null, activeSessions: r.usage.activeSessions, storageBytes: r.usage.storageBytes,
      payments: payments.map((p) => ({ id: p.id, amount: p.amount, currency: p.currency, method: p.method, reference: p.reference, periodStart: p.period_start.toISOString(), periodEnd: p.period_end.toISOString(), paidAt: p.paid_at.toISOString() })),
      history: history.map((h) => ({ id: h.id, action: h.action, adminName: h.full_name, reason: h.reason, at: h.occurred_at.toISOString() })) }
  }

  /** Locks the merchant, applies the change, and records it in both the platform's and the merchant's own log. */
  private act<T>(actor: PlatformActor, tenantId: string, action: string, reason: string | null, work: (tx: Tx, status: string) => Promise<{ result: T; before?: object; after?: object }>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const tenant = await tx.selectFrom('tenants').select(['id', 'status']).where('id', '=', tenantId).forUpdate().executeTakeFirst()
      if (!tenant) throw new AppError('NOT_FOUND')
      const { result, before, after } = await work(tx, tenant.status)
      await auditPlatform(tx, actor, { action, entity: 'tenant', entityId: tenantId, tenantId, reason, before, after })
      await sql`select platform_note_in_tenant_audit(${tenantId}, ${actor.adminId}, ${action}, ${reason}, ${actor.requestId})`.execute(tx)
      return result
    })
  }

  @Post('tenants/:id/suspend') @HttpCode(204) @Platform('tenants.manage', 'Suspend a merchant and sign everyone out. Data is kept.') @Accepts(withReason)
  suspend(@Param('id', valid(id)) tenantId: string, @Body(valid(withReason)) body: z.infer<typeof withReason>, @Actor() actor: PlatformActor): Promise<void> {
    return this.act(actor, tenantId, 'tenant.suspended', body.reason, async (tx, status) => {
      if (status !== 'active' && status !== 'pending') throw new AppError('CONFLICT')
      await tx.updateTable('tenants').set({ status: 'suspended', suspended_reason: body.reason }).where('id', '=', tenantId).execute()
      await sql`select platform_revoke_sessions(${tenantId})`.execute(tx)
      return { result: undefined, before: { status }, after: { status: 'suspended' } }
    })
  }
  @Post('tenants/:id/reactivate') @HttpCode(204) @Platform('tenants.manage', 'Lift a suspension') @Accepts(withReason)
  reactivate(@Param('id', valid(id)) tenantId: string, @Body(valid(withReason)) body: z.infer<typeof withReason>, @Actor() actor: PlatformActor): Promise<void> {
    return this.act(actor, tenantId, 'tenant.reactivated', body.reason, async (tx, status) => {
      if (status !== 'suspended') throw new AppError('CONFLICT')
      await tx.updateTable('tenants').set({ status: 'active', suspended_reason: null }).where('id', '=', tenantId).execute()
      return { result: undefined, before: { status }, after: { status: 'active' } }
    })
  }
  @Post('tenants/:id/extend') @HttpCode(204) @Platform('tenants.manage', 'Add free days') @Accepts(extendSubscription)
  extend(@Param('id', valid(id)) tenantId: string, @Body(valid(extendSubscription)) body: z.infer<typeof extendSubscription>, @Actor() actor: PlatformActor): Promise<void> {
    return this.act(actor, tenantId, 'subscription.extended', body.reason, async (tx) => {
      const s = await tx.updateTable('subscriptions').set({ ends_at: sql`greatest(ends_at, now()) + make_interval(days => ${body.days})` }).where('tenant_id', '=', tenantId).where('is_current', '=', true).returning('ends_at').executeTakeFirst()
      if (!s) throw new AppError('NOT_FOUND')
      return { result: undefined, after: { days: body.days, endsAt: s.ends_at } }
    })
  }
  @Post('tenants/:id/renew') @HttpCode(204) @Platform('billing.record', 'Record a payment and renew. Sending the same request twice records it once.') @Accepts(renewSubscription)
  async renew(@Param('id', valid(id)) tenantId: string, @Body(valid(renewSubscription)) body: z.infer<typeof renewSubscription>, @Actor() actor: PlatformActor): Promise<void> {
    const repeated = () => this.db.query.selectFrom('subscription_payments').select('id').where('idempotency_key', '=', body.idempotencyKey).where('tenant_id', '=', tenantId).executeTakeFirst()
    if (await repeated()) return
    try {
      await this.act(actor, tenantId, 'subscription.renewed', null, async (tx) => {
        const plan = await tx.selectFrom('subscription_plans').selectAll().where('id', '=', body.planId).executeTakeFirst()
        const current = await tx.selectFrom('subscriptions').selectAll().where('tenant_id', '=', tenantId).where('is_current', '=', true).forUpdate().executeTakeFirst()
        if (!plan || !current) throw new AppError('INVALID_INPUT', { planId: 'invalid' })
        // Unused days are kept: a renewal starts when the current period ends, or now if it already has.
        const start = sql<Date>`greatest(${current.ends_at}::timestamptz, now())`
        const end = sql<Date>`greatest(${current.ends_at}::timestamptz, now()) + ${body.billingCycle === 'annual' ? '1 year' : '1 month'}::interval`
        const payment = await tx.insertInto('subscription_payments').values({ tenant_id: tenantId, subscription_id: current.id, amount: body.amount, currency: plan.currency, method: body.method, reference: body.reference || null, period_start: start, period_end: end, idempotency_key: body.idempotencyKey, recorded_by: actor.adminId }).returning(['period_start', 'period_end']).executeTakeFirstOrThrow()
        await tx.updateTable('subscriptions').set({ plan_id: plan.id, billing_cycle: body.billingCycle, grace_days: plan.grace_days, ends_at: payment.period_end }).where('tenant_id', '=', tenantId).where('id', '=', current.id).execute()
        return { result: undefined, before: { endsAt: current.ends_at }, after: { endsAt: payment.period_end, amount: body.amount, method: body.method, plan: plan.code } }
      })
    } catch (error) {
      if ((error as { code?: string }).code === '23505' && await repeated()) return // the same request arrived twice at once
      throw error
    }
  }
  @Post('tenants/:id/reset-owner-password') @HttpCode(200) @Platform('tenants.support', 'Give the owner a new temporary password and sign them out') @Accepts(withReason)
  async resetOwner(@Param('id', valid(id)) tenantId: string, @Body(valid(withReason)) body: z.infer<typeof withReason>, @Actor() actor: PlatformActor): Promise<NewCredentials> {
    const password = temporaryPassword()
    const hash = await hashPassword(password)
    return this.act(actor, tenantId, 'owner.password_reset', body.reason, async (tx) => {
      await sql`select platform_reset_owner_password(${tenantId}, ${hash})`.execute(tx)
      const r = (await sql<{ u: Usage; slug: string }>`select platform_tenant_usage(id) as u, slug from tenants where id = ${tenantId}`.execute(tx)).rows[0]!
      return { result: { business: r.slug, username: r.u.owner!.username, temporaryPassword: password } }
    })
  }

  @Get('plans') @Platform('tenants.view', 'Subscription plans')
  async plans(): Promise<Plan[]> {
    const rows = await this.db.query.selectFrom('subscription_plans').selectAll().orderBy('is_active', 'desc').orderBy('monthly_price').execute()
    return rows.map((p) => ({ id: p.id, code: p.code, nameAr: p.name_ar, nameEn: p.name_en, currency: p.currency, monthlyPrice: p.monthly_price, annualPrice: p.annual_price, trialDays: p.trial_days, graceDays: p.grace_days, maxProducts: p.max_products, maxEmployees: p.max_employees, maxBranches: p.max_branches, maxStorageMb: p.max_storage_mb, customDomain: p.custom_domain, isActive: p.is_active }))
  }
  private planValues(b: z.infer<typeof savePlan>) {
    return { code: b.code, name_ar: b.nameAr, name_en: b.nameEn, monthly_price: b.monthlyPrice, annual_price: b.annualPrice, trial_days: b.trialDays, grace_days: b.graceDays, max_products: b.maxProducts, max_employees: b.maxEmployees, max_branches: b.maxBranches, max_storage_mb: b.maxStorageMb, custom_domain: b.customDomain, is_active: b.isActive }
  }
  @Post('plans') @Platform('plans.manage', 'Add a plan') @Accepts(savePlan)
  createPlan(@Body(valid(savePlan)) body: z.infer<typeof savePlan>, @Actor() actor: PlatformActor): Promise<{ id: string }> {
    return this.db.transaction(async (tx) => {
      const plan = await tx.insertInto('subscription_plans').values(this.planValues(body)).returning('id').executeTakeFirstOrThrow()
      await auditPlatform(tx, actor, { action: 'plan.created', entity: 'plan', entityId: plan.id, after: body })
      return plan
    })
  }
  @Patch('plans/:id') @HttpCode(204) @Platform('plans.manage', 'Change a plan. Existing payments keep the amount that was paid.') @Accepts(savePlan)
  updatePlan(@Param('id', valid(id)) planId: string, @Body(valid(savePlan)) body: z.infer<typeof savePlan>, @Actor() actor: PlatformActor): Promise<void> {
    return this.db.transaction(async (tx) => {
      const before = await tx.selectFrom('subscription_plans').selectAll().where('id', '=', planId).forUpdate().executeTakeFirst()
      if (!before) throw new AppError('NOT_FOUND')
      await tx.updateTable('subscription_plans').set(this.planValues(body)).where('id', '=', planId).execute()
      await auditPlatform(tx, actor, { action: 'plan.updated', entity: 'plan', entityId: planId, before, after: body })
    })
  }
}
