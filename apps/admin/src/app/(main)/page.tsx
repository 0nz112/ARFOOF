'use client'
import { api, DayWall, Empty, Loaded, PageHead, StateTag, useUi } from '@platform/ui'
import type { PlatformOverview, TenantState } from '@platform/validation'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'

const ORDER: TenantState[] = ['active', 'trial', 'pending', 'expiring', 'grace', 'expired', 'suspended']
const FILL: Partial<Record<TenantState, string>> = { active: 'bg-good', trial: 'bg-unit', pending: 'bg-line-strong', expiring: 'bg-warn-fill', grace: 'bg-warn-fill', expired: 'bg-bad', suspended: 'bg-bad' }

export default function Page() {
  const { t, money, number, name } = useUi()
  const query = useQuery({ queryKey: ['overview'], queryFn: () => api<PlatformOverview>('GET', '/platform/overview'), refetchInterval: 60_000 })
  return <><PageHead title={t('overview.title')} /><Loaded query={query}>{(o) => <div className="space-y-6">
    <section className="panel grid divide-line max-md:divide-y md:grid-cols-[1.3fr_1.3fr_1fr] md:divide-x">
      <Figure label={t('overview.recurring')} value={money(o.monthlyRecurring, o.currency)} note={t('overview.recurring_note')} />
      <Figure label={t('overview.collected')} value={money(o.collectedThisMonth, o.currency)} note={t('overview.collected_note')} />
      <Figure label={t('overview.merchants')} value={number(o.total)} note={t('overview.new', { n: o.newThisMonth })} />
    </section>
    <div className="grid gap-6 lg:grid-cols-[1fr_1.6fr]">
      <div className="space-y-6">
        <section className="panel p-5"><h2>{t('overview.by_state')}</h2><ul className="mt-3 space-y-2.5">{ORDER.map((s) => <li key={s}><Link href={`/merchants?state=${s}`} className="block rounded-control hover:bg-sunk"><span className="flex justify-between"><span>{t(`state.${s}`)}</span> <span className="font-semibold tabular-nums">{number(o.byState[s])}</span></span>
          <span className="mt-1 block h-1.5 bg-sunk"><span className={`block h-full ${FILL[s]}`} style={{ width: `${o.total ? (o.byState[s] / o.total) * 100 : 0}%` }} /></span></Link></li>)}</ul></section>
        <section className="panel p-5"><h2>{t('overview.expiring')}</h2><dl className="mt-3 grid grid-cols-3 gap-3">{([['overview.today', o.expiringToday], ['overview.days3', o.expiring3Days], ['overview.days7', o.expiring7Days]] as const).map(([k, n]) => <div key={k} className="flex flex-col-reverse justify-end"><dt className="text-[0.87rem] text-muted">{t(k)}</dt><dd className={`text-2xl font-bold ${n ? 'text-warn' : ''}`}>{number(n)}</dd></div>)}</dl></section>
      </div>
      <section className="panel self-start"><h2 className="px-5 pt-5">{t('overview.attention')}</h2>{o.attention.length === 0 ? <Empty title={t('overview.attention_empty')} /> :
        <ul className="mt-2 divide-y divide-line">{o.attention.map((m) => <li key={m.id}><Link href={`/merchants/${m.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-sunk"><span className="min-w-0"><span className="block font-semibold">{m.name}</span><span className="text-[0.87rem] text-muted">{m.subscription && name({ nameAr: m.subscription.planNameAr, nameEn: m.subscription.planNameEn })}</span></span><span className="flex items-center gap-4"><StateTag state={m.state} />{m.subscription && <DayWall endsAt={m.subscription.endsAt} />}</span></Link></li>)}</ul>}</section>
    </div></div>}</Loaded></>
}
function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="p-5"><div className="font-medium">{label}</div><div className="mt-1 whitespace-nowrap text-[1.7rem] font-bold leading-tight tabular-nums">{value}</div><div className="mt-1.5 text-[0.87rem] text-muted">{note}</div></div>
}
