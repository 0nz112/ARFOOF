import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { D, effectivePrice, GOVERNORATES, normalizeIraqiPhone } from '@rufuf/shared';
import type { Request } from 'express';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { CatalogService, productInclude } from './catalog';
import { Db, emit, nextNumber, pad, Prisma, Tx } from './db';
import { Api, AppError, bad, notFound, page, zId, zQty, zText } from './http';
import { couponAmount, useCoupon } from './sales';
import { afterStockChange, getSettings, itemName, notify, reserve, variantLabel } from './stock';

/** طرق الدفع على المتجر. لإضافة بوابة: أضف عنصراً ينفذ start() ويعيد رابط الدفع، ثم أكد الدفع من webhook الخاص بها */
export interface PaymentGateway { key: 'COD'; nameAr: string; nameEn: string; start?(order: { id: string; number: string; total: number }): Promise<{ redirectUrl: string }> }
export const GATEWAYS: PaymentGateway[] = [{ key: 'COD', nameAr: 'الدفع عند الاستلام', nameEn: 'Cash on delivery' }];

const zLines = z.array(z.object({ variantId: zId, qty: zQty })).min(1).max(100);
const zQuote = z.object({ items: zLines, governorate: zText(60), city: zText(100), fulfillment: z.enum(['DELIVERY', 'PICKUP']).default('DELIVERY'), coupon: z.string().trim().max(40).nullish(), phone: zText(30) });
const zOrder = zQuote.extend({
  idempotencyKey: z.string().min(8).max(80), customerName: z.string().trim().min(3).max(120), phone: z.string().trim().min(5).max(30),
  address: zText(300), landmark: zText(200), note: zText(500), paymentMethod: z.enum(['COD']).default('COD'),
});

@Controller('shop')
export class StorefrontController {
  private slugs = new Map<string, { orgId: string; at: number }>();
  constructor(private db: Db, private catalog: CatalogService) {}

  private async org(slug: string): Promise<string> {
    const hit = this.slugs.get(slug); if (hit && Date.now() - hit.at < 30_000) return hit.orgId;
    const s = await this.db.client.store.findUnique({ where: { slug }, include: { org: true, settings: true } });
    if (!s || s.org.status !== 'ACTIVE' || !s.settings?.storefrontEnabled) throw notFound('المتجر غير متاح', 'This store is not available');
    this.slugs.set(slug, { orgId: s.orgId, at: Date.now() }); return s.orgId;
  }
  private run<T>(slug: string, fn: (tx: Tx, orgId: string) => Promise<T>) { return this.org(slug).then((id) => this.db.tenant(id, (tx) => fn(tx, id))); }

  /** ما يراه الزائر: لا كلفة ولا أسعار جملة ولا أرصدة مخازن أخرى */
  private card(p: Prisma.ProductGetPayload<{ include: typeof productInclude }>, wh: string, showQty: boolean) {
    const variants = p.variants.filter((v) => v.isActive).map((v) => {
      const inv = v.inventory.find((i) => i.warehouseId === wh), a = inv ? D(inv.onHand).minus(D(inv.reserved)).toNumber() : 0;
      return { id: v.id, color: v.color, colorHex: v.colorHex, size: v.size, label: variantLabel(v), price: effectivePrice(v), listPrice: v.price, inStock: a > 0, max: Math.max(0, Math.min(a, 99)), ...(showQty ? { available: Math.max(0, a) } : {}) };
    });
    const priced = [...variants].sort((a, b) => a.price.minus(b.price).toNumber()), best = priced.find((v) => v.inStock) ?? priced[0];
    return { id: p.id, slug: p.slug, nameAr: p.nameAr, nameEn: p.nameEn, shortDesc: p.shortDesc, images: p.images.map((i) => i.assetId), category: p.category ? { slug: p.category.slug, nameAr: p.category.nameAr, nameEn: p.category.nameEn } : null, brand: p.brand?.name ?? null, unit: p.unit, variants, price: best?.price ?? 0, listPrice: best?.listPrice ?? 0, onSale: !!best && best.price.lt(D(best.listPrice)), inStock: variants.some((v) => v.inStock), createdAt: p.createdAt };
  }
  private async listing(tx: Tx, o: { ids?: string[]; where?: Prisma.ProductWhereInput; order?: Prisma.ProductOrderByWithRelationInput; take?: number }) {
    const { settings: s } = await getSettings(tx); const wh = (await tx.warehouse.findFirstOrThrow({ where: { sellsOnline: true } })).id;
    const rows = await tx.product.findMany({ where: { status: 'ACTIVE', isOnline: true, variants: { some: { isActive: true, ...(s.hideOutOfStock ? { inventory: { some: { warehouseId: wh, onHand: { gt: 0 } } } } : {}) } }, ...o.where, ...(o.ids ? { id: { in: o.ids } } : {}) }, include: productInclude, orderBy: o.order ?? { createdAt: 'desc' }, take: o.take });
    const cards = rows.map((p) => this.card(p, wh, s.showStockQty)).filter((c) => !s.hideOutOfStock || c.inStock);
    return o.ids ? cards.sort((a, b) => o.ids!.indexOf(a.id) - o.ids!.indexOf(b.id)) : cards;
  }

  @Api('public', 'المتجر المرتبط بنطاق خاص، أو المتجر الافتراضي') @Get('resolve')
  async resolve(@Query('host') host = '') {
    const h = host.split(':')[0].toLowerCase();
    const s = h ? await this.db.client.store.findUnique({ where: { customDomain: h } }) : null; if (s) return { slug: s.slug, custom: true };
    const def = process.env.DEFAULT_STORE_SLUG ? await this.db.client.store.findUnique({ where: { slug: process.env.DEFAULT_STORE_SLUG } }) : await this.db.client.store.findFirst({ where: { org: { status: 'ACTIVE' } }, orderBy: { id: 'asc' } });
    return { slug: def?.slug ?? null, custom: false };
  }

  @Api('public', 'هوية المتجر وأقسامه ومناطق التوصيل') @Get(':slug')
  info(@Param('slug') slug: string) {
    return this.run(slug, async (tx) => {
      const { store, settings: s } = await getSettings(tx);
      const cats = await tx.category.findMany({ orderBy: [{ sort: 'asc' }, { nameAr: 'asc' }], include: { _count: { select: { products: { where: { isOnline: true, status: 'ACTIVE' } } } }, products: { where: { isOnline: true, status: 'ACTIVE', images: { some: {} } }, take: 1, orderBy: { soldCount: 'desc' }, include: { images: { take: 1, orderBy: { sort: 'asc' } } } } } });
      const used = new Set(cats.filter((c) => c._count.products).flatMap((c) => [c.id, c.parentId]));
      const brands = await tx.brand.findMany({ where: { products: { some: { isOnline: true, status: 'ACTIVE' } } }, orderBy: { name: 'asc' } });
      const zones = await tx.deliveryZone.findMany({ where: { isActive: true } });
      return { id: store.id, name: store.name, nameEn: store.nameEn, slug: store.slug, logoId: s.logoId, primaryColor: s.primaryColor, tagColor: s.tagColor, currency: s.currency, currencyLabelAr: s.currencyLabelAr, currencyLabelEn: s.currencyLabelEn, decimals: s.decimals, locale: s.locale, timezone: s.timezone, phone: s.phone, whatsapp: s.whatsapp, email: s.email, address: s.address, social: s.social, tagline: s.tagline, about: s.about, returnPolicy: s.returnPolicy, minOrder: s.minOrder, pickupEnabled: s.pickupEnabled, showStockQty: s.showStockQty,
        categories: cats.filter((c) => used.has(c.id)).map((c) => ({ id: c.id, parentId: c.parentId, slug: c.slug, nameAr: c.nameAr, nameEn: c.nameEn, imageId: c.imageId ?? c.products[0]?.images[0]?.assetId ?? null, count: c._count.products })), brands: brands.map((b) => ({ id: b.id, name: b.name })),
        zones: zones.map((z) => ({ governorate: z.governorate, area: z.area, fee: z.fee })), payments: GATEWAYS.map(({ key, nameAr, nameEn }) => ({ key, nameAr, nameEn })) };
    });
  }
  private async offerIds(tx: Tx) { return (await tx.$queryRaw<{ id: string }[]>`SELECT DISTINCT p.id FROM "Product" p JOIN "ProductVariant" v ON v."productId" = p.id WHERE p."isOnline" AND p.status = 'ACTIVE' AND v."isActive" AND v."salePrice" > 0 AND v."salePrice" < v.price`).map((r) => r.id); }

  @Api('public', 'أقسام الصفحة الرئيسية: مختارات وجديد وأكثر مبيعاً وعروض') @Get(':slug/home')
  home(@Param('slug') slug: string) {
    return this.run(slug, async (tx) => ({ featured: await this.listing(tx, { where: { isFeatured: true }, take: 8 }), newest: await this.listing(tx, { take: 10 }), best: await this.listing(tx, { where: { soldCount: { gt: 0 } }, order: { soldCount: 'desc' }, take: 10 }), offers: (await this.listing(tx, { ids: await this.offerIds(tx) })).slice(0, 10) }));
  }
  @Api('public', 'قائمة المنتجات. q, category, brand, min, max, offers=1, instock=1, sort=new|best|price|-price, page') @Get(':slug/products')
  products(@Param('slug') slug: string, @Query() q: any) {
    return this.run(slug, async (tx) => {
      const where: Prisma.ProductWhereInput = {}; let ids: string[] | undefined;
      if (q.category) { const c = await tx.category.findFirst({ where: { slug: String(q.category) } }); if (!c) throw notFound('القسم غير موجود', 'Category not found'); where.categoryId = { in: await this.catalog.categoryTreeIds(tx, c.id) }; }
      if (q.brand) where.brandId = { in: String(q.brand).split(',') };
      if (q.q) ids = await this.catalog.searchIds(tx, String(q.q).slice(0, 100));
      if (q.offers) { const o = new Set(await this.offerIds(tx)); ids = ids ? ids.filter((x) => o.has(x)) : [...o]; }
      let all = await this.listing(tx, { ids, where, order: q.sort === 'best' ? { soldCount: 'desc' } : { createdAt: 'desc' }, take: 2000 });
      const n = (x: any) => (x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x)), min = n(q.min), max = n(q.max);
      all = all.filter((p) => (min == null || D(p.price as any).gte(min)) && (max == null || D(p.price as any).lte(max)) && (!q.instock || p.inStock));
      if (q.sort === 'price' || q.sort === '-price') all.sort((a, b) => D(a.price as any).minus(D(b.price as any)).toNumber() * (q.sort === 'price' ? 1 : -1));
      const pg = page({ size: 24, ...q }); return { total: all.length, items: all.slice(pg.skip, pg.skip + pg.take) };
    });
  }
  @Api('public', 'منتج واحد مع منتجات مشابهة') @Get(':slug/products/:product')
  product(@Param('slug') slug: string, @Param('product') ps: string) {
    return this.run(slug, async (tx) => {
      const [p] = await this.listing(tx, { where: { OR: [{ slug: ps }, { id: ps }] } });
      if (!p) throw notFound('المنتج غير متاح', 'This product is not available');
      const full = await tx.product.findUniqueOrThrow({ where: { id: p.id } });
      return { ...p, description: full.description, seoTitle: full.seoTitle, seoDescription: full.seoDescription, dimensions: full.dimensions, weightGrams: full.weightGrams, related: full.categoryId ? (await this.listing(tx, { where: { categoryId: full.categoryId, id: { not: p.id } }, take: 6 })) : [] };
    });
  }

  private async price(tx: Tx, d: z.infer<typeof zQuote>, strict: boolean) {
    const { settings: s } = await getSettings(tx); const wh = (await tx.warehouse.findFirstOrThrow({ where: { sellsOnline: true } })).id;
    const merged = [...d.items.reduce((m, i) => m.set(i.variantId, D(m.get(i.variantId) ?? 0).plus(i.qty).toNumber()), new Map<string, number>())].map(([variantId, qty]) => ({ variantId, qty }));
    const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: merged.map((i) => i.variantId) }, isActive: true, product: { isOnline: true, status: 'ACTIVE' } }, include: { product: { include: { images: { take: 1, orderBy: { sort: 'asc' } } } }, inventory: { where: { warehouseId: wh } } } })).map((v) => [v.id, v]));
    const lines = merged.map((i) => {
      const v = vs.get(i.variantId); if (!v) { if (strict) throw new AppError('ITEM_GONE', 409, 'منتج في سلتك لم يعد متاحاً، حدّث السلة', 'An item in your cart is no longer available. Refresh your cart', { variantId: i.variantId }); return { variantId: i.variantId, qty: i.qty, gone: true as const }; }
      const p = effectivePrice(v), a = Math.max(0, D(v.inventory[0]?.onHand).minus(D(v.inventory[0]?.reserved)).toNumber());
      return { variantId: v.id, gone: false as const, slug: v.product.slug, nameAr: v.product.nameAr, nameEn: v.product.nameEn, name: itemName(v.product, v), label: variantLabel(v), sku: v.sku, image: v.product.images[0]?.assetId ?? null, qty: i.qty, unitPrice: p, total: p.mul(i.qty), max: Math.min(a, 99), enough: a >= i.qty };
    });
    const subtotal = lines.reduce((x, l) => (l.gone ? x : x.plus(l.total)), D(0));
    let fee: ReturnType<typeof D> | null = D(0);
    if (d.fulfillment === 'DELIVERY') {
      const zs = await tx.deliveryZone.findMany({ where: { governorate: d.governorate, isActive: true } });
      const z = zs.find((x) => x.area && x.area === d.city) ?? zs.find((x) => !x.area); fee = z ? D(z.fee) : null;
    }
    const phone = normalizeIraqiPhone(d.phone); const cust = phone ? await tx.customer.findFirst({ where: { phone } }) : null;
    let coupon: { id: string; code: string } | null = null, discount = D(0), couponError: { ar: string; en: string } | null = null;
    if (d.coupon) try { const r = await couponAmount(tx, d.coupon, subtotal.toString(), cust?.id, s.decimals); coupon = { id: r.coupon.id, code: r.coupon.code }; discount = r.amount; } catch (e) { if (strict || !(e instanceof AppError)) throw e; couponError = { ar: e.ar, en: e.en }; }
    return { settings: s, wh, lines, subtotal, discount, coupon, couponError, deliveryFee: fee, total: subtotal.minus(discount).plus(fee ?? 0), customer: cust };
  }
  @Api('public', 'تسعير السلة والتوصيل والكوبون من الخادم', zQuote) @Post(':slug/quote')
  quote(@Param('slug') slug: string, @Body() d: z.infer<typeof zQuote>) {
    return this.run(slug, async (tx) => { const { settings: _s, wh: _w, customer: _c, coupon, ...r } = await this.price(tx, d, false); return { ...r, coupon: coupon?.code ?? null }; });
  }

  @Api('public', 'إرسال طلب: يحجز الكمية ويصل فوراً إلى الكاشير', zOrder)
  @Throttle({ default: { limit: Number(process.env.ORDER_RATE ?? 15), ttl: 600_000 } }) @Post(':slug/orders')
  async order(@Param('slug') slug: string, @Body() d: z.infer<typeof zOrder>) {
    const phone = normalizeIraqiPhone(d.phone); if (!phone) throw bad('PHONE', 'أدخل رقم هاتف عراقي صحيح مثل 07701234567', 'Enter a valid Iraqi phone number such as 07701234567');
    if (d.fulfillment === 'DELIVERY') { if (!(GOVERNORATES as readonly string[]).includes(d.governorate)) throw bad('GOV', 'اختر المحافظة', 'Choose a governorate'); if (!d.city || !d.address) throw bad('ADDRESS', 'أدخل المنطقة وعنوان التوصيل', 'Enter the area and delivery address'); }
    const orgId = await this.org(slug);
    const find = () => this.db.tenant(orgId, (tx) => tx.order.findFirst({ where: { idempotencyKey: d.idempotencyKey }, select: { number: true, total: true, phone: true } }));
    const dup = await find(); if (dup) return dup;
    try {
      return await this.db.tenant(orgId, async (tx) => {
        const q = await this.price(tx, d, true), { store, settings: s } = await getSettings(tx);
        if (d.fulfillment === 'PICKUP' && !s.pickupEnabled) throw bad('PICKUP', 'الاستلام من المحل غير متاح', 'Pickup is not available');
        if (q.deliveryFee == null) throw bad('NO_ZONE', 'التوصيل غير متاح لهذه المحافظة حالياً', 'We do not deliver to this governorate yet');
        if (q.subtotal.lt(D(s.minOrder))) throw bad('MIN_ORDER', `الحد الأدنى للطلب ${s.minOrder}`, `Minimum order is ${s.minOrder}`);
        const items = q.lines.map((l) => { if (l.gone) throw notFound(); return l; });
        const cust = q.customer ?? await tx.customer.create({ data: { name: d.customerName, phone, governorate: d.governorate, city: d.city, address: d.address } });
        // رقم غير متسلسل بالكامل كي لا يُخمن رقم طلب زبون آخر
        const number = `W${pad(await nextNumber(tx, 'order'), 5)}-${randomInt(100, 999)}`;
        const o = await tx.order.create({ data: { storeId: store.id, number, customerId: cust.id, customerName: d.customerName, phone, governorate: d.governorate, city: d.city, address: d.address, landmark: d.landmark, note: d.note, fulfillment: d.fulfillment, paymentMethod: d.paymentMethod, subtotal: q.subtotal.toString(), discount: q.discount.toString(), couponId: q.coupon?.id, deliveryFee: q.deliveryFee.toString(), total: q.total.toString(), idempotencyKey: d.idempotencyKey, items: { create: items.map((i) => ({ variantId: i.variantId, name: i.name, sku: i.sku, qty: i.qty, unitPrice: i.unitPrice.toString(), total: i.total.toString() })) }, history: { create: { status: 'NEW' } } } });
        await reserve(tx, q.wh, items);
        await tx.stockReservation.createMany({ data: items.map((i) => ({ orderId: o.id, warehouseId: q.wh, variantId: i.variantId, qty: i.qty, expiresAt: new Date(Date.now() + s.reservationMinutes * 60_000) })) });
        if (q.coupon) await useCoupon(tx, q.coupon.id);
        await afterStockChange(tx, orgId, items.map((i) => i.variantId), true);
        await notify(tx, orgId, { type: 'order', title: `طلب جديد ${number}`, body: `${d.customerName}، ${d.fulfillment === 'PICKUP' ? 'استلام من المحل' : d.governorate}`, link: `/admin/orders?id=${o.id}`, permission: 'orders.view' });
        await emit(tx, orgId, 'order.new', { orderId: o.id, number, name: d.customerName, total: q.total.toNumber() }, ['orders.view', 'orders.manage']);
        return { number, total: q.total, phone };
      });
    } catch (e: any) { if (e?.code === 'P2002') { const x = await find(); if (x) return x; } throw e; }
  }
  @Api('public', 'تتبع الطلب برقمه مع رقم هاتف صاحبه', z.object({ number: z.string().trim().min(3).max(30), phone: z.string().trim().min(5).max(30) }))
  @Throttle({ default: { limit: 12, ttl: 60_000 } }) @Post(':slug/track')
  track(@Param('slug') slug: string, @Body() d: { number: string; phone: string }) {
    return this.run(slug, async (tx) => {
      const o = await tx.order.findFirst({ where: { number: d.number.toUpperCase(), phone: normalizeIraqiPhone(d.phone) ?? '-' }, include: { items: { select: { name: true, qty: true, total: true } }, history: { orderBy: { id: 'asc' }, select: { status: true, createdAt: true } } } });
      if (!o) throw new AppError('TRACK_NOT_FOUND', 404, 'لا يوجد طلب بهذا الرقم مع رقم الهاتف المدخل', 'No order matches this number and phone');
      return { number: o.number, status: o.status, createdAt: o.createdAt, items: o.items, history: o.history, subtotal: o.subtotal, discount: o.discount, deliveryFee: o.deliveryFee, total: o.total, fulfillment: o.fulfillment, governorate: o.governorate, city: o.city };
    });
  }
  @Api('public', 'رسالة من صفحة التواصل', z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().min(5).max(30), message: z.string().trim().min(3).max(2000) }))
  @Throttle({ default: { limit: 5, ttl: 600_000 } }) @Post(':slug/contact')
  contact(@Param('slug') slug: string, @Body() d: any, @Req() _r: Request) {
    return this.run(slug, async (tx, orgId) => { await tx.contactMessage.create({ data: d }); await notify(tx, orgId, { type: 'message', title: `رسالة من ${d.name}`, body: d.message.slice(0, 200), link: '/admin/messages', permission: 'orders.view' }); return { ok: true }; });
  }
}
