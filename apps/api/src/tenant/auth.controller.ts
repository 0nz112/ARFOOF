import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common'
import { csrfToken, hashPassword, hashToken, newToken, verifyPassword } from '@platform/auth'
import { tradeOf, type Look, type Tool } from '@platform/commerce'
import { sql, type Database, type Tx } from '@platform/database'
import { changePassword, tenantLogin, type SubscriptionInfo, type TenantMe, type TenantState, type z } from '@platform/validation'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { Accepts, Actor, CONFIG, Public, SessionCookies, Tenant, TENANT_DB, valid, type TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { guardPassword, RateLimiter } from '../common/rate-limit.ts'
import type { Config } from '../config.ts'

const SESSION_MS = 14 * 86_400_000

export async function currentSubscription(tx: Tx): Promise<SubscriptionInfo | null> {
  const s = await tx.selectFrom('subscriptions as s').innerJoin('subscription_plans as p', 'p.id', 's.plan_id').where('s.is_current', '=', true)
    .select(['s.plan_id', 'p.name_ar', 'p.name_en', 's.billing_cycle', 's.starts_at', 's.ends_at', 's.grace_days']).executeTakeFirst()
  return s ? { planId: s.plan_id, planNameAr: s.name_ar, planNameEn: s.name_en, billingCycle: s.billing_cycle as SubscriptionInfo['billingCycle'], startsAt: s.starts_at.toISOString(), endsAt: s.ends_at.toISOString(), graceDays: s.grace_days } : null
}

@Controller('v1/auth')
export class TenantAuthController {
  constructor(@Inject(TENANT_DB) private readonly db: Database, @Inject(CONFIG) private readonly config: Config,
    @Inject(SessionCookies) private readonly cookies: SessionCookies, @Inject(RateLimiter) private readonly limiter: RateLimiter) {}

  @Post('login') @HttpCode(204) @Public('Sign in with business code, username and password') @Accepts(tenantLogin)
  async login(@Body(valid(tenantLogin)) body: z.infer<typeof tenantLogin>, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    const succeeded = await guardPassword(this.limiter, `tenant:${body.business}:${body.username}`, req.ip)
    const tenantId = (await sql<{ id: string | null }>`select auth_tenant_by_slug(${body.business}) as id`.execute(this.db.preAuth)).rows[0]?.id
    const user = tenantId ? await this.db.withTenant(tenantId, (tx) => tx.selectFrom('users').select(['id', 'password_hash', 'status', 'is_owner']).where('username', '=', body.username).executeTakeFirst()) : undefined
    const ok = await verifyPassword(user?.password_hash, body.password)
    if (!tenantId || !user || !ok) {
      if (tenantId) await this.db.withTenant(tenantId, (tx) => auditTenant(tx, { tenantId, requestId: req.id, ip: req.ip }, { action: 'login.failed', entity: 'user', entityId: user?.id }))
      throw new AppError('WRONG_CREDENTIALS')
    }
    // Only someone who knows the password learns why the account is closed.
    if (user.status !== 'active') throw new AppError('ACCOUNT_DISABLED')
    await this.db.withTenant(tenantId, async (tx) => {
      const { state } = await tx.selectNoFrom(sql<TenantState>`tenant_state(${tenantId})`.as('state')).executeTakeFirstOrThrow()
      if (state === 'suspended' || state === 'archived') throw new AppError('ACCOUNT_SUSPENDED')
      const sessionId = await this.startSession(tx, tenantId, user.id, req, reply)
      await tx.updateTable('users').set({ last_login_at: new Date(), last_activity_at: new Date() }).where('id', '=', user.id).execute()
      await auditTenant(tx, { tenantId, userId: user.id, isOwner: user.is_owner, sessionId, requestId: req.id, ip: req.ip }, { action: 'login', entity: 'user', entityId: user.id })
    })
    await succeeded()
  }

  @Get('me') @Tenant('self', 'Who is signed in, what they may do, and the state of the subscription')
  me(@Actor() actor: TenantActor): Promise<TenantMe> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const user = await tx.selectFrom('users').select(['id', 'full_name', 'username']).where('id', '=', actor.userId).executeTakeFirstOrThrow()
      const business = await tx.selectFrom('tenants as t').innerJoin('tenant_settings as s', 's.tenant_id', 't.id').select(['t.id', 't.slug', 's.name_ar', 's.name_en', 't.onboarded_at', 't.category', 's.tools', 's.look']).executeTakeFirstOrThrow()
      return { csrf: csrfToken(this.config.APP_SECRET, actor.sessionId), user: { id: user.id, fullName: user.full_name, username: user.username, isOwner: actor.isOwner }, permissions: [...actor.permissions], mustChangePassword: actor.mustChangePassword,
        business: { id: business.id, slug: business.slug, nameAr: business.name_ar, nameEn: business.name_en, state: actor.state, isSetUp: business.onboarded_at !== null, trade: tradeOf(business.category), tools: business.tools as Tool[], look: business.look as Look }, subscription: await currentSubscription(tx) }
    })
  }

  @Post('change-password') @HttpCode(204) @Tenant('self', 'Change your password. Every other session is signed out.') @Accepts(changePassword)
  async changePassword(@Body(valid(changePassword)) body: z.infer<typeof changePassword>, @Actor() actor: TenantActor, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    await this.limiter.hit(`change-password:${actor.userId}`, 10, 900)
    const stored = await this.db.withTenant(actor.tenantId, (tx) => tx.selectFrom('users').select('password_hash').where('id', '=', actor.userId).executeTakeFirstOrThrow())
    if (!(await verifyPassword(stored.password_hash, body.currentPassword))) throw new AppError('INVALID_INPUT', { currentPassword: 'wrong_password' })
    const password_hash = await hashPassword(body.newPassword)
    await this.db.withTenant(actor.tenantId, async (tx) => {
      const changed = await tx.updateTable('users').set({ password_hash, must_change_password: false }).where('id', '=', actor.userId).where('password_hash', '=', stored.password_hash).returning('id').executeTakeFirst()
      if (!changed) throw new AppError('STALE') // reset by someone else in the meantime
      await tx.updateTable('sessions').set({ revoked_at: new Date() }).where('user_id', '=', actor.userId).where('revoked_at', 'is', null).execute()
      await this.startSession(tx, actor.tenantId, actor.userId, req, reply)
      if (actor.isOwner) await sql`select activate_own_tenant()`.execute(tx)
      await auditTenant(tx, actor, { action: 'password.changed', entity: 'user', entityId: actor.userId })
    })
  }

  @Post('logout') @HttpCode(204) @Tenant('self', 'Sign out')
  async logout(@Actor() actor: TenantActor, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    await this.db.withTenant(actor.tenantId, (tx) => tx.updateTable('sessions').set({ revoked_at: new Date() }).where('id', '=', actor.sessionId).execute())
    this.cookies.clear(reply, 'tenant')
  }

  private async startSession(tx: Tx, tenant_id: string, user_id: string, req: FastifyRequest, reply: FastifyReply): Promise<string> {
    const token = newToken(), expires_at = new Date(Date.now() + SESSION_MS)
    const { id } = await tx.insertInto('sessions').values({ tenant_id, user_id, token_hash: hashToken(token), expires_at, ip: req.ip, user_agent: req.headers['user-agent']?.slice(0, 300) ?? null }).returning('id').executeTakeFirstOrThrow()
    this.cookies.set(reply, 'tenant', token, expires_at)
    return id
  }
}
