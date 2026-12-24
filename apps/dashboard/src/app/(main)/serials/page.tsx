'use client'
import { formatPhone, type MessageKey } from '@platform/localization'
import { api, Button, Empty, Loaded, PageHead, Scanner, Tag, useUi } from '@platform/ui'
import type { Page as Paged, Serial } from '@platform/validation'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ScanLine } from 'lucide-react'
import { useState } from 'react'
import { Pages, useLater } from '../../../common.tsx'

const FILTERS = ['all', 'in_stock', 'sold', 'damaged'] as const, TONE: Record<string, string> = { in_stock: 'bg-good-soft text-good', sold: 'bg-sunk text-ink', damaged: 'bg-bad-soft text-bad', returned: 'bg-warn-soft text-warn' }
export default function Page() {
  const { t, number, date } = useUi(), [text, setText] = useState(''), [status, setStatus] = useState<(typeof FILTERS)[number]>('all'), [page, setPage] = useState(1), [camera, setCamera] = useState(false), search = useLater(text), today = new Date().toISOString().slice(0, 10)
  const query = useQuery({ queryKey: ['serials', search, status, page], placeholderData: keepPreviousData, queryFn: () => api<Paged<Serial>>('GET', `/serials?${new URLSearchParams({ search, status, page: String(page) })}`) })
  return <><PageHead title={t('serial.title')} /><p className="-mt-3 mb-5 max-w-[65ch] text-muted">{t('serial.help')}</p>
    <div className="mb-4 flex flex-wrap gap-2"><div className="flex grow gap-2 sm:max-w-md"><input type="search" value={text} onChange={(e) => { setText(e.target.value); setPage(1) }} aria-label={t('serial.search')} placeholder={t('serial.search')} className="control" /><Button aria-label={t('product.scan')} onClick={() => setCamera(true)}><ScanLine size={19} aria-hidden /></Button></div>{FILTERS.map((f) => <button key={f} type="button" aria-pressed={status === f} onClick={() => { setStatus(f); setPage(1) }} className="chip">{t(f === 'all' ? 'common.all' : `serial.${f}`)}</button>)}</div>
    <div className="panel"><Loaded query={query}>{(d) => d.items.length === 0 ? <Empty title={t(text ? 'common.none_found' : 'serial.empty')} help={text ? undefined : t('serial.empty_help')} /> : <><div className="relative overflow-x-auto"><table className="data"><thead><tr><th>{t('serial.number')}</th><th>{t('product.name')}</th><th>{t('merchants.state')}</th><th>{t('order.customer')}</th><th>{t('serial.warranty')}</th></tr></thead><tbody>{d.items.map((s) => <tr key={s.serial}><td className="whitespace-nowrap font-semibold"><bdi dir="ltr" className="tabular-nums">{s.serial}</bdi></td><td className="min-w-40">{s.name}</td><td className="whitespace-nowrap"><Tag tone={TONE[s.status]!}>{t(`serial.${s.status}` as MessageKey)}</Tag><span className="block text-[0.85rem] text-muted">{date(s.soldAt ?? s.receivedAt)}{s.saleNumber !== null && `، ${t('pos.sale_number', { n: number(s.saleNumber) })}`}{s.orderNumber !== null && `، ${t('order.number', { n: number(s.orderNumber) })}`}</span></td><td>{s.customer}{s.phone && <span className="block text-[0.85rem] text-muted">{formatPhone(s.phone)}</span>}</td><td className="whitespace-nowrap">{s.warrantyEndsOn && <span className={s.warrantyEndsOn >= today ? 'font-semibold text-good' : 'text-bad'}>{t(s.warrantyEndsOn >= today ? 'serial.covered' : 'serial.over', { date: date(s.warrantyEndsOn) })}</span>}</td></tr>)}</tbody></table></div><Pages page={page} total={d.total} size={d.pageSize} go={setPage} /></>}</Loaded></div>
    {camera && <Scanner onClose={() => setCamera(false)} onCode={(c) => { setCamera(false); setText(c) }} />}</>
}
