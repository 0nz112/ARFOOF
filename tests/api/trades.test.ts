import { randomUUID } from 'node:crypto'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { AddonGroup } from '@platform/commerce'
import type { Category, Expiring, KitchenTicket, NewCredentials, OrderDetail, OrderRow, Page, Placed, PosStart, Product, Quote, Report, Role, Sale, Serial, StoreInfo, StoreProduct, Table, TenantMe } from '@platform/validation'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'
import { Browser, makePlan, openShop, signIn, signInStaff, startApi, type Reply } from './client.ts'

let app: NestFastifyApplication, staff: Browser, plan: string
const admin = new pg.Client({ connectionString: inject('admin') }), day = (n: number) => new Date(Date.now() + 3 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10)
interface Shop { owner: Browser; id: string; slug: string; registerId: string }
const setUp = { governorate: 'baghdad', address: '', deliveryFee: 5_000, otherFee: 8_000, nameAr: 'متجر' }
const put = (b: Browser, url: string, body: object) => b.send('PUT' as 'POST', url, body)
/** A shop of one trade, set up the way its owner would, with a shift open. */
async function shop(slug: string, category: string, extra: object = {}): Promise<Shop> {
  const s = await openShop(app, staff, plan, slug), done = await s.owner.send('POST', '/v1/onboarding', { ...setUp, category, look: 'olive', themeKey: 'sanad-olive', ...extra }); if (done.status !== 204) throw new Error(`${done.code} ${JSON.stringify(done.fields)}`)
  const registerId = (await s.owner.send<PosStart>('GET', '/v1/pos/start')).body.registers[0]!.id; await s.owner.send('POST', '/v1/pos/shifts', { registerId, openingCash: 0 }); return { ...s, slug, registerId }
}
const add = async (b: Browser, body: object): Promise<Product> => { const r = await b.send<{ id: string }>('POST', '/v1/products', body); if (r.status !== 201) throw new Error(`${r.code} ${JSON.stringify(r.fields)}`); return (await b.send<Product>('GET', `/v1/products/${r.body.id}`)).body }
const receive = (b: Browser, items: object[]) => b.send('POST', '/v1/stock/receive', { idempotencyKey: randomUUID(), items })
const sell = (s: Shop, lines: object[], expectedTotal: number, extra: object = {}): Promise<Reply<Sale>> => s.owner.send<Sale>('POST', '/v1/pos/sales', { registerId: s.registerId, idempotencyKey: randomUUID(), cashReceived: 9_000_000, expectedTotal, lines, ...extra })
const shopper = () => new Browser(app, null, '198.51.100.77'), balanced = async (b: Browser) => (await b.send<Report>('GET', `/v1/reports?from=${day(0)}&to=${day(0)}`)).body.balanced

beforeAll(async () => { app = await startApi(); await admin.connect(); staff = (await signInStaff(app)).browser; plan = await makePlan(staff, { maxEmployees: 10 }) })
beforeEach(async () => { const { Redis } = await import('ioredis'); const r = new Redis(inject('redis')); await r.flushdb(); await r.quit() })
afterAll(async () => { await app.close(); await admin.end() })

describe('choosing a business type', () => {
  it('prepares the tools, shelves and tables of that trade and nothing else', async () => {
    const food = await shop('t-food', 'restaurant', { tables: 12 }), me = (await food.owner.send<TenantMe>('GET', '/v1/auth/me')).body.business
    expect(me).toMatchObject({ trade: 'restaurant', look: 'olive', isSetUp: true, tools: ['tables', 'kitchen', 'addons'] })
    expect((await food.owner.send<Table[]>('GET', '/v1/tables')).body.map((t) => t.name).slice(8, 12)).toEqual(['طاولة 9', 'طاولة 10', 'طاولة 11', 'طاولة 12'])
    expect((await food.owner.send<Category[]>('GET', '/v1/categories')).body.map((c) => c.nameAr)).toContain('مشويات'); expect((await food.owner.send<Page<Product>>('GET', '/v1/products')).body.total).toBe(0) // shelves only, never sample goods
    const wear = await shop('t-wear', 'fashion', { tables: 5 }); expect((await wear.owner.send<TenantMe>('GET', '/v1/auth/me')).body.business.tools).toEqual(['grid']); expect((await wear.owner.send<Table[]>('GET', '/v1/tables')).body).toEqual([])
    expect((await shopper().send<StoreInfo>('GET', '/v1/store/t-wear')).body.themeKey).toBe('sanad-olive')
  })
  it('changes the look everywhere, and keeps a tool that is in use', async () => {
    const s = await shop('t-look', 'cafe', { tables: 1 }), tea = (await add(s.owner, { nameAr: 'شاي', tracksStock: false, variants: [{ sellingPrice: 1_000 }] })).variants[0]!.id, table = (await s.owner.send<Table[]>('GET', '/v1/pos/tables')).body[0]!
    expect((await put(s.owner, '/v1/workspace', { category: 'cafe', look: 'neon', tools: ['tables', 'kitchen'] })).status).toBe(204); expect((await shopper().send<StoreInfo>('GET', '/v1/store/t-look')).body.themeKey).toBe('sanad-neon')
    await s.owner.send('POST', '/v1/pos/bills', { tableId: table.id, registerId: s.registerId, version: null, cart: { lines: [{ variantId: tea, quantity: 1 }] } })
    expect((await put(s.owner, '/v1/workspace', { category: 'cafe', look: 'neon', tools: [] })).code).toBe('TOOL_IN_USE'); expect((await put(s.owner, '/v1/workspace', { category: 'cafe', look: 'purple', tools: [] })).code).toBe('INVALID_INPUT')
  })
})

describe('a restaurant', () => {
  let s: Shop, burger: string, cheese: string, spicy: string, tables: Table[], waiter: Browser
  const bill = (b: Browser, tableId: string, version: number | null, lines: object[], send = true) => b.send<{ id: string; version: number; ticket: KitchenTicket | null }>('POST', '/v1/pos/bills', { tableId, registerId: s.registerId, version, send, cart: { lines } })
  beforeAll(async () => {
    s = await shop('t-grill', 'restaurant', { tables: 3 }); tables = (await s.owner.send<Table[]>('GET', '/v1/pos/tables')).body
    const { id } = (await s.owner.send<{ id: string }>('POST', '/v1/addons', { nameAr: 'إضافات البرغر', min: 0, max: 2, choices: [{ nameAr: 'جبن', price: 1_000 }, { nameAr: 'حار', price: 0 }] })).body
    const group = (await s.owner.send<AddonGroup[]>('GET', '/v1/addons')).body[0]!; cheese = group.choices[0]!.id; spicy = group.choices[1]!.id
    burger = (await add(s.owner, { nameAr: 'برغر', tracksStock: false, addonGroupIds: [id], variants: [{ sellingPrice: 8_000 }] })).variants[0]!.id
    const cook = (await s.owner.send<Role[]>('GET', '/v1/roles')).body.find((r) => r.nameEn === 'Kitchen')!.id; waiter = await signIn(app, (await s.owner.send<NewCredentials>('POST', '/v1/employees', { fullName: 'طباخ', username: 'cook', roleIds: [cook] })).body, 'cook password here')
  })
  it('prices add-ons itself and refuses ones that do not belong', async () => {
    const r = await sell(s, [{ variantId: burger, quantity: 2, addons: [cheese, spicy], note: 'بدون بصل' }], 18_000, { service: 'takeaway' }); expect(r.status).toBe(200); expect(r.body.items[0]).toMatchObject({ title: 'جبن، حار', note: 'بدون بصل', unitPrice: 9_000 }); expect(r.body.service).toBe('takeaway')
    expect((await sell(s, [{ variantId: burger, quantity: 1, addons: [cheese] }], 8_000)).code).toBe('PRICE_CHANGED'); expect((await sell(s, [{ variantId: burger, quantity: 1, addons: [randomUUID()] }], 8_000)).fields).toEqual({ addons: 'invalid_addons' })
  })
  it('sends the kitchen only what changed, and charges the table once', async () => {
    const t = tables[0]!, first = (await bill(s.owner, t.id, null, [{ variantId: burger, quantity: 2 }])).body; expect(first.ticket).toMatchObject({ table: 'طاولة 1', service: 'dine_in', items: [{ name: 'برغر', quantity: 2, cancelled: false }] })
    const more = (await bill(s.owner, t.id, 1, [{ variantId: burger, quantity: 1 }, { variantId: burger, quantity: 1, addons: [cheese] }])).body; expect(more.ticket!.items.map((i) => [i.quantity, i.addons.join(), i.cancelled])).toEqual([[1, 'جبن', false], [1, '', true]])
    expect((await bill(s.owner, t.id, 1, [{ variantId: burger, quantity: 9 }])).code).toBe('STALE') // another till was quicker
    expect((await bill(s.owner, t.id, 2, [{ variantId: burger, quantity: 1 }, { variantId: burger, quantity: 1, addons: [cheese] }])).body.ticket).toBeNull()
    expect((await sell(s, [{ variantId: burger, quantity: 1 }], 8_000, { tableId: t.id })).code).toBe('STALE') // the open bill has to be the one that is paid
    const lines = [{ variantId: burger, quantity: 1 }, { variantId: burger, quantity: 1, addons: [cheese] }], stale = await sell(s, lines, 17_000, { heldId: first.id, billVersion: 2 }), results = await Promise.all([1, 2].map(() => sell(s, lines, 17_000, { heldId: first.id, billVersion: 3 }))); expect(results.map((r) => r.code ?? 'ok').sort()).toEqual(['STALE', 'ok']); expect(stale.code).toBe('STALE') // something was added since
    expect(results.find((r) => r.status === 200)!.body).toMatchObject({ table: 'طاولة 1', service: 'dine_in' }); expect((await s.owner.send<Table[]>('GET', '/v1/pos/tables')).body[0]!.bill).toBeNull()
    expect((await admin.query(`select 1 from audit_logs where tenant_id = $1 and action = 'kitchen.stopped'`, [s.id])).rowCount).toBe(1); expect(await balanced(s.owner)).toBe(true)
  })
  it('moves a bill to a free table only, and lets a table be emptied', async () => {
    const [, b, c] = tables, one = (await bill(s.owner, b!.id, null, [{ variantId: burger, quantity: 1 }])).body, two = (await bill(s.owner, c!.id, null, [{ variantId: burger, quantity: 1 }])).body
    expect((await s.owner.send('POST', `/v1/pos/bills/${one.id}/move`, { tableId: c!.id })).status).toBe(409); expect((await s.owner.send('POST', `/v1/pos/bills/${one.id}/move`, { tableId: tables[0]!.id })).status).toBe(204)
    expect((await bill(s.owner, c!.id, two.version, [])).body.ticket!.items).toEqual([expect.objectContaining({ cancelled: true, quantity: 1 })]); expect((await s.owner.send<Table[]>('GET', '/v1/pos/tables')).body.map((t) => t.bill !== null)).toEqual([true, false, false])
  })
  it('gives the cook the kitchen and nothing about money', async () => {
    const list = (await waiter.send<KitchenTicket[]>('GET', '/v1/pos/kitchen')).body; expect(list.length).toBeGreaterThan(2); expect(JSON.stringify(list)).not.toMatch(/price|total|8000/i)
    expect((await waiter.send('POST', `/v1/pos/kitchen/${list[0]!.id}`, { status: 'ready' })).status).toBe(204); for (const url of ['/v1/pos/start', '/v1/pos/sales', '/v1/products']) expect((await waiter.send('GET', url)).code, url).toBe('FORBIDDEN')
  })
  it('takes the same add-ons online and tells the kitchen when preparing starts', async () => {
    const lines = [{ variantId: burger, quantity: 1, addons: [cheese] }, { variantId: burger, quantity: 1 }], q = (await shopper().send<Quote>('POST', '/v1/store/t-grill/quote', { lines, governorate: 'baghdad' })).body; expect(q.lines.map((l) => l.total)).toEqual([9_000, 8_000])
    const placed = await shopper().send<Placed>('POST', '/v1/store/t-grill/orders', { lines, idempotencyKey: randomUUID(), expectedTotal: 22_000, fullName: 'زبون', phone: '07801112233', governorate: 'baghdad', city: 'المنصور' }); expect(placed.status).toBe(200)
    const o = (await s.owner.send<Page<OrderRow>>('GET', '/v1/orders')).body.items[0]!; for (const to of ['confirmed', 'preparing']) await s.owner.send('POST', `/v1/orders/${o.id}/step`, { to })
    expect((await waiter.send<KitchenTicket[]>('GET', '/v1/pos/kitchen')).body.find((k) => k.orderNumber === o.number)).toMatchObject({ service: 'delivery', items: [{ addons: ['جبن'] }, { addons: [] }] })
  })
  it('stays out of another merchant\'s reach', async () => {
    const other = await shop('t-spy', 'restaurant', { tables: 1 }), mine = (await s.owner.send<Table[]>('GET', '/v1/pos/tables')).body[0]!
    expect((await other.owner.send('POST', '/v1/pos/bills', { tableId: mine.id, registerId: other.registerId, version: null, cart: { lines: [] } })).code).toBe('NOT_FOUND'); expect((await other.owner.send<AddonGroup[]>('GET', '/v1/addons')).body).toEqual([]); expect((await other.owner.send<KitchenTicket[]>('GET', '/v1/pos/kitchen')).body).toEqual([])
    expect((await other.owner.send('POST', '/v1/products', { nameAr: 'سرقة', addonGroupIds: [(await s.owner.send<AddonGroup[]>('GET', '/v1/addons')).body[0]!.id], variants: [{ sellingPrice: 1 }] })).code).toBe('INVALID_INPUT')
  })
})

describe('a clothes shop', () => {
  it('keeps colour and size apart and gives every piece its own barcode', async () => {
    const s = await shop('t-shirts', 'fashion'), p = await add(s.owner, { nameAr: 'قميص', variants: ['أسود', 'أبيض'].flatMap((c) => ['M', 'L'].map((z) => ({ title: `${c} / ${z}`, options: { اللون: c, المقاس: z }, sellingPrice: 25_000 }))) })
    expect((await s.owner.send<{ made: number }>('POST', `/v1/products/${p.id}/barcodes`)).body.made).toBe(4); const again = (await s.owner.send<Product>('GET', `/v1/products/${p.id}`)).body; expect(new Set(again.variants.map((v) => v.barcode)).size).toBe(4); expect(again.variants[1]!.options).toEqual({ اللون: 'أسود', المقاس: 'L' })
    await receive(s.owner, [{ variantId: p.variants[1]!.id, quantity: 3, lineCost: 30_000 }]); const items = (await s.owner.send<PosStart>('GET', '/v1/pos/start')).body.items; expect(items.map((i) => [i.options['المقاس'], i.available])).toEqual([['M', 0], ['L', 3], ['M', 0], ['L', 0]])
    const online = (await shopper().send<StoreProduct>('GET', `/v1/store/t-shirts/products/${p.id}`)).body; expect(online.variants.map((v) => v.available)).toEqual([false, true, false, false]); expect(online.variants[2]!.options).toEqual({ اللون: 'أبيض', المقاس: 'M' })
  })
})

describe('an electronics shop', () => {
  let s: Shop, phone: Product; const A = '490154203237518', B = 'SN-0002', C = 'SN-0003', id = () => phone.variants[0]!.id
  const find = async (q: string) => (await s.owner.send<Page<Serial>>('GET', `/v1/serials?search=${encodeURIComponent(q)}`)).body.items
  beforeAll(async () => { s = await shop('t-phones', 'technology'); phone = await add(s.owner, { nameAr: 'هاتف', tracksSerials: true, warrantyMonths: 12, variants: [{ sellingPrice: 500_000 }] }) })
  it('takes devices in by number, once each', async () => {
    expect((await receive(s.owner, [{ variantId: id(), quantity: 2, lineCost: 800_000 }])).fields).toEqual({ 'items.0.serials': 'serials_count' }); expect((await receive(s.owner, [{ variantId: id(), quantity: 2, lineCost: 800_000, serials: [A, A] }])).fields).toEqual({ 'items.0.serials': 'serials_count' })
    expect((await receive(s.owner, [{ variantId: id(), quantity: 3, lineCost: 1_200_000, serials: [A, B.toLowerCase(), C] }])).status).toBe(200); expect((await receive(s.owner, [{ variantId: id(), quantity: 1, lineCost: 1, serials: [B] }])).fields).toEqual({ serials: 'serial_taken' }); expect((await find(A))[0]).toMatchObject({ kind: 'imei', status: 'in_stock' })
  })
  it('sells the exact device, prints its number and warranty, and finds it by the customer\'s phone', async () => {
    expect((await sell(s, [{ variantId: id(), quantity: 1 }], 500_000)).code).toBe('SERIALS_NEEDED'); const both = await Promise.all([1, 2].map(() => sell(s, [{ variantId: id(), quantity: 1, serial: A }], 500_000, { customerPhone: '07709998877', customerName: 'سعد' }))); expect(both.map((r) => r.code ?? 'ok').sort()).toEqual(['SERIAL_UNAVAILABLE', 'ok'])
    const sale = both.find((r) => r.status === 200)!.body, ends = sale.items[0]!.warrantyEndsOn!; expect(sale.items[0]!.serial).toBe(A); expect(Number(ends.slice(0, 4))).toBe(Number(day(0).slice(0, 4)) + 1)
    expect((await find('0770999'))[0]).toMatchObject({ serial: A, status: 'sold', saleNumber: sale.number, customer: 'سعد', warrantyEndsOn: ends })
    await s.owner.send('POST', '/v1/pos/returns', { saleId: sale.id, registerId: s.registerId, idempotencyKey: randomUUID(), reason: 'تبديل', items: [{ saleItemId: sale.items[0]!.id, quantity: 1 }] }); expect((await find(A))[0]).toMatchObject({ status: 'in_stock', warrantyEndsOn: null, saleNumber: null })
  })
  it('names the device before an online order leaves', async () => {
    await shopper().send('POST', '/v1/store/t-phones/orders', { lines: [{ variantId: id(), quantity: 1 }], idempotencyKey: randomUUID(), expectedTotal: 505_000, fullName: 'زبون', phone: '07801112233', governorate: 'baghdad', city: 'المنصور' })
    const o = (await s.owner.send<Page<OrderRow>>('GET', '/v1/orders')).body.items[0]!, step = (to: string, serials: string[] = []) => s.owner.send<OrderDetail>('POST', `/v1/orders/${o.id}/step`, { to, serials }); await step('confirmed'); expect((await step('out_for_delivery')).code).toBe('SERIALS_NEEDED')
    expect((await step('out_for_delivery', [B])).body.items[0]).toMatchObject({ tracksSerials: true, serials: [B] }); await step('failed_delivery'); await step('returned'); expect((await find(B))[0]!.status).toBe('in_stock'); expect(await balanced(s.owner)).toBe(true)
  })
  it('does not start or stop numbering while devices are on the shelf', async () => { expect((await s.owner.send('PATCH', `/v1/products/${phone.id}`, { nameAr: 'هاتف', tracksSerials: false, variants: [{ id: id(), sellingPrice: 500_000 }] })).fields).toEqual({ tracksSerials: 'stock_first' }) })
})

describe('goods that expire', () => {
  it('sells what expires first, never what has expired, and writes the rest off', async () => {
    const s = await shop('t-cream', 'cosmetics'), v = (await add(s.owner, { nameAr: 'كريم', tracksBatches: true, variants: [{ sellingPrice: 10_000 }] })).variants[0]!.id
    expect((await receive(s.owner, [{ variantId: v, quantity: 1, lineCost: 1 }])).fields).toEqual({ 'items.0.expiresOn': 'required' })
    for (const [days, quantity] of [[60, 5], [20, 2], [-1, 4]] as const) expect((await receive(s.owner, [{ variantId: v, quantity, lineCost: quantity * 4_000, expiresOn: day(days), batchNumber: `B${days}` }])).status).toBe(200)
    const left = async () => Object.fromEntries((await s.owner.send<Expiring[]>('GET', '/v1/stock/expiring')).body.map((e) => [e.batchNumber, e.quantity])); expect(await left()).toEqual({ 'B-1': 4, B20: 2, B60: 5 }); expect((await s.owner.send<PosStart>('GET', '/v1/pos/start')).body.items[0]!.available).toBe(7)
    const r = await sell(s, [{ variantId: v, quantity: 3 }], 30_000); expect(await left()).toEqual({ 'B-1': 4, B60: 4 }); expect((await sell(s, [{ variantId: v, quantity: 5 }], 50_000)).code).toBe('EXPIRED_STOCK')
    expect((await shopper().send('POST', '/v1/store/t-cream/orders', { lines: [{ variantId: v, quantity: 5 }], idempotencyKey: randomUUID(), expectedTotal: 55_000, fullName: 'زبون', phone: '07801112233', governorate: 'baghdad', city: 'المنصور' })).code).toBe('INSUFFICIENT_STOCK')
    await s.owner.send('POST', '/v1/pos/returns', { saleId: r.body.id, registerId: s.registerId, idempotencyKey: randomUUID(), reason: 'تبديل', items: [{ saleItemId: r.body.items[0]!.id, quantity: 1 }] }); expect((await left()).B20).toBe(1)
    const old = (await s.owner.send<Expiring[]>('GET', '/v1/stock/expiring')).body[0]!; expect(old.days).toBe(-1); expect((await s.owner.send('POST', '/v1/stock/adjust', { variantId: v, quantity: 4, kind: 'expiry', reason: 'منتهي', batchId: old.batchId })).status).toBe(204); expect(await left()).toEqual({ B20: 1, B60: 4 }); expect(await balanced(s.owner)).toBe(true)
  })
})
