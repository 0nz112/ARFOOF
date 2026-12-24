import type { StoreItem } from '@platform/validation'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { House, LayoutGrid, Search } from 'lucide-react'
import { CartLink, Language, QuickAdd } from './client.tsx'
import type { Shop } from './shop.ts'

/** A product photo, or a quiet tile with the first letter when there is none yet. */
export function Photo({ src, name, first = false }: { src: string | null; name: string; first?: boolean }) {
  return <span className="photo">{src ? <img src={src} alt={name} loading={first ? 'eager' : 'lazy'} /> : <span aria-hidden className="letter">{name.trim().charAt(0)}</span>}</span>
}
function Price({ shop, p }: { shop: Shop; p: StoreItem }) {
  const now = shop.money(p.price)
  return <span className="pr">{p.options > 1 ? shop.t('shop.from', { price: now }) : now}{p.fullPrice > p.price && <> <s className="was">{shop.money(p.fullPrice)}</s></>}{!p.inStock && <span className="out"> {shop.t('shop.sold_out')}</span>}</span>
}
export function Card({ shop, p }: { shop: Shop; p: StoreItem }) {
  const kind = shop.theme.card, title = shop.name(p), specs = Object.entries(p.attributes).slice(0, 3)
  if (kind === 'split') return <div className="card split"><Link href={`${shop.base}/p/${p.id}`}><Photo src={p.image} name={title} /><span className="cap"><span className="nm">{title}</span><Price shop={shop} p={p} /></span></Link>{p.quick && shop.info.open && <QuickAdd slug={shop.slug} variantId={p.quick} label={`${shop.t('shop.add')}: ${title}`} />}</div>
  return <Link href={`${shop.base}/p/${p.id}`} className={`card ${kind}`}><Photo src={p.image} name={title} /><span className="cap"><span className="nm">{title}</span><Price shop={shop} p={p} /></span>{kind === 'spec' && specs.length > 0 && <dl>{specs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}</Link>
}
export const Grid = ({ shop, items }: { shop: Shop; items: StoreItem[] }) => <div className={`grid-p ${shop.theme.card}`}>{items.map((p) => <Card key={p.id} shop={shop} p={p} />)}</div>
export function Categories({ shop }: { shop: Shop }) {
  const kind = shop.theme.categories
  return <nav aria-label={shop.t('shop.categories')} className={`cats ${kind}`}>{kind === 'tabs' && <Link href={`${shop.base}/products`}>{shop.t('common.all')}</Link>}{shop.info.categories.map((c) => <Link key={c.id} href={`${shop.base}/products?categoryId=${c.id}`}>{kind === 'circles' && <i aria-hidden>{shop.name(c).charAt(0)}</i>}{shop.name(c)}{kind === 'index' && <span aria-hidden>+</span>}</Link>)}</nav>
}
export function Section({ title, more, children }: { title: string; more?: { href: string; label: string }; children: ReactNode }) {
  return <section className="sec"><div className="wrap"><div className="sec-head"><h2>{title}</h2>{more && <Link href={more.href}>{more.label}</Link>}</div>{children}</div></section>
}
export function Header({ shop }: { shop: Shop }) {
  const { theme, base, t } = shop, links = <nav aria-label={t('common.menu')}><Link href={base || '/'}>{t('shop.home')}</Link><Link href={`${base}/products`}>{t('shop.products')}</Link>{shop.info.categories.slice(0, theme.header === 'rail' ? 8 : 4).map((c) => <Link key={c.id} href={`${base}/products?categoryId=${c.id}`}>{shop.name(c)}</Link>)}</nav>
  const brand = <Link href={base || '/'} className="brandname">{shop.locale === 'ar' ? shop.info.name : shop.info.nameEn || shop.info.name}</Link>, tools = <div className="tools"><Language />{theme.header === 'sanad' && <Link href={`${base}/products`} aria-label={t('common.search')}><Search size={21} aria-hidden /></Link>}<CartLink slug={shop.slug} href={`${base}/cart`} label={t('shop.cart')} /></div>
  return <header className={`head ${theme.header}`}><div className={theme.header === 'rail' ? '' : 'wrap'} style={theme.header === 'rail' ? { height: '100%' } : undefined}><div className="in">{brand}{links}{tools}</div></div></header>
}
/** On a phone, the three places a shopper goes are always under the thumb. */
export const ThumbBar = ({ shop }: { shop: Shop }) => <nav aria-label={shop.t('shop.quick_links')} className="thumbs"><Link href={shop.base || '/'}><House size={20} aria-hidden />{shop.t('shop.home')}</Link><Link href={`${shop.base}/products`}><LayoutGrid size={20} aria-hidden />{shop.t('shop.products')}</Link><CartLink slug={shop.slug} href={`${shop.base}/cart`} label={shop.t('shop.cart')} shown /></nav>
export function Opening({ shop, picks }: { shop: Shop; picks: StoreItem[] }) {
  const { theme, title, line, base, t } = shop, all = `${base}/products`, say = <><h1>{title}</h1>{line && <p>{line}</p>}<Link href={all} className="btn">{t('shop.shop_now')}</Link></>, first = picks[0], photo = (p: StoreItem | undefined) => <Photo first src={p?.image ?? null} name={p ? shop.name(p) : title} />
  switch (theme.opening) {
    case 'banner': return <section className="open banner"><div className="ban"><div className="say">{say}</div>{first ? <Link href={`${base}/p/${first.id}`} aria-label={shop.name(first)} className="pic">{photo(first)}</Link> : <span className="pic">{photo(first)}</span>}</div></section>
    case 'editorial': return <section className="open editorial"><div className="wrap"><div>{say}</div>{photo(first)}</div></section>
    case 'halves': return <section className="open halves"><div>{say}</div>{photo(first)}</section>
    case 'poster': return <section className="open poster">{say}</section>
    case 'mosaic': return <section className="open mosaic"><div className="wrap"><div className="say">{say}</div>{picks.slice(0, 5).map((p, i) => <Link key={p.id} href={`${base}/p/${p.id}`} className={i === 1 ? 'tall' : ''}>{photo(p)}</Link>)}</div></section>
    case 'ticker': { const words = [title, ...picks.map((p) => shop.name(p))].slice(0, 6); return <section className="open ticker"><div aria-hidden className="run">{[0, 1].map((k) => <div key={k} className="flex">{[...words, ...words].map((w, i) => <span key={i}>{w}</span>)}</div>)}</div><div className="wrap">{say}</div></section> }
    case 'menu': return <section className="open menu"><div className="wrap"><h1>{title}</h1>{line && <p>{line}</p>}</div></section>
    case 'spotlight': return <section className="open spotlight"><div className="wrap">{first ? <Link href={`${base}/p/${first.id}`}>{photo(first)}</Link> : photo(first)}{say}</div></section>
    case 'search': return <section className="open search"><div className="wrap"><h1>{title}</h1>{line && <p>{line}</p>}<SearchBox shop={shop} /></div></section>
    case 'arch': return <section className="open arch"><div className="wrap"><div>{say}</div>{photo(first)}</div></section>
  }
}
export const SearchBox = ({ shop, value = '' }: { shop: Shop; value?: string }) => <form action={`${shop.base}/products`} role="search" className="searchbox"><input type="search" name="search" defaultValue={value} aria-label={shop.t('shop.search')} placeholder={shop.t('shop.search')} /><button type="submit" className="btn">{shop.t('common.search')}</button></form>
