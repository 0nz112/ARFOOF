import type { Section as Kind } from '@platform/themes'
import type { ReactNode } from 'react'
import { Categories, Grid, Opening, SearchBox, Section } from '../../../parts.tsx'
import { listItems, loadShop, slugOf } from '../../../shop.ts'

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const s = await loadShop(await slugOf(params)), n = String(Math.max(s.theme.columns * 2, 6))
  const [fresh, featured, offers] = await Promise.all([listItems(s, { pageSize: n }), listItems(s, { only: 'featured', pageSize: n }), listItems(s, { only: 'offers', pageSize: String(Math.max(s.theme.columns, 4)) })]), picks = [...featured.items, ...fresh.items].filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i)
  const more = (q = '') => ({ href: `${s.base}/products${q}`, label: s.t('shop.see_all') })
  const parts: Record<Kind, ReactNode> = {
    categories: s.info.categories.length > 0 && <Section key="c" title={s.t('shop.categories')}><Categories shop={s} /></Section>,
    new: fresh.items.length > 0 && <Section key="n" title={s.t('shop.new')} more={more()}><Grid shop={s} items={fresh.items} /></Section>,
    featured: featured.items.length > 0 && !s.isDemo && <Section key="f" title={s.t('shop.featured')} more={more('?only=featured')}><Grid shop={s} items={featured.items} /></Section>,
    offers: offers.items.length > 0 && <Section key="o" title={s.t('shop.offers')} more={more('?only=offers')}><Grid shop={s} items={offers.items} /></Section>,
    about: s.info.description && <Section key="a" title={s.t('shop.about')}><p className="max-w-[65ch] whitespace-pre-wrap text-lg">{s.info.description}</p></Section>,
  }
  return <><Opening shop={s} picks={picks} />{s.theme.sections.map((k) => parts[k])}{fresh.total === 0 && <Section title={s.t('shop.empty')}><SearchBox shop={s} /></Section>}</>
}
