import { Body, Controller, Get, Injectable, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { hash, verify } from '@node-rs/argon2';
import { ALL_PERMISSIONS, PERMISSIONS, ROLES, GOVERNORATES, normalizeIraqiPhone } from '@rufuf/shared';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { Db, Tx } from './db';
import { Api, AppError, bad, C, clientIp, COOKIE, Ctx, hashToken, zName } from './http';
import { DemoSeeder } from './demo';

const zPassword = z.string().min(8).max(200);
const zLogin = z.string().trim().toLowerCase().min(3).max(120).regex(/^[a-z0-9@._+-]+$/);
export const zNewStore = z.object({
  storeName: zName, storeNameEn: z.string().trim().max(200).default(''),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])$/),
  phone: z.string().trim().max(30).default(''), ownerName: zName, login: zLogin, password: zPassword, demo: z.boolean().default(false),
});
const zSetup = zNewStore.extend({ setupCode: z.string().max(200).default('') });
const HOURS = Number(process.env.SESSION_HOURS ?? 72);
let dummyHash: Promise<string> | null = null;
export const hashPassword = (p: string) => hash(p, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
export { zPassword, zLogin };

@Injectable()
export class OrgService {
  constructor(private db: Db, private demo: DemoSeeder) {}
  /** ينشئ متجراً مستقلاً بأدواره وفرعه ومخزنه ومالكه */
  async create(d: z.infer<typeof zNewStore>): Promise<string> {
    const passwordHash = await hashPassword(d.password);
    const taken = await this.db.client.user.findUnique({ where: { login: d.login } });
    if (taken) throw new AppError('LOGIN_TAKEN', 409, 'اسم الدخول مستخدم', 'This login is already in use');
    if (await this.db.client.store.findUnique({ where: { slug: d.slug } })) throw new AppError('SLUG_TAKEN', 409, 'رابط المتجر مستخدم', 'This store link is already in use');
    await syncPermissions(this.db);
    const org = await this.db.client.organization.create({ data: { name: d.storeName, slug: d.slug } });
    try {
      await this.db.tenant(org.id, (tx) => this.fill(tx, d, passwordHash));
      if (d.demo) await this.demo.run(org.id);
    } catch (e) { await purgeOrg(this.db, org.id); throw e; }
    return org.id;
  }
  private async fill(tx: Tx, d: z.infer<typeof zNewStore>, passwordHash: string) {
    const phone = normalizeIraqiPhone(d.phone) ?? d.phone;
    await tx.store.create({ data: { name: d.storeName, nameEn: d.storeNameEn, slug: d.slug, settings: { create: { phone, whatsapp: phone } } } });
    let ownerRole = '';
    for (const r of ROLES) {
      const role = await tx.role.create({ data: { key: r.key, nameAr: r.nameAr, nameEn: r.nameEn, isSystem: true, permissions: { create: r.permissions.map((permissionKey) => ({ permissionKey })) } } });
      if (r.key === 'owner') ownerRole = role.id;
    }
    const branch = await tx.branch.create({ data: { name: 'الفرع الرئيسي', warehouses: { create: { name: 'مخزن المحل', isDefault: true, sellsOnline: true } } } });
    await tx.deliveryZone.createMany({ data: GOVERNORATES.map((g) => ({ governorate: g, fee: g === 'بغداد' ? 5000 : 8000 })) });
    await tx.user.create({ data: { name: d.ownerName, login: d.login, passwordHash, roleId: ownerRole, branchId: branch.id, phone } });
  }
}

export async function syncPermissions(db: Db) {
  for (const [key, [group, nameAr, nameEn]] of Object.entries(PERMISSIONS)) await db.client.permission.upsert({ where: { key }, create: { key, group, nameAr, nameEn }, update: { group, nameAr, nameEn } });
  await db.client.permission.deleteMany({ where: { key: { notIn: ALL_PERMISSIONS } } });
}
export async function ensureSuperAdmin(db: Db) {
  const login = process.env.SUPER_ADMIN_LOGIN?.toLowerCase(), password = process.env.SUPER_ADMIN_PASSWORD;
  if (!login || !password || (await db.client.user.findUnique({ where: { login } }))) return;
  if (password.length < 12) throw new Error('SUPER_ADMIN_PASSWORD must be at least 12 characters');
  let role = await db.client.role.findFirst({ where: { orgId: null, key: 'super_admin' } });
  role ??= await db.client.role.create({ data: { orgId: null, key: 'super_admin', nameAr: 'مدير المنصة', nameEn: 'Super Admin', isSystem: true } });
  await db.client.user.create({ data: { orgId: null, name: 'Super Admin', login, passwordHash: await hashPassword(password), roleId: role.id } });
}
/** حذف متجر كامل مع كل بياناته. يعمل بصلاحية المالك فقط */
export async function purgeOrg(db: Db, orgId: string) {
  const t = await db.client.$queryRaw<{ table_name: string }[]>`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'orgId'`;
  await db.client.$transaction(async (tx) => {
    let left = t.map((x) => x.table_name);
    // نعيد المحاولة حسب ترتيب المفاتيح الأجنبية
    for (let i = 0; left.length && i < 15; i++) {
      const next: string[] = [];
      for (const n of left) {
        await tx.$executeRawUnsafe('SAVEPOINT s');
        try { await tx.$executeRawUnsafe(`DELETE FROM "${n}" WHERE "orgId" = $1`, orgId); await tx.$executeRawUnsafe('RELEASE SAVEPOINT s'); }
        catch { await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT s'); next.push(n); }
      }
      left = next;
    }
    await tx.organization.delete({ where: { id: orgId } });
  }, { timeout: 120000 });
}

@Controller('auth')
export class AuthController {
  constructor(private db: Db, private orgs: OrgService) {}

  private async startSession(req: Request, res: Response, userId: string) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + HOURS * 3600_000);
    await this.db.client.session.create({ data: { id: hashToken(token), userId, ip: clientIp(req), userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300), expiresAt } });
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', expires: expiresAt });
  }

  @Api('public', 'هل يحتاج النظام إلى الإعداد الأول؟') @Get('status')
  async status() { return { needsSetup: (await this.db.client.organization.count()) === 0, needsCode: !!process.env.SETUP_CODE }; }

  @Api('public', 'الإعداد الأول: إنشاء المتجر وحساب المالك (مرة واحدة)', zSetup)
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('setup')
  async setup(@Body() d: z.infer<typeof zSetup>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (await this.db.client.organization.count()) throw new AppError('SETUP_DONE', 409, 'تم إعداد النظام مسبقاً', 'The system is already set up');
    if (process.env.SETUP_CODE && d.setupCode !== process.env.SETUP_CODE) throw new AppError('SETUP_CODE', 403, 'رمز الإعداد غير صحيح', 'Wrong setup code');
    await this.orgs.create(d);
    const u = await this.db.client.user.findUniqueOrThrow({ where: { login: d.login } });
    await this.startSession(req, res, u.id);
    return { ok: true };
  }

  @Api('public', 'تسجيل الدخول', z.object({ login: z.string().trim().toLowerCase().min(1).max(120), password: z.string().min(1).max(200) }))
  @Throttle({ default: { limit: Number(process.env.LOGIN_RATE ?? 10), ttl: 60_000 } }) @Post('login')
  async login(@Body() d: { login: string; password: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = await this.db.client.user.findUnique({ where: { login: d.login }, include: { org: true } });
    const wrong = new AppError('BAD_LOGIN', 401, 'اسم الدخول أو كلمة المرور غير صحيحة', 'Wrong login or password');
    if (!u) { await verify(await (dummyHash ??= hashPassword('timing-equalizer')), d.password); throw wrong; }
    if (u.lockedUntil && u.lockedUntil > new Date()) throw new AppError('LOCKED', 423, 'الحساب مقفل مؤقتاً لكثرة المحاولات، حاول بعد 15 دقيقة', 'Account locked after too many attempts. Try again in 15 minutes');
    if (!(await verify(u.passwordHash, d.password))) {
      const f = u.failedLogins + 1;
      await this.db.client.user.update({ where: { id: u.id }, data: f >= 8 ? { failedLogins: 0, lockedUntil: new Date(Date.now() + 15 * 60_000) } : { failedLogins: f } });
      if (u.orgId) await this.db.client.auditLog.create({ data: { orgId: u.orgId, userId: u.id, userName: u.name, action: 'auth.failed', ip: clientIp(req) } });
      throw wrong;
    }
    if (!u.isActive) throw new AppError('INACTIVE', 403, 'الحساب موقوف، راجع مدير المتجر', 'This account is disabled. Contact the store manager');
    if (u.org && u.org.status !== 'ACTIVE') throw new AppError('ORG_SUSPENDED', 403, 'المتجر موقوف', 'This store is suspended');
    await this.db.client.user.update({ where: { id: u.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    if (u.orgId) await this.db.client.auditLog.create({ data: { orgId: u.orgId, userId: u.id, userName: u.name, action: 'auth.login', ip: clientIp(req) } });
    await this.startSession(req, res, u.id);
    return { ok: true };
  }

  @Api('auth', 'تسجيل الخروج') @Post('logout')
  async logout(@C() c: Ctx, @Res({ passthrough: true }) res: Response) {
    await this.db.client.session.deleteMany({ where: { id: c.sessionId } });
    res.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  }

  @Api('auth', 'المستخدم الحالي وصلاحياته وإعدادات المتجر') @Get('me')
  async me(@C() c: Ctx) {
    const base = { id: c.userId, name: c.userName, role: c.roleKey, isSuper: c.isSuper, permissions: [...c.perms], branchId: c.branchId, orgId: c.orgId };
    if (c.isSuper) return { user: base, store: null, branches: [] };
    return this.db.tenant(c.orgId, async (tx) => {
      const store = await tx.store.findFirst({ where: { isPrimary: true }, include: { settings: true } });
      const branches = await tx.branch.findMany({ where: { isActive: true }, include: { warehouses: { where: { isActive: true } } }, orderBy: { id: 'asc' } });
      return { user: base, store, branches };
    });
  }

  @Api('auth', 'تغيير كلمة المرور', z.object({ current: z.string().max(200), next: zPassword })) @Post('password')
  async password(@C() c: Ctx, @Body() d: { current: string; next: string }) {
    const u = await this.db.client.user.findUniqueOrThrow({ where: { id: c.userId } });
    if (!(await verify(u.passwordHash, d.current))) throw bad('BAD_PASSWORD', 'كلمة المرور الحالية غير صحيحة', 'Current password is wrong');
    await this.db.client.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(d.next) } });
    await this.db.client.session.deleteMany({ where: { userId: u.id, id: { not: c.sessionId } } });
    return { ok: true };
  }
}
