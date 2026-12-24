import { chooseAddons, lineGross, lineKey, type AddonGroup } from '@platform/commerce'
import type { CartLine, PosItem, PosStart } from '@platform/validation'

export interface Line { key: string; variantId: string; quantity: number; discount: number; addons: string[]; note: string; serial: string | null }
/** The same product with other add-ons, another note or its own serial number is a line of its own. */
export const makeLine = (l: CartLine): Line => ({ variantId: l.variantId, quantity: l.quantity, discount: l.discount ?? 0, addons: l.addons ?? [], note: l.note ?? '', serial: l.serial ?? null, key: [lineKey(l.variantId, l.addons), l.note ?? '', l.serial ?? ''].join('|') })
export const bare = ({ key: _k, ...l }: Line) => l
export interface Row extends Line { item: PosItem; unitPrice: number; title: string; total: number }
export const groupsOf = (item: PosItem, all: AddonGroup[]): AddonGroup[] => item.addonGroupIds.flatMap((id) => all.find((g) => g.id === id) ?? [])
/** Prices here are for the cashier's eyes; the server works them out again. */
export function rowOf(l: Line, item: PosItem, groups: AddonGroup[]): Row {
  const picked = chooseAddons(groupsOf(item, groups), l.addons), unitPrice = item.price + (picked?.extra ?? 0)
  return { ...l, item, unitPrice, title: [item.title, ...(picked?.chosen ?? []).map((c) => c.nameAr)].filter(Boolean).join('، '), total: lineGross(unitPrice, l.quantity) - l.discount }
}
/** One card per product, with its options behind it. */
export interface Group { id: string; name: string; nameEn: string; image: string | null; items: PosItem[]; price: number; available: number | null }
export function groupItems(items: PosItem[]): Group[] {
  const out = new Map<string, Group>()
  for (const i of items) {
    const g = out.get(i.productId); if (!g) { out.set(i.productId, { id: i.productId, name: i.name, nameEn: i.nameEn, image: i.image, items: [i], price: i.price, available: i.available }); continue }
    g.items.push(i); g.price = Math.min(g.price, i.price); g.available = i.available === null || g.available === null ? null : g.available + Math.max(0, i.available)
  }
  return [...out.values()]
}
/** Nothing to choose: one tap adds it. */
export const isPlain = (g: Group): boolean => g.items.length === 1 && !g.items[0]!.tracksSerials && !g.items[0]!.addonGroupIds.length
export type Held = PosStart['held'][number]
