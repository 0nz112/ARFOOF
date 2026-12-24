'use client'
import { formatPhone } from '@platform/localization'
import { api, Button, CredentialsDialog, DayWall, Empty, Loaded, PageHead, StateTag, useUi } from '@platform/ui'
import { TENANT_FILTERS, type NewCredentials, type Page, type TenantRow } from '@platform/validation'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useCan } from '../../../me.tsx'
import { CreateMerchant } from './create.tsx'

export function MerchantList() {
  const { t, name, date, number } = useUi(), router = useRouter(), params = useSearchParams(), client = useQueryClient(), canCreate = useCan('tenants.create')
  // The address bar holds the filters, so a filtered list can be bookmarked and Back works.
  const search = params.get('search') ?? '', state = params.get('state') ?? 'all', page = Number(params.get('page') ?? 1)
  const [typed, setTyped] = useState(search), [creating, setCreating] = useState(false), [made, setMade] = useState<NewCredentials | null>(null)
  const go = (changes: Record<string, string>) => { const p = new URLSearchParams({ search, state, page: '1', ...changes }); router.replace(`/merchants?${p}`, { scroll: false }) }
  useEffect(() => { if (typed === search) return; const id = setTimeout(() => go({ search: typed }), 300); return () => clearTimeout(id) }) // waits for a pause in typing
  const query = useQuery({ queryKey: ['merchants', search, state, page], queryFn: () => api<Page<TenantRow>>('GET', `/platform/tenants?${new URLSearchParams({ search, state, page: String(page) })}`), placeholderData: keepPreviousData })
  const filtered = search !== '' || state !== 'all'
  return <>
    <PageHead title={t('nav.merchants')}>{canCreate && <Button kind="primary" onClick={() => setCreating(true)}>{t('merchants.new')}</Button>}</PageHead>
    <div className="mb-4 flex flex-wrap gap-3">
      <label className="relative grow sm:max-w-sm"><span className="sr-only">{t('merchants.search')}</span><Search size={18} aria-hidden className="absolute start-3 top-1/2 -translate-y-1/2 text-muted" /><input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('merchants.search')} className="control ps-10!" /></label>
      <label><span className="sr-only">{t('merchants.state')}</span><select value={state} onChange={(e) => go({ state: e.target.value })} className="control">{TENANT_FILTERS.map((s) => <option key={s} value={s}>{t(`state.${s}`)}</option>)}</select></label>
    </div>
    <div className="panel"><Loaded query={query}>{(d) => d.items.length === 0 ? filtered ? <Empty title={t('merchants.no_match')} /> : <Empty title={t('merchants.empty_title')} help={t('merchants.empty_help')}>{canCreate && <Button kind="primary" onClick={() => setCreating(true)}>{t('merchants.new')}</Button>}</Empty> : <>
      <div className="relative overflow-x-auto"><table className="data"><thead><tr><th>{t('merchants.name')}</th><th>{t('merchants.state')}</th><th>{t('merchants.owner')}</th><th>{t('merchants.plan')}</th><th>{t('merchants.remaining')}</th><th>{t('merchants.last_seen')}</th></tr></thead>
        <tbody>{d.items.map((m) => <tr key={m.id} className="relative hover:bg-sunk"><td className="min-w-44"><Link href={`/merchants/${m.id}`} className="font-semibold after:absolute after:inset-0">{m.name}</Link><bdi dir="ltr" className="block text-[0.87rem] text-muted rtl:text-right">{m.slug}</bdi></td><td><StateTag state={m.state} /></td>
          <td className="whitespace-nowrap">{m.ownerName}{m.ownerPhone && <span className="block text-[0.87rem] text-muted">{formatPhone(m.ownerPhone)}</span>}</td><td className="whitespace-nowrap">{m.subscription && <>{name({ nameAr: m.subscription.planNameAr, nameEn: m.subscription.planNameEn })}<span className="block text-[0.87rem] text-muted">{t(`cycle.${m.subscription.billingCycle}`)}</span></>}</td>
          <td className="whitespace-nowrap">{m.subscription && <DayWall endsAt={m.subscription.endsAt} />}</td><td className="whitespace-nowrap text-muted">{m.lastActivityAt ? date(m.lastActivityAt) : t('merchants.never')}</td></tr>)}</tbody></table></div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-muted"><span>{t('merchants.count', { n: number(d.total) })}</span>{d.total > d.pageSize && <div className="flex gap-2"><Button disabled={page <= 1} onClick={() => go({ page: String(page - 1) })}>{t('common.previous')}</Button><Button disabled={page * d.pageSize >= d.total} onClick={() => go({ page: String(page + 1) })}>{t('common.next')}</Button></div>}</div></>}</Loaded></div>
    {creating && <CreateMerchant onClose={() => setCreating(false)} onCreated={(c) => { setCreating(false); setMade(c); void client.invalidateQueries({ queryKey: ['merchants'] }); void client.invalidateQueries({ queryKey: ['overview'] }) }} />}
    {made && <CredentialsDialog value={made} onClose={() => setMade(null)} />}
  </>
}
