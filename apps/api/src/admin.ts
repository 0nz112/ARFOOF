import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ALL_PERMISSIONS, PERMISSIONS } from '@rufuf/shared';
import { createSign } from 'node:crypto';
import { z } from 'zod';
import { Db, emit, Tx } from './db';
import { Api, AppError, audit, bad, C, Ctx, forbidden, notFound, page, zId, zMoney, zName, zText } from './http';
import { hashPassword, OrgService, purgeOrg, zLogin, zNewStore, zPassword } from './auth';
import { getSettings } from './stock';

const zPerm = z.enum(ALL_PERMISSIONS as [string, ...string[]]);
const zUser = z.object({ name: zName, login: zLogin, phone: zText(30), roleId: zId, branchId: zId.nullish(), isActive: z.boolean().default(true), password: zPassword.optional(), overrides: z.array(z.object({ permissionKey: zPerm, allow: z.boolean() })).max(60).default([]) });
const zRole = z.object({ nameAr: zName, nameEn: zText(100), permissions: z.array(zPerm).max(60) });
const zHex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const zTz = z.string().max(60).refine((t) => { try { new Intl.DateTimeFormat('en', { timeZone: t }); return true; } catch { return false; } });
const zUrl = z.string().trim().max(300).refine((u) => !u || /^https?:\/\//i.test(u)).default('');
export const zSettings = z.object({
  name: zName, nameEn: zText(200), slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])$/), customDomain: z.string().trim().toLowerCase().regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/).nullish().or(z.literal('')),
  logoId: zId.nullish(), primaryColor: zHex, tagColor: zHex, currency: z.string().trim().min(2).max(5), currencyLabelAr: z.string().trim().min(1).max(12), currencyLabelEn: z.string().trim().min(1).max(12), decimals: z.coerce.number().int().min(0).max(2), cashRounding: zMoney, locale: z.enum(['ar', 'en']), timezone: zTz,
  phone: zText(30), whatsapp: zText(30), email: zText(120), address: zText(300), social: z.object({ facebook: zUrl, instagram: zUrl, tiktok: zUrl, telegram: zUrl }).partial(), tagline: zText(200), about: zText(3000), returnPolicy: zText(1000),
  receiptWidth: z.enum(['58', '80']), receiptShowQr: z.boolean(), receiptShowLogo: z.boolean(), printMode: z.enum(['browser', 'qz']), printerName: zText(200), labelPrinterName: zText(200), autoPrint: z.boolean(),
  storefrontEnabled: z.boolean(), showStockQty: z.boolean(), hideOutOfStock: z.boolean(), reservationMinutes: z.coerce.number().int().min(5).max(43200), minOrder: zMoney, pickupEnabled: z.boolean(),
  offlineEnabled: z.boolean(), offlineMaxPercent: z.coerce.number().int().min(0).max(100), maxDiscountPercent: z.coerce.number().int().min(0).max(100), loyaltyEnabled: z.boolean(), loyaltySpendPerPoint: z.coerce.number().positive().max(1e9), loyaltyPointValue: zMoney,
});

@Controller()
export class AdminController {
  constructor(private db: Db) {}

  // ————— المستخدمون والأدوار —————
  @Api('users.manage', 'المستخدمون') @Get('users')
  users(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => tx.user.findMany({ orderBy: { id: 'asc' }, select: { id: true, name: true, login: true, phone: true, isActive: true, branchId: true, roleId: true, lastLoginAt: true, role: { select: { key: true, nameAr: true, nameEn: true } }, overrides: { select: { permissionKey: true, allow: true } } } })); }
  /** لا أحد يمنح صلاحية لا يملكها هو، ولا يعدّل من هو أعلى منه */
  private async guardGrant(tx: Tx, c: Ctx, roleId: string, overrides: { permissionKey: string; allow: boolean }[]) {
    const role = await tx.role.findUnique({ where: { id: roleId }, include: { permissions: true } }); if (!role) throw notFound();
    const grants = [...role.permissions.map((p) => p.permissionKey), ...overrides.filter((o) => o.allow).map((o) => o.permissionKey)];
    if (role.key === 'owner' && c.roleKey !== 'owner') throw forbidden();
    if (grants.some((g) => !c.perms.has(g))) throw forbidden('لا يمكنك منح صلاحية لا تملكها', 'You cannot grant a permission you do not have');
    return role;
  }
  private async lastOwner(tx: Tx, id: string) { return !(await tx.user.count({ where: { id: { not: id }, isActive: true, role: { key: 'owner' } } })); }
  @Api('users.manage', 'إضافة مستخدم', zUser) @Post('users')
  addUser(@C() c: Ctx, @Body() d: z.infer<typeof zUser>) {
    if (!d.password) throw bad('PASSWORD', 'أدخل كلمة مرور من 8 أحرف على الأقل', 'Enter a password of at least 8 characters');
    return this.db.tenant(c.orgId, async (tx) => {
      await this.guardGrant(tx, c, d.roleId, d.overrides);
      if (d.branchId && !(await tx.branch.findUnique({ where: { id: d.branchId } }))) throw notFound();
      const u = await tx.user.create({ data: { name: d.name, login: d.login, phone: d.phone, roleId: d.roleId, branchId: d.branchId || null, isActive: d.isActive, passwordHash: await hashPassword(d.password!), overrides: { create: d.overrides } } });
      await audit(tx, c, 'user.create', 'user', u.id, { login: u.login }); return { id: u.id };
    }).catch((e) => { if (e?.code === 'P2002') throw new AppError('LOGIN_TAKEN', 409, 'اسم الدخول مستخدم', 'This login is already in use'); throw e; });
  }
  @Api('users.manage', 'تعديل مستخدم وصلاحياته', zUser) @Put('users/:id')
  async setUser(@C() c: Ctx, @Param('id') id: string, @Body() d: z.infer<typeof zUser>) {
    await this.db.tenant(c.orgId, async (tx) => {
      const old = await tx.user.findUnique({ where: { id }, include: { role: true, overrides: true } }); if (!old) throw notFound();
      if (old.role.key === 'owner' && c.roleKey !== 'owner') throw forbidden();
      const role = await this.guardGrant(tx, c, d.roleId, d.overrides);
      if (old.role.key === 'owner' && (role.key !== 'owner' || !d.isActive) && (await this.lastOwner(tx, id))) throw bad('LAST_OWNER', 'يجب أن يبقى مالك واحد فعال على الأقل', 'At least one active owner must remain');
      if (d.branchId && !(await tx.branch.findUnique({ where: { id: d.branchId } }))) throw notFound();
      await tx.userPermission.deleteMany({ where: { userId: id } });
      await tx.user.update({ where: { id }, data: { name: d.name, login: d.login, phone: d.phone, roleId: d.roleId, branchId: d.branchId || null, isActive: d.isActive, overrides: { create: d.overrides }, ...(d.password ? { passwordHash: await hashPassword(d.password), failedLogins: 0, lockedUntil: null } : {}) } });
      await audit(tx, c, 'user.update', 'user', id, { login: d.login, role: role.key, isActive: d.isActive, passwordChanged: !!d.password, overrides: d.overrides });
    });
    // تغيير كلمة المرور أو الإيقاف ينهي جلساته فوراً
    if (d.password || !d.isActive) await this.db.client.session.deleteMany({ where: { userId: id, id: { not: c.sessionId } } });
    return { ok: true };
  }
  @Api('users.manage', 'الأدوار وقائمة الصلاحيات') @Get('roles')
  roles(@C() c: Ctx) { return this.db.tenant(c.orgId, async (tx) => ({ permissions: Object.entries(PERMISSIONS).map(([key, [group, nameAr, nameEn]]) => ({ key, group, nameAr, nameEn })), roles: (await tx.role.findMany({ orderBy: { id: 'asc' }, include: { permissions: true, _count: { select: { users: true } } } })).map((r) => ({ id: r.id, key: r.key, nameAr: r.nameAr, nameEn: r.nameEn, isSystem: r.isSystem, users: r._count.users, permissions: r.permissions.map((p) => p.permissionKey) })) })); }
  @Api('users.manage', 'إضافة دور مخصص', zRole) @Post('roles')
  addRole(@C() c: Ctx, @Body() d: any) { return this.db.tenant(c.orgId, async (tx) => { if (d.permissions.some((p: string) => !c.perms.has(p))) throw forbidden(); const r = await tx.role.create({ data: { key: 'custom_' + Date.now().toString(36), nameAr: d.nameAr, nameEn: d.nameEn || d.nameAr, permissions: { create: d.permissions.map((permissionKey: string) => ({ permissionKey })) } } }); await audit(tx, c, 'role.create', 'role', r.id, d); return r; }); }
  @Api('users.manage', 'تعديل صلاحيات دور', zRole) @Put('roles/:id')
  setRole(@C() c: Ctx, @Param('id') id: string, @Body() d: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const r = await tx.role.findUnique({ where: { id } }); if (!r) throw notFound();
      if (r.key === 'owner') throw bad('OWNER_ROLE', 'دور المالك ثابت', 'The owner role is fixed');
      if (d.permissions.some((p: string) => !c.perms.has(p))) throw forbidden();
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.role.update({ where: { id }, data: { nameAr: d.nameAr, nameEn: d.nameEn || d.nameAr, permissions: { create: d.permissions.map((permissionKey: string) => ({ permissionKey })) } } });
      await audit(tx, c, 'role.update', 'role', id, d); return { ok: true };
    });
  }
  @Api('users.manage', 'حذف دور مخصص') @Delete('roles/:id')
  delRole(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, async (tx) => { const r = await tx.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } }); if (!r) throw notFound(); if (r.isSystem || r._count.users) throw bad('ROLE_USED', 'لا يمكن حذف دور أساسي أو دور مرتبط بمستخدمين', 'Cannot delete a built-in role or one with users'); await tx.role.delete({ where: { id } }); return { ok: true }; }); }

  // ————— الفروع والمخازن —————
  @Api('auth', 'الفروع والمخازن') @Get('branches')
  branches(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => tx.branch.findMany({ include: { warehouses: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } })); }
  @Api('settings.manage', 'إضافة فرع مع مخزنه', z.object({ name: zName, phone: zText(30), address: zText(300) })) @Post('branches')
  addBranch(@C() c: Ctx, @Body() d: any) { return this.db.tenant(c.orgId, async (tx) => { const b = await tx.branch.create({ data: { ...d, warehouses: { create: { name: `مخزن ${d.name}`, isDefault: true } } }, include: { warehouses: true } }); await audit(tx, c, 'branch.create', 'branch', b.id, { name: b.name }); return b; }); }
  @Api('settings.manage', 'تعديل فرع', z.object({ name: zName, phone: zText(30), address: zText(300), isActive: z.boolean().default(true) })) @Put('branches/:id')
  setBranch(@C() c: Ctx, @Param('id') id: string, @Body() d: any) { return this.db.tenant(c.orgId, async (tx) => { if (!d.isActive && !(await tx.branch.count({ where: { isActive: true, id: { not: id } } }))) throw bad('LAST_BRANCH', 'يجب أن يبقى فرع فعال', 'At least one branch must stay active'); return tx.branch.update({ where: { id }, data: d }); }); }
  @Api('settings.manage', 'إضافة مخزن', z.object({ branchId: zId, name: zName })) @Post('warehouses')
  addWarehouse(@C() c: Ctx, @Body() d: any) { return this.db.tenant(c.orgId, async (tx) => { if (!(await tx.branch.findUnique({ where: { id: d.branchId } }))) throw notFound(); return tx.warehouse.create({ data: d }); }); }
  @Api('settings.manage', 'تعديل مخزن أو جعله مصدر المتجر الإلكتروني أو الافتراضي للفرع', z.object({ name: zName, isActive: z.boolean().default(true), isDefault: z.boolean().optional(), sellsOnline: z.boolean().optional() })) @Put('warehouses/:id')
  setWarehouse(@C() c: Ctx, @Param('id') id: string, @Body() d: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const w = await tx.warehouse.findUnique({ where: { id } }); if (!w) throw notFound();
      if (!d.isActive && (w.isDefault || w.sellsOnline)) throw bad('WAREHOUSE_USED', 'هذا المخزن افتراضي أو مرتبط بالمتجر الإلكتروني، عيّن بديلاً أولاً', 'This warehouse is a default or feeds the online store. Assign another first');
      if (d.isDefault) await tx.warehouse.updateMany({ where: { branchId: w.branchId }, data: { isDefault: false } });
      if (d.sellsOnline) await tx.warehouse.updateMany({ data: { sellsOnline: false } });
      const r = await tx.warehouse.update({ where: { id }, data: { name: d.name, isActive: d.isActive, ...(d.isDefault ? { isDefault: true } : {}), ...(d.sellsOnline ? { sellsOnline: true } : {}) } });
      await emit(tx, c.orgId, 'catalog', {}); return r;
    });
  }

  // ————— الإعدادات —————
  @Api('auth', 'إعدادات المتجر') @Get('settings')
  settings(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => getSettings(tx)); }
  @Api('settings.manage', 'حفظ إعدادات المتجر والهوية والطباعة', zSettings) @Put('settings')
  saveSettings(@C() c: Ctx, @Body() d: z.infer<typeof zSettings>) {
    return this.db.tenant(c.orgId, async (tx) => {
      const { store } = await getSettings(tx); const { name, nameEn, slug, customDomain, ...s } = d;
      if (s.logoId && !(await tx.fileAsset.findUnique({ where: { id: s.logoId } }))) throw notFound();
      await tx.store.update({ where: { id: store.id }, data: { name, nameEn, slug, customDomain: customDomain || null } });
      await tx.storeSettings.update({ where: { storeId: store.id }, data: { ...s, logoId: s.logoId || null } });
      await audit(tx, c, 'settings.update', 'store', store.id, { name, slug, customDomain }); await emit(tx, c.orgId, 'settings', {});
      return getSettings(tx);
    });
  }
  @Api('auth', 'أجور التوصيل حسب المحافظة والمنطقة') @Get('zones')
  zones(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => tx.deliveryZone.findMany({ orderBy: [{ governorate: 'asc' }, { area: 'asc' }] })); }
  @Api('settings.manage', 'إضافة أو تعديل أجرة توصيل', z.object({ governorate: zName, area: zText(100), fee: zMoney, isActive: z.boolean().default(true) })) @Post('zones')
  saveZone(@C() c: Ctx, @Body() d: any) { return this.db.tenant(c.orgId, (tx) => tx.deliveryZone.upsert({ where: { orgId_governorate_area: { orgId: c.orgId, governorate: d.governorate, area: d.area } }, create: d, update: { fee: d.fee, isActive: d.isActive } })); }
  @Api('settings.manage', 'حذف منطقة توصيل') @Delete('zones/:id')
  delZone(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, (tx) => tx.deliveryZone.delete({ where: { id } })); }
  @Api('settings.manage', 'حذف المنتجات التجريبية. ما له فواتير يُؤرشف') @Delete('demo')
  clearDemo(@C() c: Ctx) {
    return this.db.tenant(c.orgId, async (tx) => {
      const ps = await tx.product.findMany({ where: { isDemo: true }, include: { variants: true } }); let deleted = 0, archived = 0;
      for (const p of ps) { if (await tx.saleItem.count({ where: { variantId: { in: p.variants.map((v) => v.id) } } }) || await tx.orderItem.count({ where: { variantId: { in: p.variants.map((v) => v.id) } } })) { await tx.product.update({ where: { id: p.id }, data: { status: 'ARCHIVED', isOnline: false, isDemo: false } }); archived++; } else { await tx.product.delete({ where: { id: p.id } }); deleted++; } }
      await audit(tx, c, 'demo.clear', 'product', '', { deleted, archived }); await emit(tx, c.orgId, 'catalog', {}); return { deleted, archived };
    });
  }

  // ————— توقيع QZ Tray: يلغي نافذة الإذن المتكررة. المفتاح الخاص يبقى في الخادم —————
  @Api('auth', 'شهادة QZ Tray إن وُجدت') @Get('qz/certificate')
  qzCert() { return { certificate: process.env.QZ_CERTIFICATE?.replace(/\\n/g, '\n') ?? null }; }
  @Api(['pos.use', 'products.view', 'settings.manage'], 'توقيع طلب طباعة لـ QZ Tray', z.object({ request: z.string().min(1).max(10000) })) @Post('qz/sign')
  qzSign(@Body() d: { request: string }) { const key = process.env.QZ_PRIVATE_KEY?.replace(/\\n/g, '\n'); if (!key) throw notFound('لم يُضبط مفتاح QZ', 'QZ key is not configured'); return { signature: createSign('SHA512').update(d.request).sign(key, 'base64') }; }

  // ————— الإشعارات والسجلات —————
  @Api('auth', 'الإشعارات حسب صلاحيات المستخدم') @Get('notifications')
  notifications(@C() c: Ctx) { return this.db.tenant(c.orgId, async (tx) => { const where = { permission: { in: ['', ...c.perms] } }; return { unread: await tx.notification.count({ where: { ...where, readAt: null } }), items: await tx.notification.findMany({ where, orderBy: { id: 'desc' }, take: 40 }) }; }); }
  @Api('auth', 'تعليم الإشعارات كمقروءة') @Post('notifications/read')
  read(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => tx.notification.updateMany({ where: { permission: { in: ['', ...c.perms] }, readAt: null }, data: { readAt: new Date() } })); }
  @Api('audit.view', 'سجل العمليات الحساسة. action, user') @Get('audit')
  audit(@C() c: Ctx, @Query() q: any) { return this.db.tenant(c.orgId, async (tx) => { const where = { ...(q.action ? { action: { startsWith: q.action } } : {}), ...(q.user ? { userId: q.user } : {}) }; return { total: await tx.auditLog.count({ where }), items: await tx.auditLog.findMany({ where, orderBy: { id: 'desc' }, ...page(q) }) }; }); }
  @Api('orders.view', 'رسائل صفحة التواصل') @Get('messages')
  messages(@C() c: Ctx, @Query() q: any) { return this.db.tenant(c.orgId, async (tx) => ({ total: await tx.contactMessage.count(), items: await tx.contactMessage.findMany({ orderBy: { id: 'desc' }, ...page(q) }) })); }
}

/** إدارة المنصة: متاجر متعددة مستقلة */
@Controller('platform')
export class PlatformController {
  constructor(private db: Db, private orgs: OrgService) {}
  @Api('super', 'كل المتاجر على المنصة') @Get('orgs')
  async list() { return (await this.db.client.organization.findMany({ orderBy: { createdAt: 'desc' }, include: { stores: { select: { slug: true, customDomain: true } }, _count: { select: { users: true } } } })).map((o) => ({ ...o, slug: o.stores[0]?.slug ?? o.slug })); }
  @Api('super', 'إنشاء متجر جديد بمالكه', zNewStore) @Post('orgs')
  async create(@Body() d: z.infer<typeof zNewStore>) { return { id: await this.orgs.create(d) }; }
  @Api('super', 'إيقاف أو تفعيل متجر أو تغيير باقته', z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']).optional(), plan: z.string().trim().max(50).optional(), planExpiresAt: z.coerce.date().nullish() })) @Put('orgs/:id')
  update(@Param('id') id: string, @Body() d: any) { return this.db.client.organization.update({ where: { id }, data: d }); }
  @Api('super', 'حذف متجر وكل بياناته نهائياً. confirm = رابط المتجر', z.object({ confirm: z.string() })) @Delete('orgs/:id')
  async remove(@Param('id') id: string, @Body() d: { confirm: string }) { const o = await this.db.client.organization.findUnique({ where: { id } }); if (!o) throw notFound(); if (o.slug !== d.confirm) throw bad('CONFIRM', 'اكتب رابط المتجر للتأكيد', 'Type the store link to confirm'); await purgeOrg(this.db, id); return { ok: true }; }
}
