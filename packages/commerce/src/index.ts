/**
 * Money and barcode rules shared by the API, the POS and the storefront. The API always recomputes; the screens use the
 * same code so that what a cashier sees is what gets recorded. Money is whole minor units. Quantities allow 3 decimals.
 */
const milli = (quantity: number): bigint => {
  const m = Math.round(quantity * 1000)
  if (!Number.isSafeInteger(m) || Math.abs(m / 1000 - quantity) > 1e-9) throw new RangeError(`quantity ${quantity} has more than 3 decimals`)
  return BigInt(m)
}
/** Round half away from zero, exactly as PostgreSQL's round() does on numeric. */
const divide = (a: bigint, b: bigint): number => { const neg = a < 0n !== b < 0n, x = a < 0n ? -a : a, y = b < 0n ? -b : b, r = (2n * x + y) / (2n * y); return Number(neg ? -r : r) }
export const lineGross = (unitPrice: number, quantity: number): number => divide(BigInt(unitPrice) * milli(quantity), 1000n)

export interface Line { unitPrice: number; quantity: number; discount: number }
export interface Totals { subtotal: number; lineDiscount: number; invoiceDiscount: number; rounding: number; total: number }
/** `step` rounds the amount to pay to a coin or note that exists (250 dinars by default). 0 turns rounding off. */
export function saleTotals(lines: Line[], invoiceDiscount: number, step: number): Totals {
  const subtotal = lines.reduce((s, l) => s + lineGross(l.unitPrice, l.quantity), 0), lineDiscount = lines.reduce((s, l) => s + l.discount, 0), due = subtotal - lineDiscount - invoiceDiscount
  const total = step > 0 ? divide(BigInt(due), BigInt(step)) * step : due
  return { subtotal, lineDiscount, invoiceDiscount, rounding: total - due, total }
}
/** Splits an amount over weights so that the parts always add up to it exactly. */
export function allocate(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + BigInt(b), 0n)
  if (sum === 0n) return weights.map(() => 0)
  let running = 0n, given = 0
  return weights.map((w) => { running += BigInt(w); const upTo = divide(BigInt(amount) * running, sum), part = upTo - given; given = upTo; return part })
}
/** What is owed for returning `now` more units of a line worth `amount`, after `before` units were already returned. */
export const partial = (amount: number, total: number, before: number, now: number): number =>
  divide(BigInt(amount) * milli(before + now), milli(total)) - divide(BigInt(amount) * milli(before), milli(total))
export const expectedCash = (opening: number, movements: { kind: string; amount: number }[]): number =>
  movements.reduce((s, m) => s + (m.kind === 'sale' || m.kind === 'deposit' ? m.amount : -m.amount), opening)

export type OrderStatus = 'new' | 'pending_confirmation' | 'confirmed' | 'preparing' | 'out_for_delivery' | 'delivered' | 'cancelled' | 'failed_delivery' | 'returned'
export const ORDER_NEXT: Record<OrderStatus, OrderStatus[]> = {
  new: ['confirmed', 'pending_confirmation', 'cancelled'], pending_confirmation: ['confirmed', 'cancelled'], confirmed: ['preparing', 'out_for_delivery', 'cancelled'], preparing: ['out_for_delivery', 'cancelled'],
  out_for_delivery: ['delivered', 'failed_delivery'], failed_delivery: ['out_for_delivery', 'returned'], delivered: ['returned'], cancelled: [], returned: [],
}
export interface FeeRule { governorate: string; city: string; district: string; fee: number; minOrder: number; freeFrom: number | null }
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** The most specific matching area wins: district, then city, then the whole governorate. */
export function deliveryRule(rules: FeeRule[], to: { governorate: string; city: string; district: string }): FeeRule | null {
  const score = (r: FeeRule) => (r.governorate !== to.governorate || (r.city && !same(r.city, to.city)) || (r.district && !same(r.district, to.district)) ? -1 : (r.city ? 1 : 0) + (r.district ? 2 : 0))
  return rules.map((r) => [score(r), r] as const).filter(([s]) => s >= 0).sort((a, b) => b[0] - a[0])[0]?.[1] ?? null
}
export const deliveryFee = (rule: FeeRule, goods: number): number => (rule.freeFrom !== null && goods >= rule.freeFrom ? 0 : rule.fee)

export type Symbology = 'ean13' | 'ean8' | 'upca' | 'code128'
const checkDigit = (digits: string): number => { const s = [...digits].reverse().reduce((a, d, i) => a + Number(d) * (i % 2 ? 1 : 3), 0); return (10 - (s % 10)) % 10 }
/** Cleans a scanned or typed code and says what kind it is, or returns null when it cannot be a barcode. */
export function readBarcode(input: string): { code: string; symbology: Symbology } | null {
  const code = input.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).trim()
  const kind = ({ 13: 'ean13', 8: 'ean8', 12: 'upca' } as Record<number, Symbology>)[code.length]
  if (/^\d+$/.test(code) && kind && checkDigit(code.slice(0, -1)) === Number(code.at(-1))) return { code, symbology: kind }
  return /^[\x21-\x7e]{4,48}$/.test(code) ? { code, symbology: 'code128' } : null
}
/** In-store codes start with 2, a range EAN reserves for shops, so they never clash with a manufacturer's code. */
export const internalBarcode = (serial: number): string => { const body = `2${String(serial).padStart(11, '0')}`; return body + String(checkDigit(body)) }
export * from './trades.ts'
