import { describe, expect, it } from 'vitest'
import { allocate, deliveryFee, deliveryRule, expectedCash, internalBarcode, lineGross, partial, readBarcode, saleTotals, type FeeRule } from '../src/index.ts'

describe('sale totals', () => {
  it('adds, discounts and rounds to a real note', () => {
    expect(saleTotals([{ unitPrice: 12_600, quantity: 2, discount: 200 }, { unitPrice: 3_000, quantity: 1.25, discount: 0 }], 500, 250)).toEqual({ subtotal: 28_950, lineDiscount: 200, invoiceDiscount: 500, rounding: 0, total: 28_250 })
    expect(saleTotals([{ unitPrice: 1_100, quantity: 1, discount: 0 }], 0, 250)).toMatchObject({ rounding: -100, total: 1_000 })
    expect(saleTotals([{ unitPrice: 1_100, quantity: 1, discount: 0 }], 0, 0).total).toBe(1_100)
  })
  it('prices weighed goods exactly', () => { expect(lineGross(8_000, 0.335)).toBe(2_680); expect(lineGross(1, 0.5)).toBe(1); expect(() => lineGross(1, 0.12345)).toThrow() })
})
it('splits amounts without losing a dinar', () => {
  for (const [amount, weights] of [[100, [1, 1, 1]], [9_999, [5_000, 3, 0, 7_777]], [0, [1, 2]], [5, [0, 0]]] as [number, number[]][]) {
    const parts = allocate(amount, weights); expect(parts.reduce((a, b) => a + b, 0)).toBe(weights.some(Boolean) ? amount : 0)
  }
})
it('refunds a line in pieces that add up to the whole', () => { const p = [partial(10_000, 3, 0, 1), partial(10_000, 3, 1, 1), partial(10_000, 3, 2, 1)]; expect(p.reduce((a, b) => a + b, 0)).toBe(10_000); expect(p[0]).toBe(3_333) })
it('computes the cash that should be in the drawer', () => expect(expectedCash(50_000, [{ kind: 'sale', amount: 30_000 }, { kind: 'refund', amount: 5_000 }, { kind: 'withdrawal', amount: 20_000 }, { kind: 'deposit', amount: 1_000 }, { kind: 'expense', amount: 500 }])).toBe(55_500))
it('charges delivery by the most specific area', () => {
  const r = (city: string, district: string, fee: number, freeFrom: number | null = null): FeeRule => ({ governorate: 'baghdad', city, district, fee, minOrder: 0, freeFrom }), rules = [r('', '', 5_000, 100_000), r('الكرادة', '', 3_000), r('الكرادة', 'عرصات', 2_000)]
  const to = (city: string, district = '') => deliveryRule(rules, { governorate: 'baghdad', city, district })
  expect([to('المنصور')?.fee, to('الكرادة')?.fee, to('الكرادة', 'عرصات')?.fee]).toEqual([5_000, 3_000, 2_000]); expect(deliveryRule(rules, { governorate: 'basra', city: '', district: '' })).toBeNull()
  expect(deliveryFee(rules[0]!, 99_999)).toBe(5_000); expect(deliveryFee(rules[0]!, 100_000)).toBe(0)
})
it('recognises barcodes and makes valid in-store ones', () => {
  expect(readBarcode(' 6291041500213 ')).toEqual({ code: '6291041500213', symbology: 'ean13' }); expect(readBarcode('٦٢٩١٠٤١٥٠٠٢١٣')?.code).toBe('6291041500213'); expect(readBarcode('036000291452')?.symbology).toBe('upca'); expect(readBarcode('96385074')?.symbology).toBe('ean8')
  expect(readBarcode('6291041500214')?.symbology).toBe('code128'); expect(readBarcode('ab')).toBeNull(); expect(readBarcode('نص عربي')).toBeNull(); expect(readBarcode(internalBarcode(42))?.symbology).toBe('ean13')
})
