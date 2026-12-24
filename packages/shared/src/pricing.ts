import Decimal from 'decimal.js';

/**
 * حساب الفاتورة: الدالة نفسها تعمل في الكاشير (حتى دون إنترنت) وفي الخادم.
 * الخادم يعيد الحساب دائماً ولا يثق بأرقام المتصفح.
 */
export type Num = number | string | { toString(): string };
export type DiscountInput = { type: 'FIXED' | 'PERCENT'; value: Num } | null | undefined;
export interface PriceLine { qty: Num; unitPrice: Num; discount?: DiscountInput }
export interface PriceOptions {
  discount?: DiscountInput;
  couponDiscount?: Num;
  pointsDiscount?: Num;
  deliveryFee?: Num;
  /** أقرب فئة نقدية للتقريب، مثلاً 250 د.ع. صفر = بلا تقريب */
  roundTo?: Num;
  decimals?: number;
}
export interface LineTotal { gross: Decimal; discount: Decimal; total: Decimal; net: Decimal }
export interface Totals {
  lines: LineTotal[]; subtotal: Decimal; itemDiscount: Decimal; discount: Decimal; couponDiscount: Decimal;
  pointsDiscount: Decimal; deliveryFee: Decimal; rounding: Decimal; total: Decimal; allDiscounts: Decimal;
}

export const D = (v: Num | null | undefined) => new Decimal(v == null || v === '' ? 0 : v.toString());
const clamp = (v: Decimal, max: Decimal) => Decimal.max(0, Decimal.min(v, max));

export function discountAmount(base: Decimal, d: DiscountInput, decimals = 0): Decimal {
  if (!d) return D(0);
  const raw = d.type === 'PERCENT' ? base.mul(D(d.value)).div(100) : D(d.value);
  return clamp(raw.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP), base);
}

export function computeTotals(input: PriceLine[], o: PriceOptions = {}): Totals {
  const dp = o.decimals ?? 0;
  const lines = input.map((l) => {
    const gross = D(l.qty).mul(D(l.unitPrice)).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
    const discount = discountAmount(gross, l.discount, dp);
    const total = gross.minus(discount);
    return { gross, discount, total, net: total };
  });
  const subtotal = lines.reduce((s, l) => s.plus(l.gross), D(0));
  const itemDiscount = lines.reduce((s, l) => s.plus(l.discount), D(0));
  const afterItems = subtotal.minus(itemDiscount);
  const discount = discountAmount(afterItems, o.discount, dp);
  const couponDiscount = clamp(D(o.couponDiscount), afterItems.minus(discount));
  const pointsDiscount = clamp(D(o.pointsDiscount), afterItems.minus(discount).minus(couponDiscount));
  const invoiceDiscount = discount.plus(couponDiscount).plus(pointsDiscount);
  const goods = afterItems.minus(invoiceDiscount);
  const deliveryFee = D(o.deliveryFee);
  const exact = goods.plus(deliveryFee);
  const step = D(o.roundTo);
  const total = step.gt(0) ? exact.div(step).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).mul(step) : exact;
  const rounding = total.minus(exact);

  // توزيع خصم الفاتورة على الأسطر بالتناسب، والفرق على آخر سطر، كي يكون المرتجع بالقيمة المدفوعة فعلاً
  const pool = goods.plus(rounding);
  let left = pool;
  const lastIdx = lines.reduce((k, l, i) => (l.total.gt(0) ? i : k), -1);
  lines.forEach((l, i) => {
    if (afterItems.isZero()) { l.net = D(0); return; }
    l.net = i === lastIdx ? left : l.total.mul(pool).div(afterItems).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
    left = left.minus(l.net);
  });
  return { lines, subtotal, itemDiscount, discount, couponDiscount, pointsDiscount, deliveryFee, rounding, total, allDiscounts: itemDiscount.plus(invoiceDiscount) };
}

/** قيمة مرتجع سطر: نسبة من الصافي المدفوع، والقطعة الأخيرة تأخذ الباقي كي لا يضيع فرق التقريب */
export function returnAmount(net: Num, qty: Num, alreadyReturned: Num, returning: Num, decimals = 0): Decimal {
  const part = (q: Decimal) => D(net).mul(q).div(D(qty)).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
  return part(D(alreadyReturned).plus(D(returning))).minus(part(D(alreadyReturned)));
}

/** سعر البيع الفعلي للنسخة */
export function effectivePrice(v: { price: Num; salePrice?: Num | null; wholesalePrice?: Num | null }, wholesale = false): Decimal {
  if (wholesale && v.wholesalePrice != null && D(v.wholesalePrice).gt(0)) return D(v.wholesalePrice);
  if (v.salePrice != null && D(v.salePrice).gt(0) && D(v.salePrice).lt(D(v.price))) return D(v.salePrice);
  return D(v.price);
}

export interface MoneyFormat { decimals?: number; currencyLabelAr?: string; currencyLabelEn?: string }
export function formatMoney(v: Num | null | undefined, f: MoneyFormat = {}, locale: 'ar' | 'en' = 'ar'): string {
  const [i, frac] = D(v).toFixed(f.decimals ?? 0).split('.');
  const neg = i.startsWith('-');
  const n = i.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? '.' + frac : '');
  const label = locale === 'ar' ? (f.currencyLabelAr ?? 'د.ع') : (f.currencyLabelEn ?? 'IQD');
  return `${neg ? '\u200E-' : ''}${n} ${label}`; // LRM يبقي إشارة السالب يسار الرقم في النص العربي
}
