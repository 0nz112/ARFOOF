import { randomUUID } from 'node:crypto'
import { hashPassword } from '@platform/auth'
import { createPlatformDatabase, sql } from '@platform/database'
import { DEFAULT_ROLES } from '@platform/permissions'
import { ALL_THEMES } from '@platform/themes'
import { chromium, type Browser, type Page } from 'playwright-core'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { check, open, problems, shot } from './browser.ts'
import { CHROME, startServers, URLS } from './servers.ts'

let stop: () => void, browser: Browser, owner: Page, till: Page
const desk = { viewport: { width: 1360, height: 860 } }, phone = { viewport: { width: 375, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, dialog = (p: Page) => p.getByRole('dialog')
async function signIn(page: Page, url: string) { await page.goto(`${url}/login`); await page.getByLabel('رمز المتجر').fill('rafidain'); await page.getByLabel('اسم المستخدم').fill('owner'); await page.getByLabel('كلمة المرور').fill('two rivers one shop'); await page.getByRole('button', { name: 'دخول' }).click() }
beforeAll(async () => {
  stop = await startServers('trade@platform.test'); const db = createPlatformDatabase(inject('platform'), 1), passwordHash = await hashPassword('two rivers one shop')
  await db.transaction(async (tx) => {
    const plan = await tx.insertInto('subscription_plans').values({ code: `t${randomUUID().slice(0, 6)}`, name_ar: 'كاملة', name_en: 'Full', monthly_price: 1, annual_price: 1, is_active: false }).returning('id').executeTakeFirstOrThrow(), { id } = await tx.insertInto('tenants').values({ slug: 'rafidain', name: 'متجر الرافدين', status: 'active' }).returning('id').executeTakeFirstOrThrow()
    await tx.insertInto('subscriptions').values({ tenant_id: id, plan_id: plan.id, billing_cycle: 'annual', starts_at: sql`now()`, ends_at: sql`now() + interval '1 year'` }).execute()
    await sql`select provision_tenant(${id}, ${JSON.stringify({ username: 'owner', fullName: 'ليث الربيعي', phone: '+9647701234567', passwordHash })}::jsonb, ${JSON.stringify(DEFAULT_ROLES)}::jsonb)`.execute(tx)
  })
  // The owner has already chosen their own password.
  const pg = await import('pg'), c = new pg.default.Client({ connectionString: inject('admin') }); await c.connect(); await c.query('update users set must_change_password = false'); await c.end(); await db.close()
  browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--kiosk-printing'] }); owner = await open(await browser.newContext(desk)); till = await open(await browser.newContext(desk))
})
afterAll(async () => { await browser?.close(); stop?.() })

describe('a shop from empty to its first sales', () => {
  it('is set up in three steps', async () => {
    await signIn(owner, URLS.dashboard); await owner.getByRole('radio', { name: 'أزياء وملابس' }).click(); await owner.getByLabel('العنوان').fill('الكرادة، شارع 62'); await check(owner, 'setup 1'); await owner.getByRole('button', { name: 'متابعة' }).click()
    await owner.getByRole('radio', { name: /نبض/ }).waitFor(); await owner.getByRole('button', { name: 'متابعة' }).click(); expect(await owner.getByRole('button', { name: 'اختيار هذا القالب' }).count()).toBe(3); await check(owner, 'setup 2'); await shot(owner, 't01-setup'); await owner.getByRole('button', { name: 'اختيار هذا القالب' }).nth(2).click(); await owner.getByRole('button', { name: 'متابعة' }).click(); await owner.getByRole('button', { name: 'افتح المتجر' }).click(); await owner.getByText('متجرك جاهز').waitFor(); await owner.getByText(`${URLS.store}/s/rafidain`).waitFor(); await check(owner, 'setup done')
  })
  it('adds a product with options, a barcode and a photo, then receives stock', async () => {
    await owner.getByRole('link', { name: 'إضافة منتج' }).click(); await owner.getByRole('button', { name: 'إضافة منتج' }).first().click(); const d = dialog(owner)
    await d.getByLabel('اسم المنتج').fill('قميص كتان'); await d.getByLabel('سعر البيع').fill('35000'); await d.getByLabel('الباركود').fill('6291041500213'); await d.getByLabel('منتج مميز').check(); await d.getByLabel('الوصف').fill('كتان خفيف يناسب صيف بغداد.'); await check(owner, 'product form'); await d.getByRole('button', { name: 'إضافة منتج' }).click()
    await d.getByText('تعديل المنتج').waitFor(); const photo = await sharp({ create: { width: 900, height: 1100, channels: 3, background: '#7d8f6e' } }).jpeg().toBuffer(); await d.locator('input[type=file]').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: photo }); await d.locator('img').first().waitFor(); await shot(owner, 't02-product'); await d.getByRole('button', { name: 'حفظ التغييرات' }).click(); await dialog(owner).waitFor({ state: 'detached' }); await check(owner, 'products')
    for (const [name, price] of [['حذاء جلد', '60000'], ['حزام', '15000']] as const) { await owner.getByRole('button', { name: 'إضافة منتج' }).first().click(); await d.getByLabel('اسم المنتج').fill(name); await d.getByLabel('سعر البيع').fill(price); await d.getByRole('button', { name: 'إضافة منتج' }).click(); await d.getByText('تعديل المنتج').waitFor(); await d.getByRole('button', { name: 'إنشاء باركود' }).click(); await expect.poll(() => d.getByLabel('الباركود').inputValue()).toMatch(/^2\d{12}$/); await d.getByRole('button', { name: 'إلغاء' }).click(); await d.waitFor({ state: 'detached' }) }
    await owner.getByRole('link', { name: 'المخزون' }).click(); await owner.getByRole('button', { name: 'استلام بضاعة' }).click()
    for (const [name, q, cost] of [['قميص', '10', '180000'], ['حذاء', '5', '200000'], ['حزام', '20', '100000']] as const) { await d.getByLabel('ابحث عن منتج أو امسح الباركود').fill(name); await d.getByRole('button', { name: new RegExp(name) }).first().click(); await d.getByLabel('الكمية').last().fill(q); await d.getByLabel('كلفة السطر كاملة').last().fill(cost) }
    await check(owner, 'receive'); await shot(owner, 't03-receive'); await d.getByRole('button', { name: 'استلام بضاعة' }).click(); await owner.getByRole('cell', { name: '+20' }).waitFor(); await check(owner, 'stock')
    await owner.getByRole('link', { name: 'المنتجات' }).click(); await owner.getByRole('checkbox', { name: 'حزام' }).check(); await owner.getByRole('button', { name: 'طباعة ملصقات' }).click(); expect(await dialog(owner).locator('.label').count()).toBe(20); await check(owner, 'labels'); await dialog(owner).getByRole('button', { name: 'إغلاق' }).click()
  })
  it('takes an order from a phone and hears about it at once', async () => {
    await owner.getByRole('link', { name: 'طلبات المتجر' }).click(); await owner.getByText('لا توجد طلبات هنا').waitFor(); await owner.waitForTimeout(1500)
    const shopper = await open(await browser.newContext(phone)); await shopper.goto(`${URLS.store}/s/rafidain`); await shopper.getByRole('heading', { level: 1 }).waitFor(); await check(shopper, 'store home'); await shot(shopper, 't04-store-phone', true)
    await shopper.getByRole('link', { name: /قميص كتان/ }).first().click(); await shopper.getByRole('button', { name: 'أضف إلى السلة', exact: true }).click(); await check(shopper, 'store product'); await shot(shopper, 't05-store-product'); await shopper.getByRole('main').getByRole('link', { name: 'السلة' }).click(); await shopper.getByRole('button', { name: '+' }).click(); await shopper.getByText('70,000').first().waitFor(); await check(shopper, 'cart'); await shopper.getByRole('link', { name: 'إتمام الطلب' }).click()
    await shopper.getByRole('button', { name: 'تأكيد الطلب' }).click(); await shopper.getByText('هذا الحقل مطلوب').first().waitFor(); await shopper.getByLabel('الاسم الكامل').fill('مريم حسين'); await shopper.getByLabel('رقم الهاتف').first().fill('0781 222 3344'); await shopper.getByLabel('المدينة أو المنطقة').fill('المنصور'); await shopper.getByText('75,000').waitFor(); await check(shopper, 'checkout'); await shot(shopper, 't06-checkout', true); await shopper.getByRole('button', { name: 'تأكيد الطلب' }).click()
    await shopper.getByRole('heading', { name: 'وصلنا طلبك' }).waitFor(); await check(shopper, 'tracking'); await shot(shopper, 't07-placed'); await owner.getByText('طلب جديد من مريم حسين').waitFor({ timeout: 15_000 }); await owner.getByRole('button', { name: /مريم حسين/ }).click(); await check(owner, 'order'); await shot(owner, 't08-order')
    for (const step of ['تأكيد الطلب', 'بدء التجهيز', 'تسليم للتوصيل', 'وصل للزبون', 'استلمت المبلغ من التوصيل']) await dialog(owner).getByRole('button', { name: step }).click(); await dialog(owner).getByText('استُلم المبلغ').waitFor(); await shopper.reload(); await shopper.getByText('تم التسليم').first().waitFor(); await shopper.context().close(); await dialog(owner).getByRole('button', { name: 'إغلاق' }).click()
  })
  it('sells at the till by scanning, prints, and returns', async () => {
    await signIn(till, URLS.pos); await till.getByLabel('النقد في الدرج').fill('100000'); await check(till, 'open shift'); await till.getByRole('button', { name: 'فتح الوردية' }).click(); await till.getByRole('button', { name: /حذاء جلد/ }).waitFor(); await check(till, 'till')
    await till.keyboard.type('6291041500213', { delay: 5 }); await till.keyboard.press('Enter'); await till.getByRole('button', { name: /حذاء جلد/ }).click(); await till.getByRole('button', { name: /تحصيل/ }).click(); await dialog(till).getByRole('button', { name: /100,000/ }).click(); await dialog(till).getByText(/^\u200e5,000/).waitFor(); await check(till, 'pay'); await shot(till, 't09-pay'); await dialog(till).getByRole('button', { name: 'تأكيد الدفع وطباعة الوصل' }).click()
    await till.getByText('تم البيع').first().waitFor(); await till.getByText('فاتورة 1', { exact: true }).first().waitFor(); await check(till, 'receipt'); await shot(till, 't10-receipt'); await till.getByRole('button', { name: 'بيع جديد' }).click()
    await till.getByRole('button', { name: 'المبيعات والإرجاع' }).click(); await dialog(till).getByRole('button', { name: /فاتورة 1/ }).click(); await dialog(till).getByRole('button', { name: 'إرجاع' }).click(); await dialog(till).getByLabel(/الكمية المرتجعة: حذاء/).fill('1'); await dialog(till).getByLabel('سبب الإرجاع').fill('مقاس غير مناسب'); await dialog(till).getByText('60,000').last().waitFor(); await check(till, 'return'); await dialog(till).getByRole('button', { name: 'تنفيذ الإرجاع' }).click(); await till.getByText(/أُعيد/).first().waitFor(); await till.keyboard.press('Escape'); await till.keyboard.press('Escape')
  })
  it('keeps selling without internet, even after a reload, and sends the sale once', async () => {
    await expect.poll(() => till.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 15_000 }).toBe(true); await till.reload(); await till.getByRole('button', { name: /حزام/ }).waitFor()
    await till.context().setOffline(true); await till.reload(); await till.getByText(/لا يوجد إنترنت/).waitFor({ timeout: 30_000 }); await till.getByRole('button', { name: /حزام/ }).click(); await till.getByRole('button', { name: /تحصيل/ }).click(); await dialog(till).getByRole('button', { name: 'تأكيد الدفع وطباعة الوصل' }).click(); await till.getByText('بانتظار الرقم').first().waitFor(); await till.getByText('1 بانتظار الإرسال').waitFor(); await shot(till, 't11-offline')
    await till.context().setOffline(false); await till.getByText('1 بانتظار الإرسال').waitFor({ state: 'detached', timeout: 30_000 }); await till.getByRole('button', { name: 'بيع جديد' }).click(); await till.getByRole('button', { name: 'المبيعات والإرجاع' }).click(); await dialog(till).getByRole('button', { name: /فاتورة 2/ }).waitFor(); expect(await dialog(till).getByRole('button', { name: /فاتورة 3/ }).count()).toBe(0); await till.keyboard.press('Escape')
  })
  it('closes the shift to the dinar and reports the day', async () => {
    await till.getByRole('button', { name: /^القائمة:/ }).click(); await dialog(till).getByRole('button', { name: 'إغلاق الوردية' }).click(); await dialog(till).getByLabel('النقد المعدود').fill('150000'); await dialog(till).getByRole('button', { name: 'إغلاق الوردية' }).click(); await dialog(till).getByText('مطابق').waitFor(); await check(till, 'closed'); await shot(till, 't12-closed')
    await owner.getByRole('link', { name: 'التقارير' }).click(); await owner.getByText('الحسابات متوازنة').waitFor(); await owner.getByText('120,000').first().waitFor(); await check(owner, 'reports'); await shot(owner, 't13-reports', true); await owner.getByRole('link', { name: 'المتجر الإلكتروني' }).click(); await owner.getByRole('img', { name: `${URLS.store}/s/rafidain` }).waitFor(); await check(owner, 'store settings'); await shot(owner, 't14-store', true); await owner.getByRole('link', { name: 'المصاريف' }).click(); await owner.getByText('لا توجد مصاريف').waitFor(); await check(owner, 'expenses')
  })
  it('fits the till on a phone', async () => { const m = await open(await browser.newContext(phone)); await signIn(m, URLS.pos); await m.getByLabel('النقد في الدرج').fill('0'); await m.getByRole('button', { name: 'فتح الوردية' }).click(); await m.getByRole('button', { name: /حزام/ }).click(); await check(m, 'till phone'); await shot(m, 't15-till-phone'); await m.getByRole('button', { name: /الفاتورة/ }).click(); await m.getByRole('button', { name: /تحصيل/ }).waitFor(); await check(m, 'till phone cart'); await m.context().close() })
})
describe('templates', () => {
  it.each(ALL_THEMES.map((t) => t.key))('%s works on desktop and phone', async (key) => {
    const page = await open(await browser.newContext(desk)); await page.goto(`${URLS.store}/preview/${key}`); await page.getByRole('heading', { level: 1 }).waitFor(); await page.evaluate(() => document.fonts.ready); await check(page, key); await shot(page, `theme-${key}`)
    await page.locator('.card').first().click(); await page.getByRole('button', { name: 'أضف إلى السلة', exact: true }).waitFor(); await check(page, `${key} product`); await page.goto(`${URLS.store}/preview/${key}/products`); await check(page, `${key} list`); await page.setViewportSize({ width: 375, height: 780 }); await page.goto(`${URLS.store}/preview/${key}`); await check(page, `${key} phone`); await page.context().close()
  })
  it('installs as the shop\'s own app and hides shops that do not exist', async () => {
    const page = await open(await browser.newContext()), m = await (await page.request.get(`${URLS.store}/s/rafidain/manifest.webmanifest`)).json() as { name: string; scope: string; icons: { src: string }[] }; expect(m).toMatchObject({ name: 'متجر الرافدين', scope: '/s/rafidain/' }); const icon = await page.request.get(URLS.store + m.icons[0]!.src); expect(icon.headers()['content-type']).toBe('image/png'); expect((await sharp(await icon.body()).metadata()).width).toBe(192)
    for (const path of ['/s/no-such-shop', '/s/~simple-shop/../x', '/', '/s/rafidain/track/guess']) expect((await page.request.get(URLS.store + path)).url(), path).toBeTruthy(); expect((await page.request.get(`${URLS.store}/s/no-such-shop`)).status()).toBe(404); expect((await page.request.get(`${URLS.store}/api/v1/orders`)).status()).toBe(404); await page.context().close()
  })
})
it('raised no script or security policy errors', () => expect(problems).toEqual([]))
