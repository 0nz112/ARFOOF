import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common'
import { csrfToken, decrypt, encrypt, hashToken, newRecoveryCodes, newToken, newTotpSecret, totpUri, verifyPassword, verifyTotp } from '@platform/auth'
import type { PlatformDatabase, Tx } from '@platform/database'
import { PLATFORM_PERMISSIONS } from '@platform/permissions'
import { mfaCode, platformLogin, type MfaSetup, type PlatformMe, type z } from '@platform/validation'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { Accepts, Actor, CONFIG, Platform, PLATFORM_DB, Public, SessionCookies, valid, type PlatformActor } from '../common/access.ts'
import { auditPlatform } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { guardPassword, RateLimiter } from '../common/rate-limit.ts'
import type { Config } from '../config.ts'

const MINUTE = 60_000
@Controller('v1/platform/auth')
export class PlatformAuthController {
  constructor(@Inject(PLATFORM_DB) private readonly db: PlatformDatabase, @Inject(CONFIG) private readonly config: Config,
    @Inject(SessionCookies) private readonly cookies: SessionCookies, @Inject(RateLimiter) private readonly limiter: RateLimiter) {}

  @Post('login') @HttpCode(204) @Public('Platform staff: check the password. A code is still needed afterwards.') @Accepts(platformLogin)
  async login(@Body(valid(platformLogin)) body: z.infer<typeof platformLogin>, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    const succeeded = await guardPassword(this.limiter, `platform:${body.email}`, req.ip)
    const admin = await this.db.query.selectFrom('platform_admins').select(['id', 'password_hash', 'status']).where('email', '=', body.email).executeTakeFirst()
    const ok = await verifyPassword(admin?.password_hash, body.password)
    if (!admin || !ok || admin.status !== 'active') {
      await this.db.transaction((tx) => auditPlatform(tx, { adminId: admin?.id, requestId: req.id, ip: req.ip }, { action: 'login.failed', entity: 'platform_admin', entityId: admin?.id }))
      throw new AppError('WRONG_CREDENTIALS')
    }
    await succeeded()
    // Ten minutes is enough to enter a code; the session is worth nothing until then.
    await this.db.transaction((tx) => this.startSession(tx, admin.id, req, reply, 10 * MINUTE, false))
  }

  @Get('me') @Platform('mfa', 'Who is signed in, and whether a code is still needed')
  async me(@Actor() actor: PlatformActor): Promise<PlatformMe> {
    const a = await this.db.query.selectFrom('platform_admins').select(['id', 'full_name', 'email', 'mfa_enabled_at']).where('id', '=', actor.adminId).executeTakeFirstOrThrow()
    return { csrf: csrfToken(this.config.APP_SECRET, actor.sessionId), admin: { id: a.id, fullName: a.full_name, email: a.email, role: actor.role },
      permissions: actor.mfaVerified ? [...PLATFORM_PERMISSIONS[actor.role]] : [], mfa: actor.mfaVerified ? 'done' : a.mfa_enabled_at ? 'enter_code' : 'set_up' }
  }

  @Post('mfa/setup') @HttpCode(200) @Platform('mfa', 'Create the secret for an authenticator app. Refused once two-step sign-in is on.')
  async setup(@Actor() actor: PlatformActor): Promise<MfaSetup> {
    const secret = newTotpSecret()
    const updated = await this.db.query.updateTable('platform_admins').set({ mfa_secret_encrypted: encrypt(secret, this.config.MFA_ENCRYPTION_KEY, actor.adminId), mfa_last_step: null })
      .where('id', '=', actor.adminId).where('mfa_enabled_at', 'is', null).returning('email').executeTakeFirst()
    if (!updated) throw new AppError('FORBIDDEN')
    return { secret, uri: totpUri(secret, updated.email, this.config.PLATFORM_NAME) }
  }

  @Post('mfa/verify') @HttpCode(200) @Platform('mfa', 'Finish signing in with a code from the app or a recovery code') @Accepts(mfaCode)
  async verify(@Body(valid(mfaCode)) body: z.infer<typeof mfaCode>, @Actor() actor: PlatformActor, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<{ recoveryCodes: string[] | null }> {
    await this.limiter.hit(`mfa:${actor.adminId}`, 10, 900)
    const result = await this.db.transaction(async (tx) => {
      const admin = await tx.selectFrom('platform_admins').selectAll().where('id', '=', actor.adminId).forUpdate().executeTakeFirstOrThrow()
      if (!admin.mfa_secret_encrypted) return null
      const step = verifyTotp(decrypt(admin.mfa_secret_encrypted, this.config.MFA_ENCRYPTION_KEY, admin.id), body.code.replace(/\s/g, ''), admin.mfa_last_step)
      let codes: string[] | null = null
      if (step === null) {
        const used = admin.mfa_enabled_at && await tx.updateTable('platform_recovery_codes').set({ used_at: new Date() }).where('admin_id', '=', admin.id).where('used_at', 'is', null)
          .where('code_hash', '=', hashToken(body.code.toLowerCase())).returning('id').executeTakeFirst()
        if (!used) { await auditPlatform(tx, actor, { action: 'mfa.failed', entity: 'platform_admin', entityId: admin.id }); return null }
        await auditPlatform(tx, actor, { action: 'mfa.recovery_code_used', entity: 'platform_admin', entityId: admin.id })
      } else {
        await tx.updateTable('platform_admins').set({ mfa_last_step: step, mfa_enabled_at: admin.mfa_enabled_at ?? new Date() }).where('id', '=', admin.id).execute()
      }
      if (!admin.mfa_enabled_at) {
        codes = newRecoveryCodes()
        await tx.insertInto('platform_recovery_codes').values(codes.map((c) => ({ admin_id: admin.id, code_hash: hashToken(c) }))).execute()
        await auditPlatform(tx, actor, { action: 'mfa.enabled', entity: 'platform_admin', entityId: admin.id })
      }
      // A new token after the second step, so a token seen before it never becomes a full session.
      await tx.updateTable('platform_sessions').set({ revoked_at: new Date() }).where('id', '=', actor.sessionId).execute()
      await this.startSession(tx, admin.id, req, reply, 12 * 60 * MINUTE, true)
      await tx.updateTable('platform_admins').set({ last_login_at: new Date() }).where('id', '=', admin.id).execute()
      await auditPlatform(tx, actor, { action: 'login', entity: 'platform_admin', entityId: admin.id })
      return { recoveryCodes: codes }
    })
    if (!result) throw new AppError('WRONG_CODE')
    await this.limiter.clear(`mfa:${actor.adminId}`)
    return result
  }

  @Post('logout') @HttpCode(204) @Platform('mfa', 'Sign out')
  async logout(@Actor() actor: PlatformActor, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    await this.db.query.updateTable('platform_sessions').set({ revoked_at: new Date() }).where('id', '=', actor.sessionId).execute()
    this.cookies.clear(reply, 'platform')
  }

  private async startSession(tx: Tx, admin_id: string, req: FastifyRequest, reply: FastifyReply, ms: number, mfa: boolean) {
    const token = newToken(), expires_at = new Date(Date.now() + ms)
    await tx.insertInto('platform_sessions').values({ admin_id, token_hash: hashToken(token), expires_at, mfa_verified_at: mfa ? new Date() : null, ip: req.ip, user_agent: req.headers['user-agent']?.slice(0, 300) ?? null }).execute()
    this.cookies.set(reply, 'platform', token, expires_at)
  }
}
