import { applyDecorators, createParamDecorator, Inject, Injectable, SetMetadata, type CanActivate, type ExecutionContext, type PipeTransform } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger'
import { csrfToken, hashToken, safeEqual } from '@platform/auth'
import { sql, type Database, type PlatformDatabase } from '@platform/database'
import { ALL_PERMISSIONS, platformCan, type Permission, type PlatformPermission, type PlatformRole } from '@platform/permissions'
import { z, type TenantState } from '@platform/validation'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { secureCookies, type Config } from '../config.ts'
import { AppError } from './errors.ts'
import { RateLimiter } from './rate-limit.ts'

export const CONFIG = Symbol('config'), TENANT_DB = Symbol('tenant database'), PLATFORM_DB = Symbol('platform database')

export interface TenantActor { kind: 'tenant'; tenantId: string; userId: string; sessionId: string; isOwner: boolean; permissions: ReadonlySet<Permission>; state: TenantState; mustChangePassword: boolean; requestId: string; ip: string }
export interface PlatformActor { kind: 'platform'; adminId: string; sessionId: string; role: PlatformRole; mfaVerified: boolean; requestId: string; ip: string }
type Authed = FastifyRequest & { actor?: TenantActor | PlatformActor }

/**
 * Who may call a route. Every route must state this; one that does not is refused.
 *  - 'public'            anyone
 *  - tenant 'self'       any signed-in employee, even before changing a temporary password or when the subscription has expired
 *  - tenant 'signed_in'  any signed-in employee
 *  - platform 'mfa'      staff who entered a password but not yet a code
 */
export type Access = { for: 'public' } | { for: 'tenant'; need: Permission | 'signed_in' | 'self' } | { for: 'platform'; need: PlatformPermission | 'signed_in' | 'mfa' }
export const ACCESS = 'access'
const access = (rule: Access, summary: string) => applyDecorators(SetMetadata(ACCESS, rule), ApiOperation({ summary }), ApiTags(rule.for))
export const Public = (summary: string) => access({ for: 'public' }, summary)
export const Tenant = (need: (Access & { for: 'tenant' })['need'], summary: string) => access({ for: 'tenant', need }, summary)
export const Platform = (need: (Access & { for: 'platform' })['need'], summary: string) => access({ for: 'platform', need }, summary)

export const Actor = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Authed>().actor)

class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value)
    if (result.success) return result.data
    throw new AppError('INVALID_INPUT', Object.fromEntries(result.error.issues.map((i) => [i.path.join('.') || '_', /^[a-z_]+$/.test(i.message) ? i.message : 'invalid'])))
  }
}
export const valid = <T extends z.ZodType>(schema: T) => new ZodPipe(schema)
export const Accepts = (schema: z.ZodType) => ApiBody({ schema: z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', target: 'openapi-3.0' }) as object })

const COOKIE = { tenant: 'merchant_session', platform: 'platform_session' } as const
type Side = keyof typeof COOKIE
@Injectable()
export class SessionCookies {
  private readonly secure: boolean
  constructor(@Inject(CONFIG) config: Config) { this.secure = secureCookies(config) }
  // The __Host- prefix makes browsers refuse the cookie unless it is Secure, host-only and path=/.
  private name(side: Side) { return this.secure ? `__Host-${COOKIE[side]}` : COOKIE[side] }
  read(request: FastifyRequest, side: Side) { return request.cookies[this.name(side)] }
  set(reply: FastifyReply, side: Side, token: string, expires: Date) {
    void reply.setCookie(this.name(side), token, { httpOnly: true, secure: this.secure, sameSite: 'strict', path: '/', expires })
  }
  clear(reply: FastifyReply, side: Side) { void reply.clearCookie(this.name(side), { httpOnly: true, secure: this.secure, sameSite: 'strict', path: '/' }) }
}

const IDLE = { tenant: '3 days', platform: '1 hour' } as const

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector, @Inject(CONFIG) private readonly config: Config,
    @Inject(TENANT_DB) private readonly db: Database, @Inject(PLATFORM_DB) private readonly platform: PlatformDatabase,
    @Inject(SessionCookies) private readonly cookies: SessionCookies, @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.get<Access | undefined>(ACCESS, context.getHandler())
    if (!rule) throw new AppError('FORBIDDEN')
    const request = context.switchToHttp().getRequest<Authed>()
    const changes = !['GET', 'HEAD', 'OPTIONS'].includes(request.method)
    // Shoppers have no session, so there is nothing a forged request could borrow.
    if (changes && !request.url.startsWith('/v1/store/')) this.checkOrigin(request)
    if (rule.for === 'public') { await this.limiter.hit(`public:${request.ip}`, 1200, 60); return true }

    const actor = rule.for === 'tenant' ? await this.tenantActor(request) : await this.platformActor(request)
    if (!actor) throw new AppError('SIGN_IN_REQUIRED')
    request.actor = actor
    await this.limiter.hit(`session:${actor.sessionId}`, 600, 60)
    if (changes && !safeEqual(String(request.headers['x-csrf-token'] ?? ''), csrfToken(this.config.APP_SECRET, actor.sessionId))) throw new AppError('BAD_CSRF')

    if (actor.kind === 'platform' && rule.for === 'platform') {
      if (rule.need === 'mfa') return true
      if (!actor.mfaVerified) throw new AppError('MFA_REQUIRED')
      if (rule.need !== 'signed_in' && !platformCan(actor.role, rule.need)) throw new AppError('FORBIDDEN')
    } else if (actor.kind === 'tenant' && rule.for === 'tenant') {
      if (actor.state === 'suspended' || actor.state === 'archived') throw new AppError('ACCOUNT_SUSPENDED')
      if (rule.need === 'self') return true
      if (actor.mustChangePassword) throw new AppError('PASSWORD_CHANGE_REQUIRED')
      if (rule.need !== 'signed_in' && !actor.permissions.has(rule.need)) throw new AppError('FORBIDDEN')
      // After the grace period a merchant can still read and export everything, but not change it.
      if (changes && actor.state === 'expired') throw new AppError('READ_ONLY')
    }
    return true
  }

  private checkOrigin(request: FastifyRequest) {
    const allowed = request.url.startsWith('/v1/platform/') ? this.config.ADMIN_ORIGINS : this.config.DASHBOARD_ORIGINS
    if (!allowed.includes(String(request.headers.origin ?? ''))) throw new AppError('BAD_ORIGIN')
  }

  private async tenantActor(request: FastifyRequest): Promise<TenantActor | null> {
    const token = this.cookies.read(request, 'tenant')
    if (!token) return null
    const found = (await sql<{ tenant_id: string; session_id: string; user_id: string }>`select * from auth_session(${hashToken(token)})`.execute(this.db.preAuth)).rows[0]
    if (!found) return null
    return this.db.withTenant(found.tenant_id, async (tx) => {
      const row = await tx.selectFrom('users as u').innerJoin('sessions as s', (j) => j.onRef('s.user_id', '=', 'u.id'))
        .select(['u.is_owner', 'u.must_change_password', sql<TenantState>`tenant_state(u.tenant_id)`.as('state'), sql<boolean>`s.last_seen_at < now() - interval '1 minute'`.as('stale')])
        .where('s.id', '=', found.session_id).where('u.status', '=', 'active').where(sql<boolean>`s.last_seen_at > now() - ${IDLE.tenant}::interval`).executeTakeFirst()
      if (!row) return null
      if (row.stale) {
        await tx.updateTable('sessions').set({ last_seen_at: new Date() }).where('id', '=', found.session_id).execute()
        await tx.updateTable('users').set({ last_activity_at: new Date() }).where('id', '=', found.user_id).execute()
      }
      const permissions = row.is_owner ? ALL_PERMISSIONS : (await tx.selectFrom('user_roles as r').innerJoin('role_permissions as p', 'p.role_id', 'r.role_id')
        // Roles limited to one branch are ignored here; branch-aware routes must check them against the branch.
        .where('r.user_id', '=', found.user_id).where('r.branch_id', 'is', null).select('p.permission_key').distinct().execute()).map((p) => p.permission_key as Permission)
      return { kind: 'tenant', tenantId: found.tenant_id, userId: found.user_id, sessionId: found.session_id, isOwner: row.is_owner, permissions: new Set(permissions), state: row.state, mustChangePassword: row.must_change_password, requestId: request.id, ip: request.ip }
    })
  }

  private async platformActor(request: FastifyRequest): Promise<PlatformActor | null> {
    const token = this.cookies.read(request, 'platform')
    if (!token) return null
    const row = await this.platform.query.selectFrom('platform_sessions as s').innerJoin('platform_admins as a', 'a.id', 's.admin_id')
      .select(['s.id', 's.mfa_verified_at', 'a.id as admin_id', 'a.role', sql<boolean>`s.last_seen_at < now() - interval '1 minute'`.as('stale')])
      .where('s.token_hash', '=', hashToken(token)).where('s.revoked_at', 'is', null).where('s.expires_at', '>', new Date()).where('a.status', '=', 'active')
      .where(sql<boolean>`s.last_seen_at > now() - ${IDLE.platform}::interval`).executeTakeFirst()
    if (!row) return null
    if (row.stale) await this.platform.query.updateTable('platform_sessions').set({ last_seen_at: new Date() }).where('id', '=', row.id).execute()
    return { kind: 'platform', adminId: row.admin_id, sessionId: row.id, role: row.role as PlatformRole, mfaVerified: row.mfa_verified_at !== null, requestId: request.id, ip: request.ip }
  }
}
