import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { totpCode, totpStep } from '@platform/auth'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CHROME, STAFF, startServers, URLS } from './servers.ts'

const shots = process.env.SHOTS_DIR
if (shots) mkdirSync(shots, { recursive: true })
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
let stop: () => void, browser: Browser, admin: Page, owner: Page
const problems: string[] = []

async function open(context: BrowserContext): Promise<Page> {
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${page.url()}: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|409)/.test(m.text())) problems.push(`${page.url()}: ${m.text()}`) })
  return page
}
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: `${shots}/${name}.png` }) } }
/** No serious accessibility failures, and nothing wider than the screen. */
async function check(page: Page, name: string) {
  await page.waitForTimeout(250)
  await page.evaluate(axe)
  const found = await page.evaluate(async () => (await (window as unknown as { axe: { run(o: object): Promise<{ violations: { id: string; impact: string; nodes: { html: string; failureSummary: string }[] }[] }> } }).axe.run({ resultTypes: ['violations'] })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes[0]!.html.slice(0, 160)} ${v.nodes[0]!.failureSummary.slice(0, 200)}`))
  expect(found, name).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} scrolls sideways`).toBeLessThanOrEqual(0)
}
const credentials = async (page: Page) => { const d = page.getByRole('dialog'); await d.getByText('سلّم هذه البيانات الآن').waitFor(); const [business, username, password] = await d.locator('bdi').allInnerTexts(); return { business: business!, username: username!, password: password! } }
async function signIn(page: Page, c: { business: string; username: string; password: string }) {
  await page.goto(`${URLS.dashboard}/login`)
  await page.getByLabel('رمز المتجر').fill(c.business); await page.getByLabel('اسم المستخدم').fill(c.username); await page.getByLabel('كلمة المرور').fill(c.password); await page.getByRole('button', { name: 'دخول' }).click()
}

beforeAll(async () => {
  stop = await startServers()
  browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
  admin = await open(await browser.newContext({ viewport: { width: 1360, height: 860 } })); owner = await open(await browser.newContext({ viewport: { width: 1360, height: 860 } }))
})
afterAll(async () => { await browser?.close(); stop?.() })

describe('Phase 1 in a real browser', () => {
  let staff: { business: string; username: string; password: string }
  it('signs platform staff in with an authenticator app', async () => {
    await admin.goto(URLS.admin); await admin.waitForURL('**/login')
    expect(await admin.evaluate(() => [document.documentElement.lang, document.documentElement.dir])).toEqual(['ar', 'rtl'])
    await check(admin, 'admin login'); await shot(admin, '01-admin-login')
    await admin.getByLabel('البريد الإلكتروني').fill(STAFF.email); await admin.getByLabel('كلمة المرور').fill('wrong password'); await admin.getByRole('button', { name: 'دخول' }).click()
    await admin.getByText('بيانات الدخول غير صحيحة').waitFor()
    await admin.getByLabel('كلمة المرور').fill(STAFF.password); await admin.getByRole('button', { name: 'دخول' }).click()
    await admin.getByRole('heading', { name: 'فعّل التحقق بخطوتين' }).waitFor(); await shot(admin, '02-mfa')
    const secret = (await admin.locator('p[dir=ltr]').innerText()).replace(/\s/g, '')
    await admin.getByLabel('الرمز').fill(totpCode(secret, totpStep())); await admin.getByRole('button', { name: 'تأكيد' }).click()
    await admin.getByRole('button', { name: 'حفظت الرموز، متابعة' }).click()
    await admin.getByRole('heading', { name: 'نظرة عامة' }).waitFor()
  })
  it('adds a plan and creates a merchant', async () => {
    await admin.getByRole('link', { name: 'الباقات' }).click(); await admin.getByRole('button', { name: 'إضافة باقة' }).first().waitFor(); await check(admin, 'plans')
    await admin.getByRole('button', { name: 'إضافة باقة' }).first().click()
    const d = admin.getByRole('dialog')
    for (const [label, value] of [['الاسم بالعربية', 'الأساسية'], ['الاسم بالإنكليزية', 'Basic'], ['رمز الباقة', 'basic'], ['السعر الشهري (د.ع)', '25000'], ['السعر السنوي (د.ع)', '250000'], ['حد الموظفين', '3'], ['حد الفروع', '1'], ['حد المنتجات', '500']] as const) await d.getByLabel(label).fill(value)
    await check(admin, 'plan form'); await shot(admin, '03-plan-form'); await d.getByRole('button', { name: 'إضافة باقة' }).click()
    await admin.getByRole('cell', { name: 'الأساسية', exact: true }).waitFor(); await check(admin, 'plans')
    await admin.getByRole('link', { name: 'المتاجر' }).click(); await admin.getByRole('button', { name: 'إنشاء متجر' }).first().click()
    await d.getByRole('button', { name: 'إنشاء متجر' }).click(); expect(await d.getByText('هذا الحقل مطلوب').count()).toBe(2) // name and owner; the code and phone fields say what a valid value looks like
    for (const [label, value] of [['اسم المتجر', 'بوتيك نور'], ['رمز المتجر', 'noor'], ['الاسم الكامل', 'نور الجبوري'], ['رقم الهاتف', '0770 123 4567']] as const) await d.getByLabel(label, { exact: true }).fill(value)
    await d.getByLabel('نوع النشاط').selectOption('fashion'); await check(admin, 'merchant form'); await shot(admin, '04-merchant-form')
    await d.getByRole('button', { name: 'إنشاء متجر' }).click(); staff = await credentials(admin); await shot(admin, '05-credentials')
    expect(staff.business).toBe('noor'); await admin.getByRole('button', { name: 'تم التسليم' }).click()
    await admin.getByRole('link', { name: 'بوتيك نور' }).waitFor(); await check(admin, 'merchants'); await shot(admin, '06-merchants')
  })
  it('lets the owner in, after choosing their own password', async () => {
    await signIn(owner, staff); await owner.waitForURL('**/password'); await check(owner, 'password')
    await owner.goto(URLS.dashboard); await owner.waitForURL('**/password') // no way around it
    await owner.getByLabel('كلمة المرور الحالية').fill(staff.password); await owner.getByLabel('كلمة المرور الجديدة').fill('shorjah market tea'); await owner.getByRole('button', { name: 'تغيير كلمة المرور' }).click()
    await owner.getByRole('heading', { name: 'جهّز متجرك' }).waitFor(); await owner.getByRole('link', { name: 'الرئيسية' }).click(); await owner.getByRole('heading', { name: 'أهلاً نور الجبوري' }).waitFor(); await owner.getByText('باقي 14 يوماً').waitFor(); await check(owner, 'home'); await shot(owner, '07-home')
  })
  it('adds a cashier who sees only what a cashier may', async () => {
    await owner.getByRole('link', { name: 'الموظفون' }).click(); await owner.getByRole('button', { name: 'إضافة موظف' }).click()
    const d = owner.getByRole('dialog')
    await d.getByLabel('الاسم الكامل').fill('حسين علي'); await d.getByLabel('اسم المستخدم').fill('hussein'); await d.getByLabel('كاشير').check(); await check(owner, 'employee form'); await d.getByRole('button', { name: 'إضافة موظف' }).click()
    const c = await credentials(owner); await owner.getByRole('button', { name: 'تم التسليم' }).click(); await owner.getByRole('button', { name: 'تعديل: حسين علي' }).waitFor(); await check(owner, 'team'); await shot(owner, '08-team')
    const cashier = await open(await browser.newContext())
    await signIn(cashier, c); await cashier.getByLabel('كلمة المرور الحالية').fill(c.password); await cashier.getByLabel('كلمة المرور الجديدة').fill('two sugars please'); await cashier.getByRole('button', { name: 'تغيير كلمة المرور' }).click()
    await cashier.getByRole('heading', { name: 'أهلاً حسين علي' }).waitFor()
    expect(await cashier.getByRole('navigation').getByRole('link').allInnerTexts()).toEqual(['الرئيسية', 'المنتجات', 'معلومات المتجر'])
    await cashier.goto(`${URLS.dashboard}/team`); await cashier.getByText('ليست لديك صلاحية لهذا الإجراء').first().waitFor(); await cashier.context().close()
    await owner.getByRole('tab', { name: 'الأدوار' }).click(); await owner.getByRole('button', { name: 'تعديل: كاشير' }).click(); await check(owner, 'role form'); await shot(owner, '09-role'); await owner.getByRole('button', { name: 'إلغاء' }).click()
  })
  it('saves business info and records it', async () => {
    await owner.getByRole('link', { name: 'معلومات المتجر' }).click(); await owner.getByLabel('رقم واتساب').fill('123'); await owner.getByRole('button', { name: 'حفظ التغييرات' }).click()
    await owner.getByText(/اكتب رقماً صحيحاً/).waitFor(); await owner.getByLabel('رقم واتساب').fill('٠٧٨٠١٢٣٤٥٦٧'); await owner.getByLabel('المحافظة').selectOption('baghdad'); await owner.getByRole('button', { name: 'حفظ التغييرات' }).click()
    await owner.getByText('تم حفظ التغييرات').waitFor(); await owner.reload(); expect(await owner.getByLabel('رقم واتساب').inputValue()).toContain('0780 123 4567'); await check(owner, 'settings'); await shot(owner, '10-settings')
    await owner.getByRole('link', { name: 'سجل النشاط' }).click(); await owner.getByText('السجل سليم ولم يُعدَّل').waitFor(); await owner.getByText('عدّل معلومات المتجر').waitFor(); await check(owner, 'activity'); await shot(owner, '11-activity')
  })
  it('records a renewal, then suspends and cuts access at once', async () => {
    await admin.getByRole('link', { name: 'بوتيك نور' }).click(); await admin.getByRole('button', { name: 'تسجيل دفعة وتجديد' }).click()
    const d = admin.getByRole('dialog'); expect(await d.getByLabel('المبلغ المستلم').inputValue()).toBe('25000')
    await d.getByLabel('المدة').selectOption('annual'); await expect.poll(() => d.getByLabel('المبلغ المستلم').inputValue()).toBe('250000')
    await d.getByRole('button', { name: 'تسجيل دفعة وتجديد' }).click(); await admin.getByRole('cell', { name: /250,000/ }).waitFor(); await check(admin, 'merchant'); await shot(admin, '12-merchant')
    await admin.getByRole('button', { name: 'إيقاف المتجر' }).click(); await d.getByLabel('السبب').fill('طلب صاحب المتجر'); await d.getByRole('button', { name: 'إيقاف المتجر' }).click(); await admin.getByText('سبب الإيقاف: طلب صاحب المتجر').waitFor()
    await owner.goto(URLS.dashboard); await owner.waitForURL('**/login')
    await admin.getByRole('button', { name: 'إعادة التفعيل' }).click(); await d.getByLabel('السبب').fill('تمت التسوية'); await d.getByRole('button', { name: 'إعادة التفعيل' }).click(); await admin.getByText('فعّال').first().waitFor()
    await admin.getByRole('link', { name: 'نظرة عامة' }).click(); await admin.getByText('250,000').waitFor(); await check(admin, 'overview'); await shot(admin, '13-overview')
  })
  it('works in English, in the dark, and on a phone', async () => {
    await admin.getByRole('button', { name: 'English' }).click(); await admin.getByRole('heading', { name: 'Overview' }).waitFor(); await admin.getByRole('button', { name: 'Dark mode' }).click()
    await admin.reload(); expect(await admin.evaluate(() => [document.documentElement.dir, document.documentElement.dataset.theme])).toEqual(['ltr', 'dark'])
    await admin.getByRole('heading', { name: 'Overview' }).waitFor(); await check(admin, 'overview dark'); await shot(admin, '14-overview-dark-en')
    await admin.getByRole('link', { name: 'Merchants', exact: true }).click(); await admin.getByRole('link', { name: 'بوتيك نور' }).waitFor(); await check(admin, 'merchants dark')
    const phone = await open(await browser.newContext({ viewport: { width: 375, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }))
    await signIn(phone, { ...staff, password: 'shorjah market tea' }); await phone.getByRole('heading', { name: 'جهّز متجرك' }).waitFor(); await check(phone, 'phone setup'); await phone.goto(URLS.dashboard); await phone.getByRole('heading', { name: 'أهلاً نور الجبوري' }).waitFor(); await check(phone, 'phone home'); await shot(phone, '15-phone-home')
    for (const [name, file] of [['الموظفون', '16-phone-team'], ['معلومات المتجر', '17-phone-settings']] as const) { await phone.getByRole('button', { name: 'القائمة' }).click(); if (file === '16-phone-team') await shot(phone, '18-phone-menu'); await phone.getByRole('link', { name }).click(); await phone.getByRole('heading', { name }).waitFor(); await check(phone, file); await shot(phone, file) }
    await phone.context().close()
  })
  it('raised no script or security policy errors', () => expect(problems).toEqual([]))
})
