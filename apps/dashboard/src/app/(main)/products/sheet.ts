/** Reads CSV with quotes, commas or semicolons, and line breaks inside quotes. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, ''), first = text.slice(0, text.indexOf('\n') + 1 || undefined), sep = first.split(';').length > first.split(',').length ? ';' : ','
  const rows: string[][] = [[]]; let cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false; else cell += c } else if (c === '"') quoted = true; else if (c === sep) { rows.at(-1)!.push(cell); cell = '' } else if (c === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]) } else if (c !== '\r') cell += c
  }
  rows.at(-1)!.push(cell)
  return rows.filter((r) => r.some((c) => c.trim()))
}
const HEADINGS = { name: ['name', 'product', 'الاسم', 'اسم المنتج', 'المنتج', 'المادة', 'اسم المادة'], category: ['category', 'القسم', 'الفئة', 'الصنف'], barcode: ['barcode', 'الباركود', 'باركود'], sku: ['sku', 'الرمز', 'رمز المنتج'], price: ['price', 'السعر', 'سعر البيع'], cost: ['cost', 'الكلفة', 'التكلفة', 'سعر الشراء'], quantity: ['quantity', 'stock', 'qty', 'الكمية', 'العدد', 'المخزون'] } as const
type Row = Record<'name' | 'category' | 'barcode' | 'sku', string> & Record<'price' | 'cost' | 'quantity', number>
const amount = (s: string) => Number(s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[,،\s]|د\.ع|IQD/g, '')) || 0
/** Matches columns by their heading in either language. Returns null without a name and a price column. */
export function toRows(table: string[][]): Row[] | null {
  const head = (table[0] ?? []).map((h) => h.trim().toLowerCase()), at = (k: keyof typeof HEADINGS) => head.findIndex((h) => (HEADINGS[k] as readonly string[]).includes(h))
  if (at('name') < 0 || at('price') < 0) return null
  const cell = (r: string[], k: keyof typeof HEADINGS) => (at(k) < 0 ? '' : (r[at(k)] ?? '').trim())
  const rows = table.slice(1).filter((r) => cell(r, 'name')).map((r) => ({ name: cell(r, 'name'), category: cell(r, 'category'), barcode: cell(r, 'barcode'), sku: cell(r, 'sku'), price: Math.round(amount(cell(r, 'price'))), cost: Math.round(amount(cell(r, 'cost'))), quantity: amount(cell(r, 'quantity')) }))
  return rows.length ? rows : null
}
