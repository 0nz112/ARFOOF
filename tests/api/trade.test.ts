import { randomUUID } from 'node:crypto'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { Employee, NewCredentials, OrderDetail, OrderRow, Page, Placed, PosStart, Product, Quote, Report, Role, Sale, Shift, StoreInfo, StoreItem, StoreProduct, Supplier, Tracking } from '@platform/validation'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'
import { Browser, DASH, makePlan, openShop, signIn, signInStaff, startApi } from './client.ts'

let app: NestFastifyApplication, owner: Browser, cashier: Browser, other: Browser, shopId: string, registerId: string, shopper: Browser
const admin = new pg.Client({ connectionString: inject('admin') }), today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10)
const product = (nameAr: string, price: number, extra: object = {}, variant: object = {}) => ({ nameAr, variants: [{ sellingPrice: price, ...variant }], ...extra })
const add = async (b: Browser, body: object): Promise<Product> => { const r = await b.send<{ id: string }>('POST', '/v1/products', body); if (r.status !== 201) throw new Error(`${r.code} ${JSON.stringify(r.fields)}`); return (await b.send<Product>('GET', `/v1/products/${r.body.id}`)).body }
const receive = (b: Browser, variantId: string, quantity: number, lineCost: number, extra: object = {}) => b.send('POST', '/v1/stock/receive', { idempotencyKey: randomUUID(), items: [{ variantId, quantity, lineCost }], ...extra })
const stocked = async (name: string, price: number, quantity: number, cost: number, extra: object = {}) => { const p = await add(owner, product(name, price, extra)); const r = await receive(owner, p.variants[0]!.id, quantity, cost); if (r.status !== 200) throw new Error(r.code); return p.variants[0]!.id }
const sale = (lines: { variantId: string; quantity: number; discount?: number }[], expectedTotal: number, extra: object = {}) => ({ registerId, idempotencyKey: randomUUID(), cashReceived: 1_000_000, expectedTotal, lines, ...extra })
const report = async (b = owner) => (await b.send<Report>('GET', `/v1/reports?from=${today}&to=${today}`)).body
const onHand = async (variantId: string) => (await admin.query<{ h: number; r: number }>('select on_hand::float8 as h, reserved::float8 as r from inventory where variant_id = $1', [variantId])).rows[0]!
const order = (lines: { variantId: string; quantity: number }[], expectedTotal: number, extra: object = {}) => ({ lines, idempotencyKey: randomUUID(), expectedTotal, fullName: 'زبون المتجر', phone: '07801112233', governorate: 'baghdad', city: 'المنصور', ...extra })

beforeAll(async () => {
  app = await startApi(); await admin.connect()
  const staff = (await signInStaff(app)).browser, plan = await makePlan(staff, { maxEmployees: 10 })
  const shop = await openShop(app, staff, plan, 'trade-shop'); owner = shop.owner; shopId = shop.id; other = (await openShop(app, staff, plan, 'other-shop')).owner; shopper = new Browser(app, null, '198.51.100.20')
  const role = (await owner.send<Role[]>('GET', '/v1/roles')).body.find((r) => r.nameEn === 'Cashier')!.id
  cashier = await signIn(app, (await owner.send<NewCredentials>('POST', '/v1/employees', { fullName: 'كاشير', username: 'till', roleIds: [role] })).body, 'till password here')
  registerId = (await cashier.send<PosStart>('GET', '/v1/pos/start')).body.registers[0]!.id
  await owner.send('POST', '/v1/pos/pin', { currentPassword: 'baghdad-tea-garden', pin: '4821' })
  await owner.send('POST', '/v1/onboarding', { nameAr: 'متجر التجربة', category: 'fashion', themeKey: 'urban-style', whatsapp: '07701234567', governorate: 'baghdad', address: 'الكرادة', deliveryFee: 5_000, otherFee: 8_000 })
  await cashier.send('POST', '/v1/pos/shifts', { registerId, openingCash: 50_000 })
})
// Rate limits are tested elsewhere; here many orders come from one shopper.
beforeEach(async () => { const { Redis } = await import('ioredis'); const r = new Redis(inject('redis')); await r.flushdb(); await r.quit() })
afterAll(async () => { expect((await report()).balanced).toBe(true); await app.close(); await admin.end() })

describe('products', () => {
  it('saves variants, barcodes and prices, and finds them again', async () => {
    const p = await add(owner, { nameAr: 'قميص قطن', nameEn: 'Cotton shirt', variants: [{ title: 'أزرق / M', sellingPrice: 25_000, barcode: '6291041500213' }, { title: 'أزرق / L', sellingPrice: 25_000, discountPrice: 20_000 }] })
    expect(p.variants.map((v) => v.title)).toEqual(['أزرق / M', 'أزرق / L']); expect(p.variants[0]!.sku).toMatch(/^P\d+$/)
    for (const q of ['قطن', 'cotton', '6291041500213', p.variants[1]!.sku]) expect((await owner.send<Page<Product>>('GET', `/v1/products?search=${encodeURIComponent(q)}`)).body.items.map((i) => i.id), q).toContain(p.id)
    expect((await owner.send('POST', '/v1/products', product('آخر', 1_000, {}, { barcode: '6291041500213' }))).code).toBe('BARCODE_TAKEN')
    expect((await owner.send('POST', '/v1/products', product('خطأ', 1_000, {}, { discountPrice: 1_000 }))).code).toBe('INVALID_INPUT')
    const made = (await owner.send<{ code: string }>('POST', `/v1/variants/${p.variants[1]!.id}/barcode`)).body.code; expect(made).toMatch(/^2\d{12}$/)
    expect((await owner.send<{ product: Product }>('GET', `/v1/barcodes/${made}`)).body.product.id).toBe(p.id)
  })
  it('stay invisible and untouchable to another merchant', async () => {
    const p = await add(owner, product('سري', 5_000, {}, { barcode: '96385074' })), v = p.variants[0]!.id
    expect((await other.send<Page<Product>>('GET', '/v1/products')).body.total).toBe(0)
    for (const [m, url, body] of [['GET', `/v1/products/${p.id}`, undefined], ['PATCH', `/v1/products/${p.id}`, product('x', 1)], ['POST', `/v1/variants/${v}/barcode`, undefined]] as const) expect((await other.send(m, url, body)).code, url).toBe('NOT_FOUND')
    expect((await other.send<{ product: null }>('GET', '/v1/barcodes/96385074')).body.product).toBeNull()
    expect((await receive(other, v, 5, 100)).status).toBeGreaterThanOrEqual(400); expect((await other.send('POST', '/v1/products', product('فئة غيري', 1, { categoryId: (await owner.send<{ id: string }>('POST', '/v1/categories', { nameAr: 'خاصة' })).body.id }))).code).toBe('INVALID_INPUT')
    expect((await shopper.send('GET', `/v1/store/other-shop/products/${p.id}`)).code).toBe('NOT_FOUND')
  })
  it('hides cost from people who may not see it and guards prices', async () => {
    const v = await stocked('مكلف', 10_000, 4, 24_000), p = (await owner.send<Page<Product>>('GET', '/v1/products?search=مكلف'.replace('مكلف', encodeURIComponent('مكلف')))).body.items[0]!
    expect(p.variants[0]!.averageCost).toBe(6_000); expect((await cashier.send<Product>('GET', `/v1/products/${p.id}`)).body.variants[0]!.averageCost).toBeNull()
    expect((await cashier.send('PATCH', `/v1/products/${p.id}`, product('مكلف', 1, {}, { id: v }))).code).toBe('FORBIDDEN')
  })
  it('accepts real photos only and strips what is hidden in them', async () => {
    const p = await add(owner, product('بصورة', 1_000))
    const upload = async (body: Buffer) => { const b = `x${randomUUID()}`; const r = await app.inject({ method: 'POST', url: `/v1/products/${p.id}/images`, headers: { origin: DASH, 'x-csrf-token': owner.csrf, cookie: [...owner.cookies].map(([k, x]) => `${k}=${x}`).join('; '), 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="f"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), body, Buffer.from(`\r\n--${b}--\r\n`)]) }); return { status: r.statusCode, body: r.json<{ id: string; url: string }>() } }
    const photo = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#f40' } }).withExif({ IFD0: { Copyright: 'secret-place' } }).jpeg().toBuffer()
    const ok = await upload(photo); expect(ok.status).toBe(201)
    const got = await app.inject({ url: ok.body.url.replace('/api', '') }); expect(got.headers['content-type']).toBe('image/webp'); expect(got.headers['cache-control']).toContain('immutable'); expect(got.rawPayload.includes('secret-place')).toBe(false); expect((await sharp(got.rawPayload).metadata()).width).toBe(1400)
    for (const bad of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), Buffer.from('<?php system(1);'), Buffer.alloc(0)]) expect((await upload(bad)).status).toBe(400)
    expect((await app.inject({ url: `/v1/media/${shopId}/..%2f..%2fsecret.webp` })).statusCode).toBe(404)
  })
  it('imports a sheet completely or not at all', async () => {
    const before = (await owner.send<Page<Product>>('GET', '/v1/products')).body.total, row = (name: string, extra: object = {}) => ({ name, category: 'مستورد', price: 3_000, cost: 1_000, quantity: 10, ...extra })
    expect((await owner.send('POST', '/v1/products/import', { rows: [row('أ'), row('ب', { barcode: 'لا' })] })).fields).toEqual({ 'rows.1.barcode': 'invalid_barcode' }); expect((await owner.send<Page<Product>>('GET', '/v1/products')).body.total).toBe(before)
    expect((await owner.send<{ created: number }>('POST', '/v1/products/import', { rows: [row('أ'), row('ب')] })).body.created).toBe(2)
  })
})

describe('selling at the till', () => {
  it('sells, gives change, moves stock and posts the accounts', async () => {
    const v = await stocked('حذاء', 30_000, 10, 180_000), before = await report()
    const r = await cashier.send<Sale>('POST', '/v1/pos/sales', sale([{ variantId: v, quantity: 2 }], 60_000, { cashReceived: 75_000, customerPhone: '07711111111', customerName: 'أحمد' }))
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ total: 60_000, change: 15_000, customer: 'أحمد' }); expect(await onHand(v)).toEqual({ h: 8, r: 0 })
    const after = await report(); expect([after.netSales - before.netSales, after.cost - before.cost, after.netProfit - before.netProfit]).toEqual([60_000, 36_000, 24_000]); expect(after.balanced).toBe(true)
  })
  it('records a repeated request once', async () => {
    const v = await stocked('مكرر', 5_000, 5, 5_000), body = sale([{ variantId: v, quantity: 1 }], 5_000)
    const replies = await Promise.all([1, 2, 3, 4].map(() => cashier.send<Sale>('POST', '/v1/pos/sales', body))); expect(new Set(replies.map((r) => r.body.id)).size).toBe(1); expect((await onHand(v)).h).toBe(4)
    expect((await cashier.send('POST', '/v1/pos/sales', { ...body, cashReceived: 9_000 })).code).toBe('CONFLICT')
  })
  it('never trusts totals, prices or stock from the screen', async () => {
    const v = await stocked('مراقب', 8_000, 1, 1_000)
    expect((await cashier.send('POST', '/v1/pos/sales', sale([{ variantId: v, quantity: 1 }], 1_000))).code).toBe('PRICE_CHANGED'); expect((await cashier.send('POST', '/v1/pos/sales', sale([{ variantId: v, quantity: 1 }], 8_000, { cashReceived: 7_000 }))).code).toBe('NOT_ENOUGH_CASH')
    expect((await cashier.send('POST', '/v1/pos/sales', sale([{ variantId: v, quantity: 2 }], 16_000))).code).toBe('INSUFFICIENT_STOCK'); expect((await onHand(v)).h).toBe(1)
  })
  it('asks a manager for large discounts and for selling below cost', async () => {
    const v = await stocked('خصم', 10_000, 20, 120_000), big = (approval?: object) => sale([{ variantId: v, quantity: 1, discount: 3_000 }], 7_000, { approval })
    expect((await cashier.send('POST', '/v1/pos/sales', sale([{ variantId: v, quantity: 1, discount: 1_000 }], 9_000))).status).toBe(200); expect((await cashier.send('POST', '/v1/pos/sales', big())).code).toBe('APPROVAL_NEEDED')
    expect((await cashier.send('POST', '/v1/pos/sales', big({ username: 'owner', pin: '0000' }))).code).toBe('APPROVAL_WRONG'); expect((await cashier.send('POST', '/v1/pos/sales', big({ username: 'till', pin: '4821' }))).code).toBe('APPROVAL_WRONG')
    expect((await cashier.send('POST', '/v1/pos/sales', big({ username: 'owner', pin: '4821' }))).status).toBe(200)
    const cheap = await stocked('خسارة', 1_000, 5, 10_000); expect((await cashier.send('POST', '/v1/pos/sales', sale([{ variantId: cheap, quantity: 1 }], 1_000))).code).toBe('APPROVAL_NEEDED')
    expect((await admin.query('select 1 from audit_logs where after::text like $1', ['%4821%'])).rowCount).toBe(0)
  })
  it('refunds in parts that add up to what was paid, and no more', async () => {
    const v = await stocked('إرجاع', 3_350, 9, 9_000), before = await report()
    const s = (await cashier.send<Sale>('POST', '/v1/pos/sales', sale([{ variantId: v, quantity: 3 }], 9_750, { invoiceDiscount: 300 }))).body, back = (quantity: number, extra: object = {}) => cashier.send<{ refund: number }>('POST', '/v1/pos/returns', { saleId: s.id, registerId, idempotencyKey: randomUUID(), reason: 'مقاس', items: [{ saleItemId: s.items[0]!.id, quantity }], ...extra })
    expect((await back(1)).code).toBe('APPROVAL_NEEDED'); const approval = { username: 'owner', pin: '4821' }
    const refunds = [(await back(1, { approval })).body.refund, (await back(2, { approval })).body.refund]; expect(refunds.reduce((a, b) => a + b, 0)).toBe(s.total); expect((await back(1, { approval })).fields).toEqual({ items: 'too_many_returned' })
    const after = await report(); expect([after.netSales - before.netSales, after.cost - before.cost]).toEqual([0, 0]); expect((await onHand(v)).h).toBe(9)
  })
  it('closes a blind shift and records the difference', async () => {
    const s = (await cashier.send<PosStart>('GET', '/v1/pos/start')).body.shift!; expect(s.expectedCash).toBeNull(); expect(s.salesTotal).toBe(0)
    expect((await cashier.send('POST', '/v1/pos/cash', { kind: 'withdrawal', amount: 20_000, note: 'إلى الخزنة' })).code).toBe('APPROVAL_NEEDED'); expect((await cashier.send('POST', '/v1/pos/cash', { kind: 'withdrawal', amount: 20_000, note: 'إلى الخزنة', approval: { username: 'owner', pin: '4821' } })).status).toBe(204)
    const expected = (await owner.send<Shift[]>('GET', '/v1/pos/shifts')).body[0]!.expectedCash!, closed = (await cashier.send<Shift>('POST', `/v1/pos/shifts/${s.id}/close`, { countedCash: expected - 6_000 })).body
    expect(closed).toMatchObject({ expectedCash: expected, difference: -6_000 }); expect((await admin.query(`select 1 from security_alerts where tenant_id = $1 and kind = 'cash_shortage'`, [shopId])).rowCount).toBe(1)
    const v = await stocked('مغلق', 1_000, 1, 100); expect((await cashier.send('POST', '/v1/pos/sales', sale([{ variantId: v, quantity: 1 }], 1_000))).code).toBe('SHIFT_CLOSED'); expect((await report()).cashDifference).toBe(6_000)
    await cashier.send('POST', '/v1/pos/shifts', { registerId, openingCash: 0 })
  })
})

describe('the online store', () => {
  it('shows only what is meant for the public', async () => {
    const v = await stocked('للعرض', 20_000, 7, 77_777, { isFeatured: true }); await add(owner, product('مسودة', 1, { status: 'draft' })); await add(owner, product('للكاشير فقط', 1, { visibleInStore: false }))
    const info = (await shopper.send<StoreInfo>('GET', '/v1/store/trade-shop')).body; expect(info).toMatchObject({ name: 'متجر التجربة', themeKey: 'urban-style', open: true }); expect(info.delivers).toHaveLength(19)
    const list = (await shopper.send<Page<StoreItem>>('GET', '/v1/store/trade-shop/products?pageSize=100')).body, names = list.items.map((i) => i.nameAr); expect(names).toContain('للعرض'); expect(names).not.toContain('مسودة'); expect(names).not.toContain('للكاشير فقط')
    const one = (await shopper.send<StoreProduct>('GET', `/v1/store/trade-shop/products/${list.items.find((i) => i.nameAr === 'للعرض')!.id}`)).body; expect(one.variants[0]!.id).toBe(v)
    for (const body of [info, list, one]) expect(JSON.stringify(body)).not.toMatch(/77777|11111|cost|supplier|stock_value|onHand|reserved|tenant/i)
    expect((await shopper.send('GET', '/v1/store/other-shop')).code).toBe('NOT_FOUND') // never published
  })
  it('takes an order, reserves stock, tells the shop, and carries it through to collected cash', async () => {
    const v = await stocked('طلب', 15_000, 5, 30_000), before = await report(), seen = (await owner.send<{ seq: number }[]>('GET', '/v1/live')).body[0]?.seq ?? 0
    const q = (await shopper.send<Quote>('POST', '/v1/store/trade-shop/quote', { lines: [{ variantId: v, quantity: 2 }], governorate: 'baghdad' })).body; expect(q).toMatchObject({ subtotal: 30_000, deliveryFee: 5_000, total: 35_000 })
    const body = order([{ variantId: v, quantity: 2 }], 35_000), replies = await Promise.all([1, 2, 3].map(() => shopper.send<Placed>('POST', '/v1/store/trade-shop/orders', body))); expect(new Set(replies.map((r) => r.body.number)).size).toBe(1)
    expect(await onHand(v)).toEqual({ h: 5, r: 2 }); expect((await owner.send<{ kind: string; payload: { name: string } }[]>('GET', `/v1/live?after=${seen}`)).body.at(-1)).toMatchObject({ kind: 'order.new', payload: { name: 'زبون المتجر' } })
    const row = (await owner.send<Page<OrderRow>>('GET', '/v1/orders')).body.items[0]!, step = (to: string, note = '') => owner.send<OrderDetail>('POST', `/v1/orders/${row.id}/step`, { to, note })
    expect((await step('delivered')).code).toBe('WRONG_STEP'); expect((await owner.send('POST', `/v1/orders/${row.id}/collect`)).code).toBe('WRONG_STEP'); await step('confirmed'); await step('preparing')
    expect((await report()).netSales).toBe(before.netSales); await step('out_for_delivery'); expect(await onHand(v)).toEqual({ h: 3, r: 0 }); expect((await report()).netSales).toBe(before.netSales) // nothing is earned until it is delivered
    await step('delivered'); const mid = await report(); expect([mid.netSales - before.netSales, mid.deliveryIncome - before.deliveryIncome, mid.cost - before.cost, mid.cashInDelivery - before.cashInDelivery]).toEqual([30_000, 5_000, 12_000, 35_000])
    expect((await owner.send<OrderDetail>('POST', `/v1/orders/${row.id}/collect`)).body.paymentStatus).toBe('collected'); expect((await report()).cashInDelivery).toBe(before.cashInDelivery)
    const track = (await shopper.send<Tracking>('GET', `/v1/store/trade-shop/track/${replies[0]!.body.token}`)).body; expect(track.status).toBe('delivered'); expect(JSON.stringify(track)).not.toContain('780111'); expect((await shopper.send('GET', '/v1/store/trade-shop/track/guess')).code).toBe('NOT_FOUND')
    await step('returned', 'رجع'); const end = await report(); expect([end.netSales, end.cost, end.deliveryIncome]).toEqual([before.netSales, before.cost, before.deliveryIncome]); expect((await onHand(v)).h).toBe(5); expect(end.balanced).toBe(true)
  })
  it('never sells the last piece twice, whether online or at the till', async () => {
    const v = await stocked('أخيرة', 10_000, 1, 2_000)
    const results = await Promise.all([...Array.from({ length: 6 }, (_, i) => new Browser(app, null, `198.51.100.${i + 30}`).send('POST', '/v1/store/trade-shop/orders', order([{ variantId: v, quantity: 1 }], 15_000, { phone: `0780000000${i}` }))), ...Array.from({ length: 6 }, () => cashier.send('POST', '/v1/pos/sales', sale([{ variantId: v, quantity: 1 }], 10_000)))])
    expect(results.filter((r) => r.status === 200)).toHaveLength(1); expect(new Set(results.filter((r) => r.status !== 200).map((r) => r.code))).toEqual(new Set(['INSUFFICIENT_STOCK'])); const s = await onHand(v); expect(s.h - s.r).toBe(0)
  })
  it('frees the stock of a cancelled order and restocks a failed delivery', async () => {
    const v = await stocked('ملغى', 10_000, 2, 4_000); await shopper.send('POST', '/v1/store/trade-shop/orders', order([{ variantId: v, quantity: 2 }], 25_000)); const o = (await owner.send<Page<OrderRow>>('GET', '/v1/orders')).body.items[0]!
    expect((await owner.send('POST', `/v1/orders/${o.id}/step`, { to: 'cancelled' })).fields).toEqual({ note: 'required' }); await owner.send('POST', `/v1/orders/${o.id}/step`, { to: 'cancelled', note: 'لم يرد' }); expect(await onHand(v)).toEqual({ h: 2, r: 0 })
    await shopper.send('POST', '/v1/store/trade-shop/orders', order([{ variantId: v, quantity: 1 }], 15_000)); const f = (await owner.send<Page<OrderRow>>('GET', '/v1/orders')).body.items[0]!; for (const to of ['confirmed', 'out_for_delivery', 'failed_delivery', 'returned']) expect((await owner.send('POST', `/v1/orders/${f.id}/step`, { to, note: 'x' })).status, to).toBe(200); expect(await onHand(v)).toEqual({ h: 2, r: 0 })
  })
  it('refuses wrong totals, unknown areas, robots and floods', async () => {
    const v = await stocked('محمي', 10_000, 50, 1_000), send = (b: object) => shopper.send('POST', '/v1/store/trade-shop/orders', b)
    expect((await send(order([{ variantId: v, quantity: 1 }], 10_000))).code).toBe('PRICE_CHANGED'); expect((await send(order([{ variantId: v, quantity: 1 }], 15_000, { website: 'http://spam' }))).code).toBe('INVALID_INPUT'); expect((await send(order([{ variantId: v, quantity: -1 }], 0))).code).toBe('INVALID_INPUT')
    const zones = (await owner.send<{ id: string; governorate: string }[]>('GET', '/v1/zones')).body; await owner.send('DELETE', `/v1/zones/${zones.find((z) => z.governorate === 'basra')!.id}`); expect((await send(order([{ variantId: v, quantity: 1 }], 18_000, { governorate: 'basra' }))).code).toBe('NO_DELIVERY')
    const codes = []; for (let i = 0; i < 7; i++) codes.push((await send(order([{ variantId: v, quantity: 1 }], 15_000, { phone: '07809998877' }))).code); expect(codes).toContain('TOO_MANY_ATTEMPTS')
  })
  it('cannot be used to look into another shop', async () => {
    const mine = (await owner.send<Page<OrderRow>>('GET', '/v1/orders?status=all')).body.items[0]!; expect((await other.send<Page<OrderRow>>('GET', '/v1/orders?status=all')).body.total).toBe(0)
    for (const [m, u, b] of [['GET', `/v1/orders/${mine.id}`, undefined], ['POST', `/v1/orders/${mine.id}/step`, { to: 'confirmed' }], ['POST', `/v1/orders/${mine.id}/collect`, undefined]] as const) expect((await other.send(m, u, b)).code, u).toBe('NOT_FOUND')
    const s = (await owner.send<Page<{ id: string }>>('GET', '/v1/pos/sales')).body.items[0]!; expect((await other.send('GET', `/v1/pos/sales/${s.id}`)).code).toBe('NOT_FOUND'); expect((await report(other)).netSales).toBe(0)
  })
})

describe('purchases, expenses and counts', () => {
  it('tracks what is owed to a supplier', async () => {
    const { id } = (await owner.send<{ id: string }>('POST', '/v1/suppliers', { name: 'مورد الجملة' })).body, v = await stocked('مورد', 1_000, 1, 100); await receive(owner, v, 10, 50_000, { supplierId: id, paid: 20_000 })
    const balance = async () => (await owner.send<Supplier[]>('GET', '/v1/suppliers')).body.find((s) => s.id === id)!.balance; expect(await balance()).toBe(30_000); expect((await owner.send('POST', `/v1/suppliers/${id}/pay`, { amount: 40_000 })).fields).toEqual({ amount: 'more_than_owed' }); await owner.send('POST', `/v1/suppliers/${id}/pay`, { amount: 30_000 }); expect(await balance()).toBe(0)
  })
  it('puts damage and expenses into the profit', async () => {
    const v = await stocked('تالف', 1_000, 10, 5_000), before = await report(); await owner.send('POST', '/v1/stock/adjust', { variantId: v, quantity: 2, kind: 'damage', reason: 'انكسر في النقل' })
    const { categories } = (await owner.send<{ categories: { id: string }[] }>('GET', '/v1/expenses')).body; await owner.send('POST', '/v1/expenses', { categoryId: categories[0]!.id, amount: 7_000, spentOn: today, description: 'إيجار' })
    const after = await report(); expect([after.stockLoss - before.stockLoss, after.expenses - before.expenses, after.netProfit - before.netProfit]).toEqual([1_000, 7_000, -8_000]); expect(after.balanced).toBe(true)
  })
})
it('allows certificates only for addresses that belong here', async () => {
  for (const [host, status] of [['trade-shop.platform.test', 200], ['pos-trade-shop.platform.test', 200], ['admin.test', 200], ['evil.example', 404], ['', 404]] as const) expect((await shopper.send('GET', `/health/tls?domain=${host}`)).status, host).toBe(status)
})
it('has one owner and one cashier here', async () => expect((await owner.send<Employee[]>('GET', '/v1/employees')).body).toHaveLength(2))
