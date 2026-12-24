/**
 * How each trade works. Choosing a business type gives the shop these tools, product fields, option sets and shelves.
 * Tools can be switched on or off later; receipts and barcodes belong to every shop and are not listed.
 */
export const TRADES = ['fashion', 'cosmetics', 'restaurant', 'cafe', 'accessories', 'technology', 'general'] as const
export type Trade = (typeof TRADES)[number]
export const TOOLS = ['tables', 'kitchen', 'addons', 'grid', 'serials', 'warranty', 'expiry'] as const
export type Tool = (typeof TOOLS)[number]
export const LOOKS = ['pulse', 'olive', 'orbit', 'neon', 'glass'] as const
export type Look = (typeof LOOKS)[number]
type Names = readonly [ar: string, en: string]
/** `sets` are ready lists to pick from: letter sizes, number sizes, storage. */
export interface Axis { name: Names; sets: { name: Names; values: readonly string[] }[] }
export interface TradeProfile { tools: readonly Tool[]; tracksStock: boolean; axes: readonly Axis[]; facts: readonly Names[]; shelves: readonly Names[] }

const COLOURS: Axis = { name: ['اللون', 'Colour'], sets: [{ name: ['ألوان شائعة', 'Common colours'], values: ['أسود', 'أبيض', 'رمادي', 'بيج', 'أزرق', 'أحمر', 'أخضر'] }] }
const CUP: Axis = { name: ['الحجم', 'Size'], sets: [{ name: ['ثلاثة أحجام', 'Three sizes'], values: ['صغير', 'وسط', 'كبير'] }] }
export const TRADE: Record<Trade, TradeProfile> = {
  fashion: { tools: ['grid'], tracksStock: true, facts: [['الخامة', 'Material'], ['القصّة', 'Cut'], ['بلد الصنع', 'Made in']], shelves: [['رجالي', 'Men'], ['نسائي', 'Women'], ['أطفال', 'Kids'], ['أحذية', 'Shoes']],
    axes: [COLOURS, { name: ['المقاس', 'Size'], sets: [{ name: ['حروف', 'Letters'], values: ['S', 'M', 'L', 'XL', 'XXL'] }, { name: ['أرقام الملابس', 'Clothing numbers'], values: ['30', '32', '34', '36', '38', '40'] }, { name: ['أحذية', 'Shoes'], values: ['37', '38', '39', '40', '41', '42', '43', '44'] }, { name: ['أعمار الأطفال', 'Kids by age'], values: ['2-3', '4-5', '6-7', '8-9', '10-12'] }] }] },
  cosmetics: { tools: ['grid', 'expiry'], tracksStock: true, facts: [['نوع البشرة', 'Skin type'], ['الحجم', 'Volume'], ['بلد الصنع', 'Made in']], shelves: [['مكياج', 'Makeup'], ['عناية بالبشرة', 'Skin care'], ['شعر', 'Hair'], ['عطور', 'Perfume']],
    axes: [{ name: ['الدرجة', 'Shade'], sets: [{ name: ['درجات البشرة', 'Skin shades'], values: ['فاتح', 'متوسط', 'حنطي', 'داكن'] }] }, { name: ['الحجم', 'Volume'], sets: [{ name: ['عطور', 'Perfume'], values: ['30 مل', '50 مل', '100 مل'] }] }] },
  restaurant: { tools: ['tables', 'kitchen', 'addons'], tracksStock: false, facts: [['المكونات', 'Ingredients'], ['يحتوي على', 'Contains']], shelves: [['مشويات', 'Grills'], ['أطباق رئيسية', 'Mains'], ['مقبلات', 'Starters'], ['مشروبات', 'Drinks']], axes: [CUP] },
  cafe: { tools: ['tables', 'kitchen', 'addons'], tracksStock: false, facts: [['المكونات', 'Ingredients'], ['يحتوي على', 'Contains']], shelves: [['قهوة', 'Coffee'], ['مشروبات باردة', 'Cold drinks'], ['شاي', 'Tea'], ['حلويات', 'Sweets']], axes: [CUP] },
  accessories: { tools: ['grid', 'warranty'], tracksStock: true, facts: [['المادة', 'Material'], ['بلد الصنع', 'Made in']], shelves: [['ساعات', 'Watches'], ['حقائب', 'Bags'], ['خواتم وأساور', 'Rings and bracelets'], ['نظارات', 'Glasses']],
    axes: [COLOURS, { name: ['المقاس', 'Size'], sets: [{ name: ['خواتم', 'Rings'], values: ['16', '17', '18', '19', '20'] }] }] },
  technology: { tools: ['serials', 'warranty', 'grid'], tracksStock: true, facts: [['المعالج', 'Processor'], ['الرام', 'Memory'], ['الشاشة', 'Screen'], ['البطارية', 'Battery'], ['حالة الجهاز', 'Condition']], shelves: [['هواتف', 'Phones'], ['حاسبات', 'Computers'], ['سماعات', 'Audio'], ['شواحن وكفرات', 'Chargers and cases']],
    axes: [COLOURS, { name: ['السعة', 'Storage'], sets: [{ name: ['هواتف', 'Phones'], values: ['128GB', '256GB', '512GB', '1TB'] }] }] },
  general: { tools: ['expiry'], tracksStock: true, facts: [['الماركة', 'Brand'], ['بلد الصنع', 'Made in']], shelves: [['مواد غذائية', 'Food'], ['منظفات', 'Cleaning'], ['أدوات منزلية', 'Home'], ['قرطاسية', 'Stationery']], axes: [COLOURS, CUP] },
}
export const tradeOf = (category: string | null | undefined): Trade => (TRADES as readonly string[]).includes(category ?? '') ? (category as Trade) : 'general'

export interface AddonChoice { id: string; nameAr: string; nameEn: string; price: number; isActive: boolean }
export interface AddonGroup { id: string; nameAr: string; nameEn: string; min: number; max: number; choices: AddonChoice[] }
/** The chosen add-ons of one line, or null when a group's rule is broken or a choice does not belong to this product. */
export function chooseAddons(groups: AddonGroup[], ids: string[]): { extra: number; chosen: AddonChoice[] } | null {
  const chosen: AddonChoice[] = []
  for (const g of groups) { const here = g.choices.filter((c) => c.isActive && ids.includes(c.id)); if (here.length < g.min || here.length > g.max) return null; chosen.push(...here) }
  return chosen.length === ids.length ? { extra: chosen.reduce((s, c) => s + c.price, 0), chosen } : null
}

export interface KitchenLine { variantId: string; name: string; addons: string[]; note: string; quantity: number }
const same = (l: KitchenLine) => JSON.stringify([l.variantId, [...l.addons].sort(), l.note.trim()])
/** What the kitchen must be told: new portions, and portions to stop, compared with what it already has. */
export function kitchenChanges(sent: KitchenLine[], now: KitchenLine[]): { added: KitchenLine[]; cancelled: KitchenLine[] } {
  const left = new Map<string, { line: KitchenLine; n: number }>()
  for (const [list, sign] of [[now, 1], [sent, -1]] as const) for (const l of list) { const e = left.get(same(l)) ?? { line: l, n: 0 }; e.n = Math.round((e.n + sign * l.quantity) * 1000) / 1000; left.set(same(l), e) }
  const pick = (sign: 1 | -1) => [...left.values()].filter((e) => e.n * sign > 0).map((e) => ({ ...e.line, quantity: e.n * sign }))
  return { added: pick(1), cancelled: pick(-1) }
}

/** Phone numbers of devices have 15 digits and a check digit; anything else is an ordinary serial number. */
export function serialKind(serial: string): 'imei' | 'serial' {
  if (!/^\d{15}$/.test(serial)) return 'serial'
  const sum = [...serial].reduce((s, d, i) => { const n = Number(d) * (i % 2 ? 2 : 1); return s + (n > 9 ? n - 9 : n) }, 0)
  return sum % 10 === 0 ? 'imei' : 'serial'
}
export const cleanSerial = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/\s+/g, '').toUpperCase()

/** All combinations of the chosen options, in reading order: every size of the first colour, then the next colour. */
export function combine(axes: { name: string; values: string[] }[]): Record<string, string>[] {
  return axes.filter((a) => a.values.length).reduce<Record<string, string>[]>((all, a) => all.flatMap((o) => a.values.map((v) => ({ ...o, [a.name]: v }))), [{}]).filter((o) => Object.keys(o).length)
}
/** A receipt carries this code, so scanning it at the till opens the sale. */
export const saleCode = (number: number): string => `INV${String(number).padStart(6, '0')}`
export const readSaleCode = (code: string): number | null => { const m = /^INV(\d{6,12})$/i.exec(code.trim()); return m ? Number(m[1]) : null }
/** The same product with other add-ons is another line in a cart. */
export const lineKey = (variantId: string, addons: string[] = []): string => [variantId, ...[...addons].sort()].join('+')
