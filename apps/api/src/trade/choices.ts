import type { AddonChoice, AddonGroup } from '@platform/commerce'
import { sql, type Tx } from '@platform/database'

export const listGroups = async (tx: Tx): Promise<AddonGroup[]> => (await tx.selectFrom('addon_groups').selectAll().where('deleted_at', 'is', null).orderBy('sort').orderBy('created_at').execute())
  .map((g) => ({ id: g.id, nameAr: g.name_ar, nameEn: g.name_en, min: g.min_choices, max: g.max_choices, choices: g.choices as AddonChoice[] }))

/** The add-on groups that belong to each product, in the order the shop arranged them. */
export async function groupsFor(tx: Tx, productIds: string[]): Promise<Map<string, AddonGroup[]>> {
  const out = new Map<string, AddonGroup[]>(); if (!productIds.length) return out
  const links = await tx.selectFrom('product_addon_groups').select(['product_id', 'group_id']).where('product_id', 'in', productIds).orderBy('sort').execute(); if (!links.length) return out
  const groups = await listGroups(tx)
  for (const l of links) { const g = groups.find((x) => x.id === l.group_id); if (g) out.set(l.product_id, [...(out.get(l.product_id) ?? []), g]) }
  return out
}
/** What is kept with a sold or ordered line besides the product itself. */
export interface LineOptions { addons?: { name: string; price: number }[]; note?: string; warrantyEndsOn?: string }
/** "Large, extra cheese": shown wherever the option of a line is shown, so receipts, orders and tracking all agree. */
export const fullTitle = (title: string, options: unknown): string => [title, ...((options as LineOptions | null)?.addons ?? []).map((a) => a.name)].filter(Boolean).join('، ')
export const today = sql<string>`(now() at time zone 'Asia/Baghdad')::date`
/** Units whose date has passed, per variant. They stay in stock until written off, but nobody can buy them. */
export const expiredUnits = sql<{ variant_id: string; expired: string }>`(select m.variant_id, sum(m.quantity) as expired from inventory_movements m join product_batches b on b.id = m.batch_id where b.expires_on < ${today} group by m.variant_id having sum(m.quantity) > 0)`
