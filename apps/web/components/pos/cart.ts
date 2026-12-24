import { computeTotals, D } from '@rufuf/shared';
import type { PosItem } from '@/lib/offline';
import { uuid } from '@/lib/api';

export interface Disc { type: 'FIXED' | 'PERCENT'; value: number }
export interface Line { variantId: string; name: string; label: string; sku: string; image: string | null; unit: string; price: number; wholesale: number | null; override?: number; qty: number; discount?: Disc | null }
export interface Cart { id: string; lines: Line[]; discount?: Disc | null; customer?: any; coupon?: { code: string; amount: number } | null; points: number; note: string; exchange?: { saleId: string; number: string; items: { saleItemId: string; qty: number }[]; credit: number; reason: string; restock: boolean } }
export const newCart = (): Cart => ({ id: uuid(), lines: [], points: 0, note: '' });
export const priceOf = (l: Line, wholesale?: boolean) => l.override ?? (wholesale && l.wholesale ? l.wholesale : l.price);
export function totals(c: Cart, st: any) {
  const w = c.customer?.isWholesale;
  return computeTotals(c.lines.map((l) => ({ qty: l.qty, unitPrice: priceOf(l, w), discount: l.discount })), { discount: c.discount, couponDiscount: c.coupon?.amount, pointsDiscount: D(st.loyaltyPointValue ?? 0).mul(c.points), roundTo: st.cashRounding, decimals: st.decimals });
}
export const lineOf = (i: PosItem, qty = 1): Line => ({ variantId: i.id, name: i.name, label: i.label, sku: i.sku, image: i.image, unit: i.unit, price: Number(i.price), wholesale: i.wholesalePrice == null ? null : Number(i.wholesalePrice), qty });
export function addTo(c: Cart, i: PosItem, qty = 1): Cart {
  const k = c.lines.findIndex((l) => l.variantId === i.id);
  if (k < 0) return { ...c, lines: [lineOf(i, qty), ...c.lines], coupon: null };
  const l = c.lines[k]; return { ...c, coupon: null, lines: [{ ...l, qty: D(l.qty).plus(qty).toNumber() }, ...c.lines.filter((_, j) => j !== k)] };
}
