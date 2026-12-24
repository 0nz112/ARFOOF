/** اختبارات تكامل على PostgreSQL حقيقي عبر HTTP وWebSocket. تحتاج TEST_DATABASE_URL لقاعدة فارغة مخصصة للاختبار */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import pg from 'pg';
import { io, Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://app:app@localhost:5432/retail_test';
Object.assign(process.env, { DATABASE_URL: url, NODE_ENV: 'test', LOGIN_RATE: '1000', ORDER_RATE: '1000', API_RATE: '100000', SUPER_ADMIN_LOGIN: 'root-admin', SUPER_ADMIN_PASSWORD: 'super-secret-pass-1' });
const root = join(import.meta.dirname, '..'), require = createRequire(import.meta.url);
let base = '', app: any, sql: pg.Client;

class Client {
  cookie = '';
  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const form = body instanceof FormData;
    const r = await fetch(base + path, { method, headers: { 'x-rufuf': '1', cookie: this.cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}), ...headers }, body: form ? body : body ? JSON.stringify(body) : undefined });
    const c = r.headers.get('set-cookie'); if (c) this.cookie = c.split(';')[0];
    return r;
  }
  async req(method: string, path: string, body?: unknown) { const r = await this.raw(method, path, body); return { status: r.status, body: (await r.json().catch(() => null)) as any }; }
  async ok(method: string, path: string, body?: unknown) { const r = await this.req(method, path, body); if (r.status >= 400) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; }
  get = (p: string) => this.ok('GET', p); post = (p: string, b: unknown = {}) => this.ok('POST', p, b); put = (p: string, b: unknown) => this.ok('PUT', p, b);
}
const owner = new Client(), cashier = new Client(), other = new Client(), guest = new Client(), root_ = new Client();
const PW = 'test-password-1';
const product = (x: any = {}) => { const { price = 10000, cost = 6000, qty = 10, barcodes = [], ...p } = x; return { nameAr: 'منتج ' + randomUUID().slice(0, 6), isOnline: true, ...p, variants: p.variants ?? [{ price, costPrice: cost, openingQty: qty, barcodes, generateBarcode: !barcodes.length }] }; };
const saleOf = (variantId: string, qty: number, amount: number, x: any = {}) => ({ idempotencyKey: randomUUID(), items: [{ variantId, qty }], payments: [{ method: 'CASH', amount }], ...x });
const orderOf = (variantId: string, qty: number, x: any = {}) => ({ idempotencyKey: randomUUID(), items: [{ variantId, qty }], customerName: 'زبون اختبار', phone: '0770 123 4567', governorate: 'بغداد', city: 'الكرادة', address: 'شارع 62', ...x });
const stock = async (id: string) => { const p = await owner.get('/products/' + id); return { onHand: p.variants[0].onHand, reserved: p.variants[0].reserved, available: p.variants[0].available }; };

beforeAll(async () => {
  sql = new pg.Client({ connectionString: url }); await sql.connect();
  await sql.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  execFileSync('node', ['scripts/migrate.mjs'], { cwd: root, env: process.env });
  require('reflect-metadata');
  const { createApp, startBackground } = require('../dist/server.js');
  app = await createApp(); await app.listen(0, '127.0.0.1'); await startBackground(app);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
  await owner.post('/auth/setup', { storeName: 'متجر أ', slug: 'store-a', ownerName: 'المالك', login: 'owner-a', password: PW });
  const roles = (await owner.get('/roles')).roles, br = (await owner.get('/branches'))[0];
  await owner.post('/users', { name: 'كاشير', login: 'cashier-a', password: PW, roleId: roles.find((r: any) => r.key === 'cashier').id, branchId: br.id });
  await cashier.post('/auth/login', { login: 'cashier-a', password: PW });
  await root_.post('/auth/login', { login: 'root-admin', password: 'super-secret-pass-1' });
  await root_.post('/platform/orgs', { storeName: 'متجر ب', slug: 'store-b', ownerName: 'مالك ب', login: 'owner-b', password: PW });
  await other.post('/auth/login', { login: 'owner-b', password: PW });
  await owner.post('/shift/open', { openingBalance: 100000 });
  await cashier.post('/shift/open', { openingBalance: 50000 });
});
afterAll(async () => { await app?.close(); await sql?.end(); });

describe('الباركود والمنتجات', () => {
  it('يقرأ باركود منتج موجود، بصيغتي UPC وEAN', async () => {
    const p = await owner.post('/products', product({ barcodes: ['036000291452'] }));
    expect((await cashier.get('/products/lookup?code=036000291452')).product.id).toBe(p.id);
    expect((await cashier.get('/products/lookup?code=0036000291452')).product.id).toBe(p.id);
  });
  it('باركود غير مسجل يعيد الرمز لإنشاء منتج به', async () => {
    const r = await owner.req('GET', '/products/lookup?code=4006381333931'); expect(r.status).toBe(404); expect(r.body).toMatchObject({ code: 'BARCODE_UNKNOWN', details: { code: '4006381333931' } });
    const p = await owner.post('/products', product({ barcodes: [r.body.details.code] }));
    expect(p.variants[0].barcodes[0]).toMatchObject({ code: '4006381333931', format: 'EAN13', isInternal: false });
  });
  it('يولد باركوداً داخلياً فريداً وSKU', async () => {
    const [a, b] = await Promise.all([owner.post('/products', product()), owner.post('/products', product())]);
    const [x, y] = [a, b].map((p) => p.variants[0]); expect(x.barcodes[0]).toMatchObject({ format: 'CODE128', isInternal: true }); expect(x.barcodes[0].code).toMatch(/^20\d{8}$/); expect(x.barcodes[0].code).not.toBe(y.barcodes[0].code); expect(x.sku).not.toBe(y.sku);
  });
  it('يمنع تكرار الباركود بين منتجين', async () => {
    await owner.post('/products', product({ barcodes: ['DUP-1'] })); const r = await owner.req('POST', '/products', product({ barcodes: ['DUP-1'] })); expect(r.status).toBe(409); expect(r.body.code).toBe('BARCODE_TAKEN');
  });
  it('أكثر من باركود، وباركود لكل نسخة', async () => {
    const p = await owner.post('/products', product({ variants: [{ price: 5000, size: 'M', barcodes: ['V-M', 'V-M2'], openingQty: 1 }, { price: 5000, size: 'L', barcodes: ['V-L'], openingQty: 1 }] }));
    expect((await owner.get('/products/lookup?code=V-M2')).variantId).toBe(p.variants[0].id); expect((await owner.get('/products/lookup?code=V-L')).variantId).toBe(p.variants[1].id);
  });
  it('بحث عربي يتجاهل الهمزات والتاء المربوطة', async () => {
    const p = await owner.post('/products', product({ nameAr: 'حقيبة أطفال مدرسيّة' })); expect((await owner.get('/products?q=' + encodeURIComponent('حقيبه اطفال'))).items.map((x: any) => x.id)).toContain(p.id);
  });
  it('استيراد CSV مع تقرير الأخطاء، وتصدير Excel ثم إعادة قراءته', async () => {
    const f = (t: string) => { const d = new FormData(); d.append('file', new Blob([t]), 'x.csv'); return d; };
    const csv = 'الاسم,الباركود,القسم,سعر البيع,سعر الشراء,الكمية\nشاي سيلاني,IMP-1,مشروبات,"3,500",2000,12\n,IMP-2,مشروبات,100,1,1\nسكر,IMP-3,بقالة,abc,1,1';
    const dry = await owner.post('/products/import?dryRun=1', f(csv)); expect(dry).toMatchObject({ created: 1, dryRun: true }); expect((await owner.req('GET', '/products/lookup?code=IMP-1')).status).toBe(404);
    const r = await owner.post('/products/import', f(csv)); expect(r.created).toBe(1); expect(r.errors.map((e: any) => e.row)).toEqual([3, 4]);
    expect((await owner.get('/products/lookup?code=IMP-1')).product.variants[0]).toMatchObject({ price: 3500, onHand: 12 });
    const x = await owner.raw('GET', '/products/export?format=xlsx'); const d = new FormData(); d.append('file', await x.blob(), 'p.xlsx'); const again = await owner.post('/products/import?dryRun=1', d); expect(again.errors).toEqual([]); expect(again.created).toBe(0); expect(again.updated).toBeGreaterThan(3);
  });
});

describe('البيع', () => {
  it('يتم البيع ويخصم المخزون ويحدّث المتجر الإلكتروني ويحسب الباقي', async () => {
    const p = await owner.post('/products', product({ qty: 5 })); const v = p.variants[0].id;
    const s = await cashier.post('/sales', saleOf(v, 2, 25000)); expect(s).toMatchObject({ total: 20000, change: 5000, due: 0, cashier: 'كاشير' }); expect(s.payments[0].amount).toBe(20000);
    expect((await stock(p.id)).onHand).toBe(3); expect((await guest.get(`/shop/store-a/products/${p.slug}`)).variants[0].available).toBe(3);
    const mv = await owner.get('/inventory/movements?variant=' + v); expect(mv.items[0]).toMatchObject({ type: 'SALE', qty: -2, balanceAfter: 3, user: 'كاشير' });
  });
  it('دفع مختلط وخصم سطر وخصم فاتورة', async () => {
    const p = await owner.post('/products', product()); const s = await owner.post('/sales', { idempotencyKey: randomUUID(), items: [{ variantId: p.variants[0].id, qty: 2, discount: { type: 'PERCENT', value: 10 } }], discount: { type: 'FIXED', value: 1000 }, payments: [{ method: 'CARD', amount: 10000 }, { method: 'CASH', amount: 10000 }] });
    expect(s).toMatchObject({ subtotal: 20000, itemDiscount: 2000, discount: 1000, total: 17000, change: 3000 }); expect(s.payments.map((x: any) => x.amount).sort()).toEqual([10000, 7000].sort());
  });
  it('يرفض البيع أكثر من المتاح ولا يترك أثراً', async () => {
    const p = await owner.post('/products', product({ qty: 1 })); const before = (await owner.get('/sales')).total; const r = await owner.req('POST', '/sales', saleOf(p.variants[0].id, 2, 20000));
    expect(r.status).toBe(409); expect(r.body.code).toBe('INSUFFICIENT_STOCK'); expect((await owner.get('/sales')).total).toBe(before); expect((await stock(p.id)).onHand).toBe(1);
  });
  it('عمليتا شراء متزامنتان لآخر قطعة: واحدة فقط تنجح', async () => {
    for (let i = 0; i < 5; i++) {
      const p = await owner.post('/products', product({ qty: 1 })); const v = p.variants[0].id;
      const rs = await Promise.all([cashier.req('POST', '/sales', saleOf(v, 1, 10000)), owner.req('POST', '/sales', saleOf(v, 1, 10000)), guest.req('POST', '/shop/store-a/orders', orderOf(v, 1)), guest.req('POST', '/shop/store-a/orders', orderOf(v, 1))]);
      expect(rs.filter((r) => r.status < 300)).toHaveLength(1); expect((await stock(p.id)).available).toBe(0);
    }
  });
  it('سلال متداخلة بترتيب معاكس تحت الضغط لا تتعارض ولا تبيع زيادة', async () => {
    const a = await owner.post('/products', product({ qty: 15 })), b = await owner.post('/products', product({ qty: 15 })); const [x, y] = [a.variants[0].id, b.variants[0].id];
    const rs = await Promise.all(Array.from({ length: 24 }, (_, i) => owner.req('POST', '/sales', { idempotencyKey: randomUUID(), items: (i % 2 ? [x, y] : [y, x]).map((variantId) => ({ variantId, qty: 1 })), payments: [{ method: 'CASH', amount: 20000 }] })));
    expect(rs.filter((r) => r.status < 300)).toHaveLength(15); expect(rs.filter((r) => r.status === 409)).toHaveLength(9); expect((await stock(a.id)).onHand).toBe(0); expect((await stock(b.id)).onHand).toBe(0);
  });
  it('المفتاح نفسه لا يكرر الفاتورة حتى لو أُرسل مرتين معاً', async () => {
    const p = await owner.post('/products', product()); const d = saleOf(p.variants[0].id, 1, 10000); const [a, b] = await Promise.all([owner.post('/sales', d), owner.post('/sales', d)]); const c = await owner.post('/sales', d);
    expect(new Set([a.id, b.id, c.id]).size).toBe(1); expect((await stock(p.id)).onHand).toBe(9);
  });
  it('لا يقبل سعراً معدلاً من المتصفح بلا صلاحية، ولا خصماً فوق الحد', async () => {
    const p = await owner.post('/products', product()); const v = p.variants[0].id;
    expect((await cashier.req('POST', '/sales', { idempotencyKey: randomUUID(), items: [{ variantId: v, qty: 1, unitPrice: 1 }], payments: [{ method: 'CASH', amount: 1 }] })).body.code).toBe('PRICE_CHANGED');
    expect((await cashier.req('POST', '/sales', { ...saleOf(v, 1, 10000), discount: { type: 'PERCENT', value: 50 } })).body.code).toBe('DISCOUNT_LIMIT');
    expect((await cashier.req('POST', '/sales', saleOf(v, 1, 9000))).body.code).toBe('PAYMENT_INCOMPLETE');
  });
  it('بيع آجل ثم تسديد الدين', async () => {
    const p = await owner.post('/products', product()); const cu = await owner.post('/customers', { name: 'أبو علي', phone: '07801112233' });
    const s = await owner.post('/sales', { ...saleOf(p.variants[0].id, 2, 5000), customerId: cu.id, onCredit: true }); expect(s.due).toBe(15000); expect((await owner.get('/customers/' + cu.id)).customer.balance).toBe(15000);
    await owner.post(`/customers/${cu.id}/payments`, { amount: 15000 }); expect((await owner.get('/customers/' + cu.id)).customer.balance).toBe(0); expect((await owner.get('/sales/' + s.id)).due).toBe(0);
    expect((await cashier.req('POST', '/sales', { ...saleOf(p.variants[0].id, 1, 0), customerId: cu.id, onCredit: true })).status).toBe(403);
  });
  it('مرتجع جزئي بالقيمة المدفوعة فعلاً، ثم يمنع إرجاع أكثر من المباع', async () => {
    const p = await owner.post('/products', product()); const s = await owner.post('/sales', { ...saleOf(p.variants[0].id, 3, 30000), discount: { type: 'FIXED', value: 5000 } }); const it0 = s.items[0].id;
    const a = await owner.post('/returns', { saleId: s.id, items: [{ saleItemId: it0, qty: 1 }] }), b = await owner.post('/returns', { saleId: s.id, items: [{ saleItemId: it0, qty: 2 }] });
    expect(a.return.total + b.return.total).toBe(25000); expect((await stock(p.id)).onHand).toBe(10); expect((await owner.req('POST', '/returns', { saleId: s.id, items: [{ saleItemId: it0, qty: 1 }] })).body.code).toBe('RETURN_QTY');
  });
  it('مرتجع تالف لا يعود إلى المخزون', async () => {
    const p = await owner.post('/products', product()); const s = await owner.post('/sales', saleOf(p.variants[0].id, 1, 10000)); await owner.post('/returns', { saleId: s.id, items: [{ saleItemId: s.items[0].id, qty: 1 }], restock: false }); expect((await stock(p.id)).onHand).toBe(9);
  });
  it('استبدال في معاملة واحدة', async () => {
    const p = await owner.post('/products', product()), q = await owner.post('/products', product({ price: 15000, qty: 1 })); const s = await owner.post('/sales', saleOf(p.variants[0].id, 1, 10000));
    const bad = await owner.req('POST', '/returns', { saleId: s.id, items: [{ saleItemId: s.items[0].id, qty: 1 }], exchange: saleOf(q.variants[0].id, 5, 75000) }); expect(bad.status).toBe(409); expect((await stock(p.id)).onHand).toBe(9);
    const r = await owner.post('/returns', { saleId: s.id, items: [{ saleItemId: s.items[0].id, qty: 1 }], exchange: saleOf(q.variants[0].id, 1, 15000) }); expect(r.sale.exchangeOfId).toBe(s.id); expect((await stock(p.id)).onHand).toBe(10); expect((await stock(q.id)).onHand).toBe(0);
  });
  it('إلغاء فاتورة يعيد المخزون ويحتاج صلاحية', async () => {
    const p = await owner.post('/products', product()); const s = await cashier.post('/sales', saleOf(p.variants[0].id, 4, 40000)); expect((await cashier.req('POST', `/sales/${s.id}/void`, { reason: 'خطأ' })).status).toBe(403);
    await owner.post(`/sales/${s.id}/void`, { reason: 'خطأ إدخال' }); expect((await stock(p.id)).onHand).toBe(10); expect((await owner.req('POST', `/sales/${s.id}/void`, { reason: 'ثانية' })).status).toBe(422);
  });
  it('الفاتورة PDF صالحة، ورمز التحقق يعمل للعامة', async () => {
    const p = await owner.post('/products', product()); const s = await owner.post('/sales', saleOf(p.variants[0].id, 1, 10000)); const r = await owner.raw('GET', `/sales/${s.id}/pdf`); expect(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
    expect(await guest.get('/verify/' + s.verifyToken)).toMatchObject({ number: s.number, total: 10000 }); expect((await guest.req('GET', '/verify/nope')).status).toBe(404);
  });
});

describe('المتجر الإلكتروني والطلبات', () => {
  it('المنتج يظهر عند النشر، والسعر يتحدث فوراً، ولا تتسرب الكلفة', async () => {
    const p = await owner.post('/products', product({ isOnline: false, nameEn: 'Online item' })); expect((await guest.req('GET', '/shop/store-a/products/' + p.slug)).status).toBe(404);
    await owner.post('/products/bulk', { ids: [p.id], isOnline: true }); await owner.post('/products/bulk', { ids: [p.id], price: { field: 'price', mode: 'percent', value: 10, roundTo: 250 } });
    const x = await guest.get('/shop/store-a/products/' + p.slug); expect(x.price).toBe(11000); expect(JSON.stringify(x)).not.toMatch(/cost|wholesale/i);
  });
  it('الطلب يصل إلى الكاشير لحظياً عبر WebSocket ويحجز الكمية', async () => {
    const p = await owner.post('/products', product({ qty: 5 })); const ws: Socket = io(base.replace('/api', ''), { path: '/api/ws', extraHeaders: { cookie: cashier.cookie }, transports: ['websocket'] }); await new Promise((r, j) => { ws.on('connect', () => r(0)); ws.on('connect_error', j); });
    const got = new Promise<any>((r) => ws.on('order.new', r)); const o = await guest.post('/shop/store-a/orders', orderOf(p.variants[0].id, 2)); const ev: any = await got; ws.close();
    expect(ev.number).toBe(o.number); expect(ev.total).toBe(25000); expect(await stock(p.id)).toEqual({ onHand: 5, reserved: 2, available: 3 });
    expect((await owner.req('POST', '/sales', saleOf(p.variants[0].id, 4, 40000))).status).toBe(409);
  });
  it('المتصل بلا جلسة لا يستقبل أحداث الموظفين', async () => { const ws = io(base.replace('/api', ''), { path: '/api/ws', transports: ['websocket'], reconnection: false }); const e = await new Promise<Error>((r) => ws.on('connect_error', r)); expect(e.message).toBe('UNAUTHENTICATED'); ws.close(); });
  it('لا إيراد قبل التسليم، ولا خصم مزدوج عند التسليم', async () => {
    const p = await owner.post('/products', product({ qty: 5 })); await guest.post('/shop/store-a/orders', orderOf(p.variants[0].id, 2)); const o = (await owner.get('/orders')).items[0]; const rev = async () => (await owner.get('/reports')).metrics.online; const r0 = await rev();
    for (const s of ['CONFIRMED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY']) await owner.post(`/orders/${o.id}/status`, { status: s }); expect(await rev()).toBe(r0); expect(await stock(p.id)).toEqual({ onHand: 5, reserved: 2, available: 3 });
    const [a, b] = await Promise.all([owner.req('POST', `/orders/${o.id}/status`, { status: 'DELIVERED' }), owner.req('POST', `/orders/${o.id}/status`, { status: 'DELIVERED' })]); expect([a.status, b.status]).toEqual([201, 201]);
    expect(await rev()).toBe(r0 + 20000); expect(await stock(p.id)).toEqual({ onHand: 3, reserved: 0, available: 3 });
    await owner.post(`/orders/${o.id}/status`, { status: 'RETURNED' }); expect((await stock(p.id)).onHand).toBe(5);
  });
  it('الإلغاء يحرر الحجز، وتسلسل الحالات محمي', async () => {
    const p = await owner.post('/products', product({ qty: 2 })); await guest.post('/shop/store-a/orders', orderOf(p.variants[0].id, 2)); const o = (await owner.get('/orders')).items[0]; expect((await owner.req('POST', `/orders/${o.id}/status`, { status: 'DELIVERED' })).body.code).toBe('BAD_STATUS'); await owner.post(`/orders/${o.id}/status`, { status: 'CANCELLED' }); expect(await stock(p.id)).toEqual({ onHand: 2, reserved: 0, available: 2 });
  });
  it('انتهاء مدة الحجز يلغي الطلب ويعيد الكمية', async () => {
    const p = await owner.post('/products', product({ qty: 1 })); const o = await guest.post('/shop/store-a/orders', orderOf(p.variants[0].id, 1)); await sql.query(`UPDATE "StockReservation" SET "expiresAt" = now() - interval '1 hour' WHERE "variantId" = $1`, [p.variants[0].id]);
    const { OrdersService } = require('../dist/orders.js'); await app.get(OrdersService).expire(); expect((await stock(p.id)).available).toBe(1); expect((await guest.post('/shop/store-a/track', { number: o.number, phone: '07701234567' })).status).toBe('CANCELLED');
  });
  it('تعديل الطلب يعيد ضبط الحجز', async () => {
    const p = await owner.post('/products', product({ qty: 5 })); await guest.post('/shop/store-a/orders', orderOf(p.variants[0].id, 2)); const o = (await owner.get('/orders')).items[0]; const e = { customerName: o.customerName, phone: o.phone, governorate: o.governorate, city: o.city, address: o.address, deliveryFee: 3000, discount: 0 };
    const r = await owner.put('/orders/' + o.id, { ...e, items: [{ variantId: p.variants[0].id, qty: 4 }] }); expect(r.total).toBe(43000); expect((await stock(p.id)).reserved).toBe(4); expect((await owner.req('PUT', '/orders/' + o.id, { ...e, items: [{ variantId: p.variants[0].id, qty: 6 }] })).status).toBe(409); expect((await stock(p.id)).reserved).toBe(4);
  });
  it('التتبع يحتاج رقم الهاتف الصحيح، والطلب المكرر لا يتكرر', async () => {
    const p = await owner.post('/products', product()); const d = orderOf(p.variants[0].id, 1); const [a, b] = await Promise.all([guest.post('/shop/store-a/orders', d), guest.post('/shop/store-a/orders', d)]); expect(a.number).toBe(b.number); expect((await stock(p.id)).reserved).toBe(1);
    expect((await guest.req('POST', '/shop/store-a/track', { number: a.number, phone: '07709999999' })).status).toBe(404); expect((await guest.post('/shop/store-a/track', { number: a.number, phone: '+964 770 123 4567' })).status).toBe('NEW');
  });
  it('كوبون بحد استخدام واحد لا يُستخدم مرتين بالتزامن', async () => {
    await owner.post('/coupons', { code: 'ONCE', type: 'PERCENT', value: 10, usageLimit: 1 }); const p = await owner.post('/products', product()); const rs = await Promise.all([1, 2, 3].map(() => guest.req('POST', '/shop/store-a/orders', orderOf(p.variants[0].id, 1, { coupon: 'once' })))); expect(rs.filter((r) => r.status < 300)).toHaveLength(1); expect((await stock(p.id)).reserved).toBe(1);
  });
});

describe('العمل دون إنترنت', () => {
  it('المزامنة لا تكرر الفواتير، وتقبل ما بيع فعلاً، وتبلّغ عن تعارض المخزون', async () => {
    const p = await owner.post('/products', product({ qty: 1 })); const v = p.variants[0].id; const mk = () => ({ ...saleOf(v, 1, 10000), items: [{ variantId: v, qty: 1, unitPrice: 10000 }], soldAt: new Date(Date.now() - 3600e3).toISOString() }); const batch = [mk(), mk()];
    const r = (await cashier.post('/sales/sync', { sales: batch })).results; expect(r.map((x: any) => [x.status, x.conflict])).toEqual([['ok', false], ['ok', true]]);
    const again = (await cashier.post('/sales/sync', { sales: batch })).results; expect(again.map((x: any) => x.status)).toEqual(['duplicate', 'duplicate']); expect(again.map((x: any) => x.number)).toEqual(r.map((x: any) => x.number));
    expect((await stock(p.id)).onHand).toBe(-1); expect((await guest.get('/shop/store-a/products/' + p.slug)).inStock).toBe(false); expect((await owner.get('/notifications')).items.some((n: any) => n.type === 'sync_conflict')).toBe(true);
  });
});

describe('المشتريات والمخزون', () => {
  it('الاستلام يحدّث الكلفة بالمتوسط المرجح ودين المورد', async () => {
    const p = await owner.post('/products', product({ qty: 10, cost: 1000, price: 5000 })); const s = await owner.post('/suppliers', { name: 'مورد 1' }); const po = await owner.post('/purchases', { supplierId: s.id, items: [{ variantId: p.variants[0].id, qty: 10, unitCost: 1900 }], extraCost: 1000 });
    await owner.post(`/purchases/${po.id}/receive`, { items: [{ itemId: po.items[0].id, qty: 4 }] }); const d = await owner.post(`/purchases/${po.id}/receive`, { items: [{ itemId: po.items[0].id, qty: 6 }] }); expect(d.status).toBe('RECEIVED');
    const x = await owner.get('/products/' + p.id); expect(x.variants[0].onHand).toBe(20); expect(x.variants[0].costPrice).toBeCloseTo(1500, 1);
    await owner.post(`/suppliers/${s.id}/payments`, { amount: 5000, purchaseId: po.id }); await owner.post(`/purchases/${po.id}/return`, { items: [{ itemId: po.items[0].id, qty: 2 }], reason: 'عيب' }); const st = await owner.get(`/suppliers/${s.id}/statement`); expect(st.supplier.balance).toBe(20000 - 5000 - 4000); expect(st.rows.at(-1).balance).toBe(st.supplier.balance);
  });
  it('نقل بين المخازن وجرد بالباركود', async () => {
    const p = await owner.post('/products', product({ qty: 8 })); const v = p.variants[0].id; const b2 = await owner.post('/branches', { name: 'فرع المنصور' }); const from = (await owner.get('/branches'))[0].warehouses[0].id; await owner.post('/inventory/transfers', { fromId: from, toId: b2.warehouses[0].id, items: [{ variantId: v, qty: 3 }] });
    const x = await owner.get('/products/' + p.id); expect(x.variants[0].onHand).toBe(8); expect(x.variants[0].stock.map((s: any) => s.onHand).sort()).toEqual([3, 5]);
    const k = await owner.post('/inventory/counts', { warehouseId: from }); for (let i = 0; i < 4; i++) await owner.post(`/inventory/counts/${k.id}/items`, { variantId: v, qty: 1 }); expect((await owner.post(`/inventory/counts/${k.id}/close`, { action: 'apply' })).changed).toBe(1); expect((await stock(p.id)).onHand).toBe(7);
  });
  it('قاعدة البيانات ترفض تعديل الكمية دون حركة، وتعديل السجلات', async () => {
    await expect(sql.query(`UPDATE "Inventory" SET "onHand" = 999`)).rejects.toThrow('DIRECT_STOCK_EDIT_FORBIDDEN'); await sql.query('BEGIN'); await sql.query('SET LOCAL ROLE retail_app'); await expect(sql.query(`DELETE FROM "StockMovement"`)).rejects.toThrow('permission denied'); await sql.query('ROLLBACK');
    const [r] = (await sql.query(`SELECT count(*)::int n FROM "Inventory" i WHERE i."onHand" <> (SELECT coalesce(sum(qty), 0) FROM "StockMovement" m WHERE m."warehouseId" = i."warehouseId" AND m."variantId" = i."variantId")`)).rows; expect(r.n).toBe(0);
  });
});

describe('الورديات والتقارير', () => {
  it('إغلاق الوردية يحسب المتوقع والفرق', async () => { const s = await cashier.get('/shift'); expect(s.expectedCash).toBe(50000 + s.cashIn - s.cashOut); const c = await cashier.post('/shift/close', { closingBalance: s.expectedCash - 1000 }); expect(c.difference).toBe(-1000); expect((await cashier.req('POST', '/sales', saleOf('x', 1, 1))).body.code).toBe('NO_SESSION'); await cashier.post('/shift/open', { openingBalance: 0 }); });
  it('أرقام التقرير تتطابق مع مجموع الفواتير في قاعدة البيانات', async () => {
    await owner.post('/expenses', { category: 'إيجار', amount: 7000 }); const m = (await owner.get('/reports')).metrics; const org = (await owner.get('/auth/me')).user.orgId;
    const [r] = (await sql.query(`SELECT (SELECT sum(total - "deliveryFee") FROM "Sale" WHERE "orgId" = $1 AND status = 'COMPLETED')::float sales, (SELECT sum(total) FROM "Return" WHERE "orgId" = $1)::float returns`, [org])).rows;
    expect(m.sales).toBe(r.sales); expect(m.returns).toBe(r.returns); expect(m.pos + m.online).toBe(m.sales); expect(m.grossProfit).toBeCloseTo(m.revenue - m.cogs, 2); expect(m.netProfit).toBeCloseTo(m.grossProfit - m.expenses - m.stockLoss, 2);
  });
  it('إدخال بضاعة يدوياً لا يُحسب ربحاً، والتالف يُحسب خسارة', async () => {
    const p = await owner.post('/products', product({ cost: 1000 })); const v = p.variants[0].id, net = async () => (await owner.get('/reports')).metrics.netProfit; const n0 = await net();
    await owner.post('/inventory/adjust', { type: 'ADJUSTMENT', reason: 'تجهيز', items: [{ variantId: v, qty: 50 }] }); expect(await net()).toBe(n0); await owner.post('/inventory/adjust', { type: 'DAMAGE', reason: 'كسر', items: [{ variantId: v, qty: 2 }] }); expect(await net()).toBe(n0 - 2000);
  });
  it('النص العربي في PDF بترتيبه البصري الصحيح', () => {
    const { runs } = require('../dist/pdf.js'); const vis = (s: string) => runs(s).map((r: any) => r.t).join('|');
    expect(vis('رفوف التجريبي')).toBe('التجريبي| |رفوف'); expect(vis('25,000 د.ع')).toBe('ع|.|د| |25,000'); expect(vis('\u200E-1,500 د.ع').endsWith('-1,500')).toBe(true); expect(vis('سعر (جملة)')).toBe('(|جملة|) |سعر');
  });
  it('تصدير Excel وPDF', async () => { const x = Buffer.from(await (await owner.raw('GET', '/reports/export?format=xlsx')).arrayBuffer()); expect(x.subarray(0, 2).toString()).toBe('PK'); const p = Buffer.from(await (await owner.raw('GET', '/reports/export?format=pdf')).arrayBuffer()); expect(p.subarray(0, 5).toString()).toBe('%PDF-'); });
});

describe('الصلاحيات والأمان', () => {
  it('الكاشير لا يصل إلى الأرباح أو الكلفة أو المستخدمين أو الإعدادات', async () => {
    for (const [m, p] of [['GET', '/reports'], ['GET', '/users'], ['GET', '/audit'], ['POST', '/inventory/adjust'], ['PUT', '/settings'], ['POST', '/products'], ['GET', '/platform/orgs']]) expect((await cashier.req(m, p, m === 'GET' ? undefined : {})).status, p).toBe(403); expect(JSON.stringify(await cashier.get('/products'))).not.toContain('costPrice');
  });
  it('استثناء مستخدم يمنح صلاحية فوق دوره، ولا أحد يمنح ما لا يملكه', async () => {
    const us = await owner.get('/users'), u = us.find((x: any) => x.login === 'cashier-a'); await owner.put('/users/' + u.id, { name: u.name, login: u.login, roleId: u.roleId, branchId: u.branchId, overrides: [{ permissionKey: 'users.manage', allow: true }] }); expect((await cashier.req('GET', '/users')).status).toBe(200);
    expect((await cashier.req('PUT', '/users/' + u.id, { name: u.name, login: u.login, roleId: us.find((x: any) => x.role.key === 'owner').roleId })).status).toBe(403); expect((await cashier.req('PUT', '/users/' + u.id, { name: u.name, login: u.login, roleId: u.roleId, overrides: [{ permissionKey: 'reports.profit', allow: true }] })).status).toBe(403);
    await owner.put('/users/' + u.id, { name: u.name, login: u.login, roleId: u.roleId, branchId: u.branchId }); expect((await cashier.req('GET', '/users')).status).toBe(403);
  });
  it('عزل المتاجر عبر API', async () => {
    const p = await owner.post('/products', product()); const s = await owner.post('/sales', saleOf(p.variants[0].id, 1, 10000)); for (const x of ['/products/' + p.id, '/sales/' + s.id, `/sales/${s.id}/pdf`]) expect((await other.req('GET', x)).status, x).toBe(404); expect((await other.get('/products')).total).toBe(0); expect((await other.get('/sales')).total).toBe(0);
    const cat = await owner.post('/categories', { nameAr: 'قسم أ' }); expect((await other.req('POST', '/products', product({ categoryId: cat.id }))).status).toBe(404); await other.post('/shift/open', { openingBalance: 0 }); expect((await other.req('POST', '/sales', saleOf(p.variants[0].id, 1, 10000))).status).toBe(404); expect((await guest.req('GET', '/shop/store-b/products/' + p.slug)).status).toBe(404);
  });
  it('عزل المتاجر داخل قاعدة البيانات نفسها RLS', async () => {
    const org = (await other.get('/auth/me')).user.orgId; await sql.query('BEGIN'); await sql.query(`SELECT set_config('app.org_id', $1, true), set_config('role', 'retail_app', true)`, [org]);
    expect((await sql.query('SELECT count(*)::int n FROM "Product"')).rows[0].n).toBe(0); expect((await sql.query('SELECT count(*)::int n FROM "Organization"')).rows[0].n).toBe(1); await expect(sql.query(`INSERT INTO "Brand"(id, "orgId", name) VALUES ('x', 'another-org', 'hack')`)).rejects.toThrow('row-level security'); await sql.query('ROLLBACK');
    const missing = (await sql.query(`SELECT c.table_name FROM information_schema.columns c JOIN pg_class k ON k.relname = c.table_name JOIN pg_namespace n ON n.oid = k.relnamespace AND n.nspname = 'public' WHERE c.column_name = 'orgId' AND c.table_schema = 'public' AND NOT k.relrowsecurity`)).rows; expect(missing).toEqual([]);
  });
  it('CSRF: يرفض الطلب من موقع آخر أو بلا ترويسة', async () => { expect((await owner.raw('POST', '/brands', { name: 'x' }, { 'x-rufuf': '' })).status).toBe(403); expect((await owner.raw('POST', '/brands', { name: 'x' }, { origin: 'https://evil.example' })).status).toBe(403); });
  it('حقن SQL في البحث لا يعمل', async () => { expect((await owner.req('GET', '/products?q=' + encodeURIComponent(`'; DROP TABLE "Product"; --`))).status).toBe(200); expect((await owner.get('/products')).total).toBeGreaterThan(0); });
  it('كلمات المرور Argon2id والرموز مخزنة كبصمة، والقفل بعد محاولات فاشلة', async () => {
    const h = (await sql.query(`SELECT "passwordHash" p FROM "User"`)).rows; expect(h.every((x) => x.p.startsWith('$argon2id$'))).toBe(true); const tok = owner.cookie.split('=')[1]; expect((await sql.query('SELECT 1 FROM "Session" WHERE id = $1', [tok])).rowCount).toBe(0);
    const roles = (await owner.get('/roles')).roles; await owner.post('/users', { name: 'قفل', login: 'lock-me', password: PW, roleId: roles[2].id }); const x = new Client(); for (let i = 0; i < 8; i++) await x.req('POST', '/auth/login', { login: 'lock-me', password: 'wrong' }); expect((await x.req('POST', '/auth/login', { login: 'lock-me', password: PW })).status).toBe(423);
  });
  it('إيقاف المستخدم ينهي جلسته فوراً، وإيقاف المتجر يغلقه', async () => {
    const roles = (await owner.get('/roles')).roles; const { id } = await owner.post('/users', { name: 'مؤقت', login: 'temp-user', password: PW, roleId: roles.find((r: any) => r.key === 'accountant').id }); const t = new Client(); await t.post('/auth/login', { login: 'temp-user', password: PW }); expect((await t.req('GET', '/reports')).status).toBe(200);
    await owner.put('/users/' + id, { name: 'مؤقت', login: 'temp-user', roleId: roles[2].id, isActive: false }); expect((await t.req('GET', '/auth/me')).status).toBe(401);
    const b = (await root_.get('/platform/orgs')).find((o: any) => o.slug === 'store-b'); await root_.put('/platform/orgs/' + b.id, { status: 'SUSPENDED' }); expect((await other.req('GET', '/auth/me')).status).toBe(401); await root_.put('/platform/orgs/' + b.id, { status: 'ACTIVE' });
  });
  it('حذف متجر لا يمس غيره', async () => { const n = (await owner.get('/products')).total; const b = (await root_.get('/platform/orgs')).find((o: any) => o.slug === 'store-b'); await root_.ok('DELETE', '/platform/orgs/' + b.id, { confirm: 'store-b' }); expect((await sql.query('SELECT 1 FROM "User" WHERE "orgId" = $1', [b.id])).rowCount).toBe(0); expect((await owner.get('/products')).total).toBe(n); });
  it('البيانات التجريبية تُزرع بصورها وتُحذف', async () => {
    const { id } = await root_.post('/platform/orgs', { storeName: 'تجريبي', slug: 'store-demo', ownerName: 'م', login: 'owner-d', password: PW, demo: true }); const d = new Client(); await d.post('/auth/login', { login: 'owner-d', password: PW }); const ps = await d.get('/products'); expect(ps.total).toBe(15); expect((await d.raw('GET', '/files/' + ps.items[0].images[0] + '?w=160')).headers.get('content-type')).toBe('image/webp');
    expect(await d.ok('DELETE', '/demo')).toEqual({ deleted: 15, archived: 0 }); expect(id).toBeTruthy();
  });
});
