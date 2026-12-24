import { chooseAddons, type AddonChoice, type AddonGroup } from '@platform/commerce'
import type { Tx } from '@platform/database'
import type { CartLine } from '@platform/validation'
import { AppError } from '../common/errors.ts'
import { groupsFor } from './choices.ts'

export interface Good { productId: string; name: string; title: string; sku: string; tracks: boolean; serials: boolean; warranty: number | null; price: number; groups: AddonGroup[] }
/** What the till may sell, with today's prices. */
export async function goodsFor(tx: Tx, ids: string[]): Promise<Map<string, Good>> {
  if (!ids.length) return new Map()
  const rows = await tx.selectFrom('product_variants as v').innerJoin('products as p', 'p.id', 'v.product_id').select(['v.id', 'v.product_id', 'p.name_ar', 'v.title', 'v.sku', 'p.tracks_stock', 'p.tracks_serials', 'p.warranty_months', 'v.selling_price', 'v.discount_price']).where('v.id', 'in', ids).where('v.is_active', '=', true).where('v.deleted_at', 'is', null).where('p.status', '=', 'active').where('p.deleted_at', 'is', null).where('p.visible_in_pos', '=', true).execute()
  const groups = await groupsFor(tx, [...new Set(rows.map((r) => r.product_id))])
  return new Map(rows.map((r) => [r.id, { productId: r.product_id, name: r.name_ar, title: r.title, sku: r.sku, tracks: r.tracks_stock, serials: r.tracks_serials, warranty: r.warranty_months, price: r.discount_price ?? r.selling_price, groups: groups.get(r.product_id) ?? [] }]))
}
export interface Priced { good: Good; unitPrice: number; addons: AddonChoice[] }
export function priceLine(goods: Map<string, Good>, l: Pick<CartLine, 'variantId' | 'addons'>): Priced {
  const good = goods.get(l.variantId); if (!good) throw new AppError('PRICE_CHANGED')
  const picked = chooseAddons(good.groups, l.addons ?? []); if (!picked) throw new AppError('INVALID_INPUT', { addons: 'invalid_addons' })
  return { good, unitPrice: good.price + picked.extra, addons: picked.chosen }
}
