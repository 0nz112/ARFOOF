import { randomBytes } from 'node:crypto'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { createApp } from '@platform/api/app'
import { hashPassword, totpCode, totpStep } from '@platform/auth'
import { createPlatformDatabase } from '@platform/database'
import type { MfaSetup, NewCredentials, PlatformMe, TenantMe } from '@platform/validation'
import { Redis } from 'ioredis'
import { inject } from 'vitest'

export const ADMIN = 'http://admin.test', DASH = 'http://dash.test'
const key = () => randomBytes(32).toString('base64')
export async function startApi(): Promise<NestFastifyApplication> {
  const redis = new Redis(inject('redis')); await redis.flushdb(); await redis.quit()
  const app = await createApp({ NODE_ENV: 'test', DATABASE_URL: inject('tenant'), DATABASE_PLATFORM_URL: inject('platform'), REDIS_URL: inject('redis'), APP_SECRET: key(), MFA_ENCRYPTION_KEY: key(), API_PORT: 0, ADMIN_ORIGINS: [ADMIN], DASHBOARD_ORIGINS: [DASH], TRUST_PROXY_HOPS: 1, PLATFORM_BASE_DOMAIN: 'platform.test', STOREFRONT_URL: null, POS_URL: null, STORAGE_DIR: '/tmp/sanad-test-storage', S3_REGION: 'auto', PLATFORM_NAME: 'Test' }, false)
  await app.init(); await app.getHttpAdapter().getInstance().ready()
  return app
}
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
export interface Reply<T> { status: number; body: T; code?: string; fields?: Record<string, string>; headers: Record<string, unknown> }
/** A tiny browser: keeps cookies, sends Origin and the CSRF token. */
export class Browser {
  cookies = new Map<string, string>(); csrf = ''
  constructor(readonly app: NestFastifyApplication, readonly origin: string | null, readonly ip = '10.0.0.1') {}
  async send<T = unknown>(method: Method, url: string, payload?: object, headers: Record<string, string> = {}): Promise<Reply<T>> {
    const r = await this.app.inject({ method, url, payload, headers: { ...(this.origin && { origin: this.origin }), 'x-csrf-token': this.csrf, 'x-forwarded-for': this.ip, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...headers } })
    for (const c of r.cookies as { name: string; value: string }[]) { if (c.value) this.cookies.set(c.name, c.value); else this.cookies.delete(c.name) }
    const body = r.body ? JSON.parse(r.body) as T & { error?: { code: string; fields?: Record<string, string> } } : undefined as unknown as T & { error?: undefined }
    return { status: r.statusCode, body, code: body?.error?.code, fields: body?.error?.fields, headers: r.headers }
  }
}
export interface Staff { browser: Browser; secret: string; email: string; password: string; recoveryCodes: string[] }
export async function signInStaff(app: NestFastifyApplication, role = 'super_admin'): Promise<Staff> {
  const email = `${randomBytes(4).toString('hex')}@staff.test`, password = 'correct horse battery'
  const db = createPlatformDatabase(inject('platform'), 1)
  await db.query.insertInto('platform_admins').values({ email, full_name: 'Staff', role, password_hash: await hashPassword(password) }).execute(); await db.close()
  const browser = new Browser(app, ADMIN)
  await browser.send('POST', '/v1/platform/auth/login', { email, password })
  browser.csrf = (await browser.send<PlatformMe>('GET', '/v1/platform/auth/me')).body.csrf
  const { secret } = (await browser.send<MfaSetup>('POST', '/v1/platform/auth/mfa/setup')).body
  const verified = await browser.send<{ recoveryCodes: string[] }>('POST', '/v1/platform/auth/mfa/verify', { code: totpCode(secret, totpStep()) })
  browser.csrf = (await browser.send<PlatformMe>('GET', '/v1/platform/auth/me')).body.csrf
  return { browser, secret, email, password, recoveryCodes: verified.body.recoveryCodes }
}
export async function makePlan(staff: Browser, extra: object = {}): Promise<string> {
  const r = await staff.send<{ id: string }>('POST', '/v1/platform/plans', { code: `p${randomBytes(4).toString('hex')}`, nameAr: 'أساسية', nameEn: 'Basic', monthlyPrice: 25_000, annualPrice: 250_000, trialDays: 14, graceDays: 3, maxProducts: 500, maxEmployees: 3, maxBranches: 1, maxStorageMb: 1024, ...extra })
  return r.body.id
}
export const merchant = (planId: string, slug: string, extra: object = {}) => ({ name: `متجر ${slug}`, slug, ownerName: 'علي حسن', username: 'owner', phone: '0770 123 4567', planId, billingCycle: 'trial', category: 'fashion', ...extra })
export async function signIn(app: NestFastifyApplication, c: NewCredentials, newPassword = 'baghdad-tea-garden', ip?: string): Promise<Browser> {
  const browser = new Browser(app, DASH, ip)
  await browser.send('POST', '/v1/auth/login', { business: c.business, username: c.username, password: c.temporaryPassword })
  const refresh = async () => { browser.csrf = (await browser.send<TenantMe>('GET', '/v1/auth/me')).body.csrf }
  await refresh()
  const changed = await browser.send('POST', '/v1/auth/change-password', { currentPassword: c.temporaryPassword, newPassword })
  if (changed.status !== 204) throw new Error(`password change failed: ${changed.code} ${JSON.stringify(changed.fields)}`)
  await refresh()
  return browser
}
export async function openShop(app: NestFastifyApplication, staff: Browser, planId: string, slug: string): Promise<{ id: string; owner: Browser }> {
  const created = await staff.send<NewCredentials & { id: string }>('POST', '/v1/platform/tenants', merchant(planId, slug))
  return { id: created.body.id, owner: await signIn(app, created.body) }
}
