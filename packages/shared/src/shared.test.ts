import { describe, expect, it } from 'vitest';
import { computeTotals, returnAmount, formatMoney, effectivePrice, D } from './pricing';
import { detectFormat, cleanCode, codeCandidates } from './barcode';
import { normalizeIraqiPhone } from './constants';
import { ROLES } from './permissions';

describe('pricing', () => {
  it('sums lines with item and invoice discounts', () => {
    const t = computeTotals([{ qty: 2, unitPrice: 10000, discount: { type: 'PERCENT', value: 10 } }, { qty: 1, unitPrice: 5000 }], { discount: { type: 'FIXED', value: 3000 } });
    expect(t.subtotal.toNumber()).toBe(25000); expect(t.itemDiscount.toNumber()).toBe(2000); expect(t.total.toNumber()).toBe(20000);
  });
  it('allocates every dinar of the invoice across lines', () => {
    const t = computeTotals([{ qty: 1, unitPrice: 333 }, { qty: 1, unitPrice: 333 }, { qty: 1, unitPrice: 334 }], { discount: { type: 'PERCENT', value: 7 } });
    expect(t.lines.reduce((s, l) => s.plus(l.net), D(0)).toNumber()).toBe(t.total.toNumber());
  });
  it('rounds to the nearest 250 note', () => {
    const t = computeTotals([{ qty: 1, unitPrice: 12375 }], { roundTo: 250 });
    expect(t.total.toNumber()).toBe(12500); expect(t.rounding.toNumber()).toBe(125);
  });
  it('never goes below zero', () => {
    expect(computeTotals([{ qty: 1, unitPrice: 1000 }], { discount: { type: 'FIXED', value: 99999 }, couponDiscount: 500 }).total.toNumber()).toBe(0);
  });
  it('has no floating point drift', () => {
    expect(computeTotals([{ qty: 3, unitPrice: '0.1' }], { decimals: 2 }).total.toString()).toBe('0.3');
  });
  it('partial returns add up to exactly what was paid', () => {
    const a = returnAmount(10000, 3, 0, 1), b = returnAmount(10000, 3, 1, 1), c = returnAmount(10000, 3, 2, 1);
    expect(a.plus(b).plus(c).toNumber()).toBe(10000);
  });
  it('formats IQD', () => { expect(formatMoney(25000)).toBe('25,000 د.ع'); expect(formatMoney(-1500)).toBe('\u200E-1,500 د.ع'); });
  it('picks the right price', () => {
    expect(effectivePrice({ price: 100, salePrice: 80, wholesalePrice: 70 }).toNumber()).toBe(80);
    expect(effectivePrice({ price: 100, salePrice: 80, wholesalePrice: 70 }, true).toNumber()).toBe(70);
  });
});
describe('barcode', () => {
  it('detects formats by check digit', () => {
    expect(detectFormat('4006381333931')).toBe('EAN13'); expect(detectFormat('4006381333932')).toBe('CODE128'); expect(detectFormat('036000291452')).toBe('UPC');
  });
  it('cleans Arabic digits typed by HID scanners', () => expect(cleanCode(' ٤٠٠٦٣٨ ')).toBe('400638'));
  it('matches UPC and EAN forms', () => expect(codeCandidates('036000291452')).toContain('0036000291452'));
});
describe('iraq', () => {
  it('normalizes phones', () => {
    for (const p of ['07701234567', '+964 770 123 4567', '9647701234567', '٠٧٧٠١٢٣٤٥٦٧']) expect(normalizeIraqiPhone(p)).toBe('07701234567');
    expect(normalizeIraqiPhone('12345')).toBeNull();
  });
});
describe('roles', () => it('cashier cannot see profit or void', () => {
  const c = ROLES.find((r) => r.key === 'cashier')!; expect(c.permissions).not.toContain('reports.profit'); expect(c.permissions).not.toContain('sales.void');
}));
