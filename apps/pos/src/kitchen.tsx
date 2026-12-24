'use client'
import { api, beep, Button, Empty, Loaded, Logo, printArea, useUi } from '@platform/ui'
import type { KitchenTicket, TenantMe } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Ticket, useMinutes } from './tables.tsx'

const NEXT = { queued: ['preparing', 'kitchen.start'], preparing: ['ready', 'kitchen.finish'], ready: ['served', 'kitchen.serve'] } as const
const PLACE = { dine_in: 'service.dine_in', takeaway: 'service.takeaway', delivery: 'service.delivery' } as const
/** Stays open on a screen in the kitchen. Oldest first; a ticket turns amber after 10 minutes and red after 20. */
export function Kitchen({ me, signOut }: { me: TenantMe; signOut(): Promise<void> }) {
  const { t, number, fail } = useUi(), client = useQueryClient(), minutes = useMinutes(), known = useRef<Set<string> | null>(null), [printing, setPrinting] = useState<KitchenTicket | null>(null)
  const query = useQuery({ queryKey: ['kitchen'], refetchInterval: 3_000, staleTime: 0, queryFn: () => api<KitchenTicket[]>('GET', '/pos/kitchen') })
  useEffect(() => { const ids = query.data?.filter((k) => k.status === 'queued').map((k) => k.id); if (!ids) return; if (known.current && ids.some((id) => !known.current!.has(id))) beep('order'); known.current = new Set([...(known.current ?? []), ...ids]) }, [query.data])
  useEffect(() => { if (printing) { printArea(); setPrinting(null) } }, [printing])
  const step = async (k: KitchenTicket, status: string) => { try { await api('POST', `/pos/kitchen/${k.id}`, { status }); await client.invalidateQueries({ queryKey: ['kitchen'] }) } catch (e) { fail(e) } }
  const tone = (k: KitchenTicket) => { const m = minutes(k.at); return k.status === 'ready' ? 'bg-good-soft text-good' : m >= 20 ? 'bg-bad-soft text-bad' : m >= 10 ? 'bg-warn-soft text-warn' : 'bg-sunk text-ink' }
  return <main className="min-h-dvh"><header className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-solid px-4 py-3"><Logo className="h-7" /><h1 className="text-xl!">{t('kitchen.title')}</h1><span className="ms-auto flex gap-1">{me.permissions.includes('sales.create') && <Link href="/" className="chip">{t('pos.sell')}</Link>}<Button kind="quiet" onClick={() => void signOut()}>{t('common.sign_out')}</Button></span></header>
    <Loaded query={query}>{(all) => { const open = all.filter((k) => k.status !== 'served'), served = all.filter((k) => k.status === 'served'); return <div className="p-4">{open.length === 0 ? <Empty title={t('kitchen.empty')} help={t('kitchen.empty_help')} /> : <ul className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{open.map((k) => { const next = NEXT[k.status as keyof typeof NEXT]; return <li key={k.id} className="panel overflow-hidden"><div className={`flex items-baseline justify-between px-4 py-2.5 ${tone(k)}`}><b className="text-xl">{k.table ?? t(PLACE[k.service])}</b><b className="tabular-nums">{t('kitchen.minutes', { n: number(minutes(k.at)) })}</b></div>
      <p className="px-4 pt-2 text-[0.87rem] text-muted">{t('kitchen.number', { n: number(k.number) })}{k.orderNumber !== null && `، ${t('order.number', { n: number(k.orderNumber) })}`}</p><ul className="space-y-2.5 px-4 py-3 text-[1.15rem] leading-snug">{k.items.map((i, n) => <li key={n} className={i.cancelled ? 'text-bad' : ''}><b><span className="me-2 tabular-nums">{number(i.quantity)}×</span><span className={i.cancelled ? 'line-through' : ''}>{i.name}</span>{i.cancelled && ` ${t('kitchen.stop')}`}</b>{i.addons.length > 0 && <span className="block text-[1rem]">+ {i.addons.join('، ')}</span>}{i.note && <span className="block text-[1rem] font-semibold text-link">{i.note}</span>}</li>)}</ul>
      <div className="flex gap-2 p-3 pt-0"><Button aria-label={t('common.print')} onClick={() => setPrinting(k)}><Printer size={18} aria-hidden /></Button><Button kind="primary" className="min-h-13! grow text-lg" onClick={() => void step(k, next[0])}>{t(next[1])}</Button></div></li> })}</ul>}
      {served.length > 0 && <section className="mt-8"><h2 className="mb-2">{t('kitchen.served')}</h2><ul className="flex flex-wrap gap-2">{served.map((k) => <li key={k.id}><button type="button" className="chip" onClick={() => void step(k, 'ready')}>{k.table ?? t(PLACE[k.service])} {t('kitchen.number', { n: number(k.number) })}، {t('kitchen.undo')}</button></li>)}</ul></section>}</div> }}</Loaded>
    {printing && <div className="fixed inset-x-0 top-full"><Ticket ticket={printing} /></div>}</main>
}
