import { randomUUID } from 'node:crypto'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { ModulesContainer } from '@nestjs/core'
import { totpCode, totpStep } from '@platform/auth'
import type { AuditPage, Employee, NewCredentials, Page, PlatformOverview, Role, Settings, TenantDetail, TenantMe, TenantOverview, TenantRow } from '@platform/validation'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { ADMIN, Browser, DASH, makePlan, merchant, openShop, signIn, signInStaff, startApi, type Staff } from './client.ts'

let app: NestFastifyApplication, staff: Staff, plan: string
const admin = new pg.Client({ connectionString: inject('admin') })
beforeAll(async () => { app = await startApi(); await admin.connect(); staff = await signInStaff(app); plan = await makePlan(staff.browser) })
afterAll(async () => { await app.close(); await admin.end() })
const roleId = async (b: Browser, name: string) => (await b.send<Role[]>('GET', '/v1/roles')).body.find((r) => r.nameEn === name)!.id

describe('every route', () => {
  it('states who may call it', () => {
    const missing: string[] = []; let count = 0
    for (const module of app.get(ModulesContainer).values()) for (const { metatype } of module.controllers.values()) {
      const proto = (metatype as unknown as { prototype: Record<string, object> }).prototype
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name]!
        if (name === 'constructor' || !Reflect.hasMetadata('path', handler)) continue
        count++; if (!Reflect.hasMetadata('access', handler)) missing.push(name)
      }
    }
    expect(count).toBeGreaterThan(25); expect(missing).toEqual([])
  })
  it('refuses strangers everywhere except sign-in and health', async () => {
    const stranger = new Browser(app, DASH), platformStranger = new Browser(app, ADMIN)
    for (const url of ['/v1/auth/me', '/v1/employees', '/v1/roles', '/v1/settings', '/v1/audit', '/v1/overview']) expect((await stranger.send('GET', url)).code, url).toBe('SIGN_IN_REQUIRED')
    for (const url of ['/v1/platform/tenants', '/v1/platform/overview', '/v1/platform/plans', '/v1/platform/auth/me']) expect((await platformStranger.send('GET', url)).code, url).toBe('SIGN_IN_REQUIRED')
    expect((await stranger.send('GET', '/health/ready')).status).toBe(200)
  })
})

describe('platform sign-in', () => {
  it('gives nothing until the second step is done', async () => {
    const b = new Browser(app, ADMIN)
    await b.send('POST', '/v1/platform/auth/login', { email: staff.email, password: staff.password })
    expect((await b.send('GET', '/v1/platform/tenants')).code).toBe('MFA_REQUIRED')
    const me = await b.send<{ csrf: string; mfa: string }>('GET', '/v1/platform/auth/me'); b.csrf = me.body.csrf
    expect(me.body.mfa).toBe('enter_code')
    expect((await b.send('POST', '/v1/platform/auth/mfa/setup')).code).toBe('FORBIDDEN') // cannot replace the authenticator with only a password
    expect((await b.send('POST', '/v1/platform/auth/mfa/verify', { code: '000000' })).code).toBe('WRONG_CODE')
    expect((await b.send('POST', '/v1/platform/auth/mfa/verify', { code: totpCode(staff.secret, totpStep()) })).code).toBe('WRONG_CODE') // already used once
    const before = b.cookies.get('platform_session')!
    expect((await b.send('POST', '/v1/platform/auth/mfa/verify', { code: staff.recoveryCodes[0] })).status).toBe(200)
    expect(b.cookies.get('platform_session')).not.toBe(before)
    const old = new Browser(app, ADMIN); old.cookies.set('platform_session', before)
    expect((await old.send('GET', '/v1/platform/auth/me')).code).toBe('SIGN_IN_REQUIRED')
  })
  it('accepts a recovery code once', async () => {
    const b = new Browser(app, ADMIN)
    await b.send('POST', '/v1/platform/auth/login', { email: staff.email, password: staff.password })
    b.csrf = (await b.send<{ csrf: string }>('GET', '/v1/platform/auth/me')).body.csrf
    expect((await b.send('POST', '/v1/platform/auth/mfa/verify', { code: staff.recoveryCodes[0] })).code).toBe('WRONG_CODE')
  })
  it('limits support staff to support work', async () => {
    const support = (await signInStaff(app, 'support')).browser
    expect((await support.send('GET', '/v1/platform/tenants')).status).toBe(200)
    expect((await support.send('POST', '/v1/platform/tenants', merchant(plan, 'by-support'))).code).toBe('FORBIDDEN')
    expect((await support.send('POST', '/v1/platform/plans', {})).code).toBe('FORBIDDEN')
  })
})

describe('merchant accounts', () => {
  it('goes from creation to a working, empty business', async () => {
    const created = await staff.browser.send<NewCredentials & { id: string }>('POST', '/v1/platform/tenants', merchant(plan, 'first-shop'))
    expect(created.status).toBe(201)
    const b = new Browser(app, DASH)
    expect((await b.send('POST', '/v1/auth/login', { business: 'first-shop', username: 'owner', password: created.body.temporaryPassword })).status).toBe(204)
    b.csrf = (await b.send<TenantMe>('GET', '/v1/auth/me')).body.csrf
    expect((await b.send('GET', '/v1/overview')).code).toBe('PASSWORD_CHANGE_REQUIRED')
    expect((await b.send('POST', '/v1/auth/change-password', { currentPassword: created.body.temporaryPassword, newPassword: 'password123' })).fields).toEqual({ newPassword: 'password_too_common' })
    const owner = await signIn(app, created.body)
    const me = (await owner.send<TenantMe>('GET', '/v1/auth/me')).body
    expect(me.business.state).toBe('trial'); expect(me.user.isOwner).toBe(true)
    expect((await b.send('GET', '/v1/auth/me')).code).toBe('SIGN_IN_REQUIRED') // the earlier session ended with the password change
    expect((await owner.send<TenantOverview>('GET', '/v1/overview')).body).toMatchObject({ employees: 0, products: 0, branches: 1, employeeLimit: 3, storeUrl: 'https://first-shop.platform.test', posUrl: 'https://pos-first-shop.platform.test' })
    expect((await owner.send<Role[]>('GET', '/v1/roles')).body).toHaveLength(7)
    const { rows } = await admin.query(`select password_hash, phone from users where tenant_id = $1`, [created.body.id])
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/); expect(rows[0].phone).toBe('+9647701234567')
  })
  it('has no public registration', async () => {
    for (const url of ['/v1/auth/register', '/v1/register', '/v1/tenants', '/v1/auth/signup']) expect((await new Browser(app, DASH).send('POST', url, {})).status).toBe(404)
    expect((await new Browser(app, ADMIN).send('POST', '/v1/platform/tenants', merchant(plan, 'sneaky'))).code).toBe('SIGN_IN_REQUIRED')
  })
  it('explains taken and reserved addresses', async () => {
    expect((await staff.browser.send('POST', '/v1/platform/tenants', merchant(plan, 'first-shop'))).code).toBe('SLUG_TAKEN')
    expect((await staff.browser.send('POST', '/v1/platform/tenants', merchant(plan, 'admin'))).fields).toEqual({ slug: 'reserved_slug' })
    expect((await staff.browser.send('POST', '/v1/platform/tenants', merchant(plan, 'pos-thing'))).fields).toEqual({ slug: 'invalid_slug' })
  })
  it('suspends at once and keeps the data', async () => {
    const shop = await openShop(app, staff.browser, plan, 'suspend-me')
    expect((await staff.browser.send('POST', `/v1/platform/tenants/${shop.id}/suspend`, { reason: '' })).code).toBe('INVALID_INPUT')
    expect((await staff.browser.send('POST', `/v1/platform/tenants/${shop.id}/suspend`, { reason: 'unpaid invoice' })).status).toBe(204)
    expect((await shop.owner.send('GET', '/v1/auth/me')).code).toBe('SIGN_IN_REQUIRED')
    const again = new Browser(app, DASH)
    expect((await again.send('POST', '/v1/auth/login', { business: 'suspend-me', username: 'owner', password: 'baghdad-tea-garden' })).code).toBe('ACCOUNT_SUSPENDED')
    expect((await again.send('POST', '/v1/auth/login', { business: 'suspend-me', username: 'owner', password: 'wrong' })).code).toBe('WRONG_CREDENTIALS')
    await staff.browser.send('POST', `/v1/platform/tenants/${shop.id}/reactivate`, { reason: 'paid' })
    expect((await again.send('POST', '/v1/auth/login', { business: 'suspend-me', username: 'owner', password: 'baghdad-tea-garden' })).status).toBe(204)
    const audit = (await again.send<AuditPage>('GET', '/v1/audit')).body
    expect(audit.items.map((i) => i.action)).toContain('tenant.suspended') // the merchant can see what the platform did
    expect(audit.brokenAt).toBeNull()
  })
  it('turns read-only after the grace period and back on after renewal, recording a payment once', async () => {
    const shop = await openShop(app, staff.browser, plan, 'expiring')
    const settings = async () => (await shop.owner.send<Settings>('GET', '/v1/settings')).body
    const save = async () => { const s = await settings(); return shop.owner.send('PATCH', '/v1/settings', { ...s, phone: s.phone ?? '' }) }
    await admin.query(`update subscriptions set starts_at = now() - interval '20 days', ends_at = now() - interval '1 day' where tenant_id = $1`, [shop.id])
    expect((await shop.owner.send<TenantMe>('GET', '/v1/auth/me')).body.business.state).toBe('grace')
    expect((await save()).status).toBe(204)
    await admin.query(`update subscriptions set ends_at = now() - interval '4 days' where tenant_id = $1`, [shop.id])
    expect((await save()).code).toBe('READ_ONLY')
    expect((await settings()).nameAr).toBe('متجر expiring')
    const payment = { planId: plan, billingCycle: 'monthly', amount: 25_000, method: 'cash', idempotencyKey: randomUUID() }
    const replies = await Promise.all([1, 2, 3].map(() => staff.browser.send('POST', `/v1/platform/tenants/${shop.id}/renew`, payment)))
    expect(replies.map((r) => r.status)).toEqual([204, 204, 204])
    const detail = (await staff.browser.send<TenantDetail>('GET', `/v1/platform/tenants/${shop.id}`)).body
    expect(detail.payments).toHaveLength(1); expect(detail.state).toBe('active')
    const days = (new Date(detail.subscription!.endsAt).getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(27); expect(days).toBeLessThan(32)
    expect((await save()).status).toBe(204)
  })
  it('lists, searches and totals real merchants', async () => {
    const list = (await staff.browser.send<Page<TenantRow>>('GET', '/v1/platform/tenants?search=first')).body
    expect(list.items.map((i) => i.slug)).toEqual(['first-shop']); expect(list.items[0]!.ownerName).toBe('علي حسن')
    expect((await staff.browser.send<Page<TenantRow>>('GET', '/v1/platform/tenants?search=%25')).body.total).toBe(0) // wildcards are plain text
    const o = (await staff.browser.send<PlatformOverview>('GET', '/v1/platform/overview')).body
    expect(o.monthlyRecurring).toBe(25_000); expect(o.collectedThisMonth).toBe(25_000)
    expect(o.total).toBe(Object.values(o.byState).reduce((x, y) => x + y, 0))
  })
})

describe('one merchant against another', () => {
  let a: { id: string; owner: Browser }, b: { id: string; owner: Browser }, victim: Employee, victimRole: string
  beforeAll(async () => {
    a = await openShop(app, staff.browser, plan, 'shop-a'); b = await openShop(app, staff.browser, plan, 'shop-b')
    victimRole = await roleId(b.owner, 'Cashier')
    await b.owner.send('POST', '/v1/employees', { fullName: 'زينب', username: 'zainab', roleIds: [victimRole] })
    victim = (await b.owner.send<Employee[]>('GET', '/v1/employees')).body.find((e) => e.username === 'zainab')!
  })
  it('cannot see or touch another merchant\'s employees and roles, even with correct ids', async () => {
    expect((await a.owner.send<Employee[]>('GET', '/v1/employees')).body.map((e) => e.id)).not.toContain(victim.id)
    const mine = await roleId(a.owner, 'Cashier')
    expect((await a.owner.send('PATCH', `/v1/employees/${victim.id}`, { fullName: 'مخترق', roleIds: [mine], status: 'disabled' })).code).toBe('NOT_FOUND')
    expect((await a.owner.send('POST', `/v1/employees/${victim.id}/reset-password`)).code).toBe('NOT_FOUND')
    expect((await a.owner.send('POST', `/v1/employees/${victim.id}/sign-out`)).code).toBe('NOT_FOUND')
    expect((await a.owner.send('DELETE', `/v1/roles/${victimRole}`)).code).toBe('NOT_FOUND')
    expect((await a.owner.send('PATCH', `/v1/roles/${victimRole}`, { nameAr: 'xx', nameEn: 'xx', permissions: [] })).code).toBe('NOT_FOUND')
    expect((await a.owner.send('POST', '/v1/employees', { fullName: 'سارق', username: 'thief', roleIds: [victimRole] })).fields).toEqual({ roleIds: 'invalid' })
    expect((await b.owner.send<Employee[]>('GET', '/v1/employees')).body.find((e) => e.id === victim.id)).toEqual(victim)
  })
  it('ignores a merchant id sent by the client', async () => {
    const r = await a.owner.send<Settings>('GET', `/v1/settings?tenantId=${b.id}&tenant_id=${b.id}`, undefined, { 'x-tenant-id': b.id, host: 'shop-b.platform.test' })
    expect(r.body.nameAr).toBe('متجر shop-a')
    await a.owner.send('PATCH', '/v1/settings', { ...r.body, nameAr: 'اسم جديد', phone: '', tenant_id: b.id, tenantId: b.id })
    expect((await b.owner.send<Settings>('GET', '/v1/settings')).body.nameAr).toBe('متجر shop-b')
  })
  it('keeps merchant and platform sessions apart', async () => {
    const mixed = new Browser(app, ADMIN); mixed.cookies.set('platform_session', a.owner.cookies.get('merchant_session')!)
    expect((await mixed.send('GET', '/v1/platform/tenants')).code).toBe('SIGN_IN_REQUIRED')
    const other = new Browser(app, DASH); other.cookies.set('merchant_session', staff.browser.cookies.get('platform_session')!)
    expect((await other.send('GET', '/v1/auth/me')).code).toBe('SIGN_IN_REQUIRED')
  })
})

describe('employees and permissions', () => {
  let owner: Browser, manager: Browser, cashierRole: string, managerRole: string
  const add = async (b: Browser, username: string, roles: string[]) => b.send<NewCredentials>('POST', '/v1/employees', { fullName: `موظف ${username}`, username, roleIds: roles })
  const find = async (username: string) => (await owner.send<Employee[]>('GET', '/v1/employees')).body.find((e) => e.username === username)!
  beforeAll(async () => {
    owner = (await openShop(app, staff.browser, plan, 'team-shop')).owner
    cashierRole = await roleId(owner, 'Cashier'); managerRole = await roleId(owner, 'General manager')
    manager = await signIn(app, (await add(owner, 'manager', [managerRole])).body)
  })
  it('enforces permissions on the server', async () => {
    const cashier = await signIn(app, (await add(owner, 'cashier', [cashierRole])).body)
    for (const [method, url] of [['GET', '/v1/employees'], ['GET', '/v1/audit'], ['POST', '/v1/roles'], ['PATCH', '/v1/settings']] as const) expect((await cashier.send(method, url, method === 'GET' ? undefined : {})).code, url).toBe('FORBIDDEN')
    expect((await cashier.send('GET', '/v1/overview')).status).toBe(200)
  })
  it('stops people granting more than they hold', async () => {
    expect((await manager.send('POST', '/v1/roles', { nameAr: 'دور قوي', nameEn: 'Power', permissions: ['finance.manage'] })).code).toBe('FORBIDDEN')
    const accountant = await roleId(owner, 'Accountant') // includes finance.manage, which the manager lacks
    expect((await add(manager, 'friend', [accountant])).code).toBe('FORBIDDEN')
    expect((await manager.send('PATCH', `/v1/roles/${managerRole}`, { nameAr: 'مدير', nameEn: 'Boss', permissions: ['employees.manage'] })).code).toBe('FORBIDDEN')
    const self = await find('manager'), ownerRow = await find('owner')
    for (const id of [self.id, ownerRow.id]) {
      expect((await manager.send('PATCH', `/v1/employees/${id}`, { fullName: 'xx', roleIds: [managerRole], status: 'active' })).code).toBe('FORBIDDEN')
      expect((await manager.send('POST', `/v1/employees/${id}/reset-password`)).code).toBe('FORBIDDEN')
    }
  })
  it('applies role changes and disabling immediately', async () => {
    const e = await find('cashier'), session = new Browser(app, DASH)
    await session.send('POST', '/v1/auth/login', { business: 'team-shop', username: 'cashier', password: 'baghdad-tea-garden' })
    await owner.send('PATCH', `/v1/roles/${cashierRole}`, { nameAr: 'كاشير', nameEn: 'Cashier', permissions: ['employees.view'] })
    expect((await session.send('GET', '/v1/employees')).status).toBe(200)
    await owner.send('PATCH', `/v1/employees/${e.id}`, { fullName: e.fullName, roleIds: [cashierRole], status: 'disabled' })
    expect((await session.send('GET', '/v1/employees')).code).toBe('SIGN_IN_REQUIRED')
    expect((await session.send('POST', '/v1/auth/login', { business: 'team-shop', username: 'cashier', password: 'baghdad-tea-garden' })).code).toBe('ACCOUNT_DISABLED')
  })
  it('holds the plan limit when requests race', async () => {
    const results = await Promise.all(['e1', 'e2', 'e3', 'e4', 'e5'].map((u) => add(owner, `${u}x`, [cashierRole])))
    expect(results.filter((r) => r.status === 201)).toHaveLength(2) // limit 3, one place already used by the manager
    expect(new Set(results.filter((r) => r.status !== 201).map((r) => r.code))).toEqual(new Set(['EMPLOYEE_LIMIT']))
  })
  it('refuses to overwrite someone else\'s newer settings', async () => {
    const s = (await owner.send<Settings>('GET', '/v1/settings')).body
    expect((await manager.send('PATCH', '/v1/settings', { ...s, phone: '', nameAr: 'أول' })).status).toBe(204)
    expect((await owner.send('PATCH', '/v1/settings', { ...s, phone: '', nameAr: 'ثاني' })).code).toBe('STALE')
  })
  it('never writes passwords to the audit log', async () => {
    const { rows } = await admin.query(`select count(*)::int as n from audit_logs where concat(before, after, reason) ~* 'argon2|temporaryPassword|baghdad-tea'`)
    expect(rows[0].n).toBe(0)
  })
})

describe('request forgery and guessing', () => {
  it('needs the right origin and the session\'s own token', async () => {
    const { owner } = await openShop(app, staff.browser, plan, 'csrf-shop')
    const body = { nameAr: 'دور', nameEn: 'Role', permissions: [] }
    expect((await owner.send('POST', '/v1/roles', body, { origin: 'https://evil.example' })).code).toBe('BAD_ORIGIN')
    expect((await owner.send('POST', '/v1/roles', body, { origin: ADMIN })).code).toBe('BAD_ORIGIN')
    const noOrigin = new Browser(app, null); noOrigin.cookies = owner.cookies; noOrigin.csrf = owner.csrf
    expect((await noOrigin.send('POST', '/v1/roles', body)).code).toBe('BAD_ORIGIN')
    expect((await owner.send('POST', '/v1/roles', body, { 'x-csrf-token': staff.browser.csrf })).code).toBe('BAD_CSRF')
    expect((await owner.send('POST', '/v1/roles', body)).status).toBe(201)
  })
  it('slows down guessing without locking the owner out from elsewhere', async () => {
    await openShop(app, staff.browser, plan, 'guess-shop')
    const guess = (b: Browser, password: string) => b.send('POST', '/v1/auth/login', { business: 'guess-shop', username: 'owner', password })
    const attacker = new Browser(app, DASH, '203.0.113.9')
    const codes = []
    for (let i = 0; i < 10; i++) codes.push((await guess(attacker, `wrong-${i}`)).code)
    expect(codes.slice(0, 8).every((c) => c === 'WRONG_CREDENTIALS')).toBe(true)
    const blocked = await guess(attacker, 'baghdad-tea-garden')
    expect(blocked.code).toBe('TOO_MANY_ATTEMPTS'); expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0)
    expect((await guess(new Browser(app, DASH, '198.51.100.4'), 'baghdad-tea-garden')).status).toBe(204)
  })
  it('cannot dodge the limit by inventing X-Forwarded-For addresses', async () => {
    const codes = []
    for (let i = 0; i < 10; i++) codes.push((await new Browser(app, DASH, `1.2.3.${i}, 203.0.113.50`).send('POST', '/v1/auth/login', { business: 'guess-shop', username: 'owner', password: 'nope' })).code)
    expect(codes.at(-1)).toBe('TOO_MANY_ATTEMPTS')
  })
  it('answers the same for unknown businesses, unknown users and wrong passwords', async () => {
    for (const [business, username] of [['no-such-shop', 'owner'], ['guess-shop', 'nobody'], ['guess-shop', 'owner']]) {
      const r = await new Browser(app, DASH, '198.51.100.77').send('POST', '/v1/auth/login', { business, username, password: 'nope' })
      expect([r.status, r.code]).toEqual([401, 'WRONG_CREDENTIALS'])
    }
  })
  it('hides internals in errors', async () => {
    const r = await staff.browser.send('GET', '/v1/platform/tenants/not-a-uuid')
    expect(r.code).toBe('INVALID_INPUT'); expect(JSON.stringify(r.body)).not.toMatch(/select|stack|node_modules/i)
    expect(r.headers['x-request-id']).toBeTruthy(); expect(r.headers['cache-control']).toBe('no-store')
  })
})
