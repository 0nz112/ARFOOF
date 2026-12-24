'use client'
import { Empty, useUi } from '@platform/ui'
import { Plus } from 'lucide-react'
import type { Group } from './cart.ts'

const Photo = ({ g, className }: { g: Group; className: string }) => <span className={`relative block shrink-0 overflow-hidden bg-sunk ${className}`}>{g.image ? <img src={g.image} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" /> : <span aria-hidden className="absolute inset-0 grid place-items-center text-3xl font-bold text-muted">{g.name.trim().charAt(0)}</span>}</span>
const Round = ({ className = '' }: { className?: string }) => <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-full border border-(--pick-line) bg-solid text-ink ${className}`}><Plus size={17} /></span>

/** The same goods in the arrangement of each look: cards (Pulse), a price list (Olive), or photo tiles (Orbit, Neon, Glass). */
export function Goods({ groups, onPick }: { groups: Group[]; onPick(g: Group): void }) {
  const { t, money, number, name, look } = useUi(), photos = groups.some((g) => g.image)
  if (!groups.length) return <Empty title={t('common.none_found')} />
  const title = (g: Group) => name({ nameAr: g.name, nameEn: g.nameEn }), price = (g: Group) => (g.items.some((i) => i.price !== g.price) ? t('shop.from', { price: money(g.price) }) : money(g.price)), about = (g: Group) => (g.items.length > 1 ? t('pos.options', { n: number(g.items.length) }) : g.items[0]!.title)
  const stock = (g: Group) => g.available !== null && <span className={`text-[0.82rem] ${g.available <= 0 ? 'font-semibold text-bad' : 'text-muted'}`}>{g.available <= 0 ? t('shop.sold_out') : t('pos.in_stock', { n: number(g.available) })}</span>
  if (look === 'olive') return <ul>{groups.map((g) => <li key={g.id} className="border-b border-line"><button type="button" onClick={() => onPick(g)} className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 rounded-control py-2.5 text-start hover:bg-sunk md:grid-cols-[1fr_7rem_9rem_auto]">
    <span className="flex min-w-0 items-center gap-3">{photos && <Photo g={g} className="size-14 rounded-control" />}<span className="min-w-0"><b className="block leading-snug">{title(g)}</b><span className="text-[0.87rem] text-muted">{about(g)}</span><span className="block font-semibold md:hidden">{price(g)}</span></span></span><span className="max-md:hidden">{stock(g)}</span><b className="max-md:hidden">{price(g)}</b><span aria-hidden className="cta grid h-10 w-13 place-items-center"><Plus size={18} /></span></button></li>)}</ul>
  if (look === 'pulse') return <ul className="grid grid-cols-2 gap-3 xl:grid-cols-2 2xl:grid-cols-3">{groups.map((g) => <li key={g.id}><button type="button" onClick={() => onPick(g)} className="flex h-full w-full rounded-panel border border-line bg-surface p-2 text-start hover:border-line-strong active:border-ink max-lg:flex-col">
    {photos && <Photo g={g} className="rounded-[calc(var(--r-panel)-7px)] max-lg:aspect-[4/5] max-lg:w-full lg:min-h-34 lg:w-28" />}<span className="flex min-w-0 grow flex-col items-start gap-0.5 p-2.5 lg:px-4"><b className="leading-snug lg:text-[1.05rem]">{title(g)}</b>{about(g) && <span className="text-[0.85rem] text-muted">{about(g)}</span>}{stock(g)}<b className="mt-0.5">{price(g)}</b><span aria-hidden className="mt-auto pt-2 max-lg:hidden"><span className="picked inline-flex min-h-9 items-center gap-1.5 rounded-chip px-5 text-[0.92rem] font-semibold"><Plus size={15} />{t('common.add')}</span></span></span></button></li>)}</ul>
  const framed = look !== 'orbit'
  return <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">{groups.map((g) => <li key={g.id}><button type="button" onClick={() => onPick(g)} className={`group flex h-full w-full flex-col text-start ${framed || !photos ? 'rounded-panel border border-line bg-surface p-1.5 hover:border-(--pick-line)' : ''}`}>
    {photos && <span className="relative block"><Photo g={g} className={`aspect-[7/8] w-full ${framed ? 'rounded-[calc(var(--r-panel)-6px)]' : 'rounded-control group-hover:brightness-110'}`} /><Round className={`absolute bottom-2 end-2 ${look === 'neon' ? 'bg-pick! text-on-pick!' : ''}`} /></span>}
    <span className="flex grow flex-col gap-0.5 px-1 pb-1.5 pt-2"><b className="leading-snug">{title(g)}</b>{about(g) && <span className="text-[0.85rem] text-muted">{about(g)}</span>}<span className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2"><span className={look === 'neon' ? 'text-accent-ink' : ''}>{price(g)}</span>{stock(g)}</span></span></button></li>)}</ul>
}
export function QuickAdd({ groups, onPick }: { groups: Group[]; onPick(g: Group): void }) {
  const { t, name } = useUi(); if (!groups.length) return null
  return <section className="mt-6"><div className="mb-2 flex items-baseline justify-between"><h2 className="text-accent-ink">{t('pos.quick')}</h2><span className="text-[0.85rem] text-muted">{t('report.top')}</span></div><ul className="grid gap-2.5 sm:grid-cols-2">{groups.map((g) => <li key={g.id}><button type="button" aria-label={`${t('pos.quick')}: ${g.name}`} onClick={() => onPick(g)} className="flex min-h-11 w-full items-center justify-between rounded-control border border-line bg-surface px-4 font-semibold hover:border-(--pick-line)">{name({ nameAr: g.name, nameEn: g.nameEn })}<Plus size={17} aria-hidden /></button></li>)}</ul></section>
}
