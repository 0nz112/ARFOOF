import { formatMoney, translate, type Locale, type MessageKey } from '@platform/localization'
import { findTheme, type Theme } from '@platform/themes'
import { readLocale } from '@platform/ui/server'
import type { Page, StoreInfo, StoreItem, StoreProduct, Tracking } from '@platform/validation'
import { cookies, headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { demo, demoLine } from './demo.ts'

async function get<T>(path: string): Promise<T | null> {
  const h = await headers(), address = h.get(process.env.CLIENT_IP_HEADER?.trim() || 'x-forwarded-for')
  const r = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/v1/store/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000), headers: address ? { 'x-forwarded-for': address } : {} })
  if (r.status === 404 || r.status === 400) return null
  if (!r.ok) throw new Error(`store API answered ${r.status}`)
  return (await r.json()) as T
}
export interface Shop { slug: string; base: string; info: StoreInfo; theme: Theme; locale: Locale; isDemo: boolean; title: string; line: string; t(key: MessageKey, values?: Record<string, string | number>): string; money(n: number): string; name(x: { nameAr: string; nameEn: string }): string }
export const loadShop = cache(async (slug: string): Promise<Shop> => {
  const sample = slug.startsWith('~') ? demo(slug.slice(1)) : null, info = sample?.info ?? (/^[a-z0-9-]{3,40}$/.test(slug) ? await get<StoreInfo>(slug) : null); if (!info) notFound()
  const locale = readLocale((await cookies()).get('locale')?.value), t: Shop['t'] = (k, v) => translate(locale, k, v), name: Shop['name'] = (x) => (locale === 'ar' ? x.nameAr : x.nameEn || x.nameAr), shopName = locale === 'ar' ? info.name : info.nameEn || info.name
  return { slug, base: (await headers()).get('x-shop-base') ?? `/s/${slug}`, info, theme: findTheme(info.themeKey), locale, isDemo: Boolean(sample), t, name, money: (n) => formatMoney(n, info.currency, locale), title: info.heroTitle || (sample ? shopName : t('shop.hero_default', { name: shopName })), line: sample ? demoLine(slug.slice(1))[locale === 'ar' ? 0 : 1] : info.heroText || info.description }
})
export const slugOf = async (params: Promise<{ slug: string }>): Promise<string> => decodeURIComponent((await params).slug)
export interface Filter { search?: string; categoryId?: string; sort?: string; only?: string; page?: string; pageSize?: string }
export async function listItems(shop: Shop, f: Filter): Promise<Page<StoreItem>> {
  const sample = shop.isDemo ? demo(shop.slug.slice(1)) : null
  if (sample) { const items = sample.products.filter((p) => (!f.categoryId || p.categoryId === f.categoryId) && (!f.search || `${p.nameAr} ${p.nameEn}`.includes(f.search)) && (f.only !== 'offers' || p.price < p.fullPrice)).sort((a, b) => (f.sort === 'price_up' ? a.price - b.price : f.sort === 'price_down' ? b.price - a.price : 0)); return { items, total: items.length, page: 1, pageSize: 24 } }
  const q = new URLSearchParams(Object.entries(f).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''))
  return (await get<Page<StoreItem>>(`${shop.slug}/products?${q}`)) ?? { items: [], total: 0, page: 1, pageSize: 24 }
}
export const getProduct = cache(async (slug: string, id: string): Promise<StoreProduct | null> => (slug.startsWith('~') ? (demo(slug.slice(1))?.products.find((p) => p.id === id) ?? null) : get<StoreProduct>(`${slug}/products/${encodeURIComponent(id)}`)))
export const getTracking = (slug: string, token: string): Promise<Tracking | null> => get<Tracking>(`${slug}/track/${encodeURIComponent(token)}`)
