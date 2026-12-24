'use client'
import { api, CopyLine, DayWall, Loaded, Notice, PageHead, StateTag, useCan, useTool, useUi } from '@platform/ui'
import type { Expiring, TenantOverview } from '@platform/validation'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { Activity } from '../../activity.tsx'
import { useMe } from '../../me.tsx'

export default function Page() {
  const { t, name, date, number } = useUi(), me = useMe(), s = me.subscription
  const query = useQuery({ queryKey: ['overview'], queryFn: () => api<TenantOverview>('GET', '/overview') })
  const dated = useTool('expiry'), mayStock = useCan('inventory.view'), soon = useQuery({ queryKey: ['expiring'], enabled: dated && mayStock, queryFn: () => api<Expiring[]>('GET', '/stock/expiring') }), near = (soon.data ?? []).filter((e) => e.days <= 30).length
  const usage = (n: number, max: number | null) => (max === null ? number(n) : t('common.of', { n: number(n), max: number(max) }))
  return <><PageHead title={t('home.hello', { name: me.user.fullName })} />{near > 0 && <Link href="/expiry" className="mb-6 block"><Notice tone="warn">{t('expiry.alert', { n: number(near) })}</Notice></Link>}<Loaded query={query}>{(o) => <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
    <div className="space-y-6">
      {s && <section className="panel p-5"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2>{t('home.subscription')}: {name({ nameAr: s.planNameAr, nameEn: s.planNameEn })}</h2><StateTag state={me.business.state} /></div><DayWall large endsAt={s.endsAt} /><p className="mt-3 text-muted">{t(new Date(s.endsAt) > new Date() ? 'merchant.ends' : 'merchant.ended', { date: date(s.endsAt) })}</p></section>}
      {o.recent.length > 0 && <section className="panel"><div className="flex items-center justify-between gap-3 px-5 pt-5"><h2>{t('home.recent')}</h2><Link href="/activity" className="link">{t('home.all_activity')}</Link></div><div className="mt-2"><Activity items={o.recent} /></div></section>}
    </div>
    <div className="space-y-6">
      <section className="panel p-5"><h2>{t('merchant.usage')}</h2><dl className="mt-2 space-y-1.5">{([['merchant.employees', o.employees, o.employeeLimit], ['merchant.products', o.products, o.productLimit], ['home.branches', o.branches, o.branchLimit]] as const).map(([k, n, max]) => <div key={k} className="flex justify-between"><dt className="text-muted">{t(k)}</dt><dd className="font-semibold tabular-nums">{usage(n, max)}</dd></div>)}</dl></section>
      <section className="panel p-5"><h2>{t('home.addresses')}</h2><p className="mb-1 mt-1 text-[0.87rem] text-muted">{t('home.addresses_note')}</p><CopyLine label={t('merchant.storefront')} value={o.storeUrl} /><CopyLine label={t('merchant.pos')} value={o.posUrl} /></section>
    </div></div>}</Loaded></>
}
