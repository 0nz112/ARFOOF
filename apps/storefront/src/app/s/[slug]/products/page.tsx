import type { Metadata } from 'next'
import Link from 'next/link'
import { Grid, SearchBox } from '../../../../parts.tsx'
import { listItems, loadShop, slugOf, type Filter } from '../../../../shop.ts'

interface Props { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
export async function generateMetadata({ params }: Props): Promise<Metadata> { return { title: (await loadShop(await slugOf(params))).t('shop.products') } }
export default async function Page({ params, searchParams }: Props) {
  const s = await loadShop(await slugOf(params)), raw = await searchParams, one = (k: string) => (typeof raw[k] === 'string' ? raw[k] : undefined), f: Filter = { search: one('search')?.slice(0, 100), categoryId: one('categoryId'), sort: one('sort'), only: one('only'), page: /^\d{1,4}$/.test(one('page') ?? '') ? one('page') : '1' }
  const d = await listItems(s, { ...f, pageSize: '24' }), category = s.info.categories.find((c) => c.id === f.categoryId), link = (change: Filter) => `${s.base}/products?${new URLSearchParams(Object.entries({ ...f, page: '1', ...change }).filter((e): e is [string, string] => Boolean(e[1])))}`, page = Number(f.page), pages = Math.ceil(d.total / 24)
  return <div className="wrap py-8"><h1 className="text-4xl">{f.search ?? (category ? s.name(category) : f.only === 'offers' ? s.t('shop.offers') : s.t('shop.products'))}</h1><div className="mb-8 [&>form]:mx-0"><SearchBox shop={s} value={f.search} /></div>
    <div className="cats pills mb-8">{[{ id: '', nameAr: s.t('common.all'), nameEn: s.t('common.all') }, ...s.info.categories].map((c) => <Link key={c.id} href={link({ categoryId: c.id })} aria-current={(f.categoryId ?? '') === c.id ? 'page' : undefined} className="aria-[current]:bg-ink aria-[current]:text-ground">{s.name(c)}</Link>)}</div>
    <p className="mb-6 flex flex-wrap gap-5"><span className="text-muted">{s.t('shop.sort')}</span>{([['new', 'shop.sort_new'], ['price_up', 'shop.sort_up'], ['price_down', 'shop.sort_down']] as const).map(([v, k]) => <Link key={v} href={link({ sort: v })} aria-current={(f.sort ?? 'new') === v ? 'true' : undefined} className="underline-offset-8 aria-[current]:font-bold aria-[current]:underline">{s.t(k)}</Link>)}</p>
    {d.items.length ? <Grid shop={s} items={d.items} /> : <p className="py-16 text-center text-xl">{s.t(f.search ? 'common.none_found' : 'shop.empty')}</p>}
    {pages > 1 && <nav className="mt-10 flex justify-center gap-3">{page > 1 && <Link className="btn line" href={link({ page: String(page - 1) })}>{s.t('common.previous')}</Link>}{page < pages && <Link className="btn line" href={link({ page: String(page + 1) })}>{s.t('common.next')}</Link>}</nav>}</div>
}
