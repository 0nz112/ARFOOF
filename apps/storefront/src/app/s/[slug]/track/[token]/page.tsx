import { formatDateTime, type MessageKey } from '@platform/localization'
import { notFound } from 'next/navigation'
import { getTracking, loadShop, slugOf } from '../../../../../shop.ts'

export const metadata = { robots: { index: false }, referrer: 'no-referrer' as const }
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string; token: string }>; searchParams: Promise<{ new?: string }> }) {
  const s = await loadShop(await slugOf(params)), o = s.isDemo ? null : await getTracking(s.slug, (await params).token); if (!o) notFound()
  const fresh = (await searchParams).new === '1' && o.status === 'new'
  return <div className="wrap max-w-3xl! py-10"><h1 className="text-4xl">{fresh ? s.t('shop.placed') : s.t('shop.track')}</h1>{fresh && <p className="mt-2 text-lg text-muted">{s.t('shop.placed_help')}</p>}<div className="panel-s mt-8"><p className="flex flex-wrap justify-between gap-2"><b className="text-xl">{s.t('order.number', { n: o.number })}</b><b className="text-xl">{s.t(`order.${o.status}` as MessageKey)}</b></p>
    <ol className="mt-6 space-y-3 border-s-2 border-line ps-5">{o.history.map((h, i) => <li key={i} className="flex flex-wrap justify-between gap-2"><span className={i === o.history.length - 1 ? 'font-bold' : ''}>{s.t(`order.${h.to}` as MessageKey)}</span><time className="text-muted">{formatDateTime(h.at, s.locale)}</time></li>)}</ol>
    <ul className="mt-6 space-y-2 border-t border-line pt-5">{o.items.map((i, k) => <li key={k} className="flex justify-between gap-3"><span>{i.name}{i.title && `، ${i.title}`} × {i.quantity}</span><span>{s.money(i.total)}</span></li>)}<li className="flex justify-between"><span>{s.t('sale.delivery')}</span><span>{s.money(o.deliveryFee)}</span></li><li className="flex justify-between border-t border-line pt-3 text-xl font-bold"><span>{s.t('sale.total')}</span><span>{s.money(o.total)}</span></li></ul><p className="mt-3 text-muted">{s.t('shop.cod')}</p></div></div>
}
