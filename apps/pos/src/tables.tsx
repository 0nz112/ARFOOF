'use client'
import { saleTotals } from '@platform/commerce'
import { api, Button, Dialog, Empty, Loaded, printArea, useUi } from '@platform/ui'
import type { KitchenTicket, PosStart, Table } from '@platform/validation'
import { useQuery } from '@tanstack/react-query'
import { ChefHat, Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { makeLine, rowOf } from './cart.ts'

/** Minutes since a moment, kept up to date while the screen is open. */
export function useMinutes(): (at: string) => number {
  const [now, setNow] = useState(() => Date.now()); useEffect(() => { const id = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(id) }, [])
  return (at) => Math.max(0, Math.floor((now - Date.parse(at)) / 60_000))
}
export function TablesDialog({ data, moving, onPick, onClose }: { data: PosStart; moving: boolean; onPick(t: Table): void; onClose(): void }) {
  const { t, money, number } = useUi(), minutes = useMinutes(), query = useQuery({ queryKey: ['tables'], queryFn: () => api<Table[]>('GET', '/pos/tables'), refetchInterval: 5_000, staleTime: 0, placeholderData: data.tables })
  const total = (b: NonNullable<Table['bill']>) => saleTotals(b.cart.lines.flatMap((l) => { const item = data.items.find((i) => i.variantId === l.variantId); return item ? [rowOf(makeLine(l), item, data.addonGroups)] : [] }), b.cart.invoiceDiscount, data.rounding).total
  return <Dialog title={t(moving ? 'table.move_to' : 'table.title')} help={t(moving ? 'table.move_help' : 'table.help')} onClose={onClose} wide><Loaded query={query}>{(all) => all.length === 0 ? <Empty title={t('table.none')} help={t('table.none_help')} /> : <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">{all.map((x) => <li key={x.id}><button type="button" disabled={moving && x.bill !== null} onClick={() => onPick(x)} className={`flex min-h-28 w-full flex-col justify-between rounded-panel border p-3.5 text-start disabled:opacity-45 ${x.bill ? 'picked' : 'border-line bg-surface hover:border-line-strong'}`}>
    <span className="flex items-start justify-between gap-2"><b className="text-lg leading-snug">{x.name}</b>{x.bill && (x.bill.ready || x.bill.waiting > 0) && <span className="flex items-center gap-1 text-[0.82rem] font-semibold"><ChefHat size={15} aria-hidden />{t(x.bill.ready ? 'kitchen.ready' : 'kitchen.working')}</span>}</span>
    {x.bill ? <span><b className="block tabular-nums">{money(total(x.bill))}</b><span className="text-[0.85rem]">{t('table.since', { n: number(minutes(x.bill.since)) })}</span></span> : <span className="text-[0.87rem] text-muted">{t('table.free')}{x.seats && `، ${t('table.seats', { n: number(x.seats) })}`}</span>}</button></li>)}</ul>}</Loaded></Dialog>
}

const PLACE = { dine_in: 'service.dine_in', takeaway: 'service.takeaway', delivery: 'service.delivery' } as const
/** What the cook reads: large, no prices, and anything to stop is marked. */
export function Ticket({ ticket: k }: { ticket: KitchenTicket }) {
  const { t, number, dateTime } = useUi()
  return <div className="print-area mx-auto max-w-[76mm] bg-white p-3 text-black"><style>{'@media print { @page { margin: 2mm } }'}</style><div className="flex items-baseline justify-between border-b-2 border-black pb-1.5"><b className="text-xl">{k.table ?? t(PLACE[k.service])}</b><b>{t('kitchen.number', { n: number(k.number) })}</b></div><p className="py-1 text-[12px]">{dateTime(k.at)}{k.table && `، ${t(PLACE[k.service])}`}{k.orderNumber !== null && `، ${t('order.number', { n: number(k.orderNumber) })}`}</p>
    <ul className="space-y-2 text-[16px] leading-snug">{k.items.map((i, n) => <li key={n}><div className="flex gap-2"><b>{number(i.quantity)}×</b><b className={i.cancelled ? 'line-through' : ''}>{i.name}</b>{i.cancelled && <b className="ms-auto">{t('kitchen.stop')}</b>}</div>{i.addons.length > 0 && <div className="ps-7">+ {i.addons.join('، ')}</div>}{i.note && <div className="ps-7 font-semibold">{i.note}</div>}</li>)}</ul></div>
}
export function TicketDialog({ ticket, onClose }: { ticket: KitchenTicket; onClose(): void }) {
  const { t } = useUi()
  return <Dialog title={t('kitchen.sent')} onClose={onClose}><div className="border border-line"><Ticket ticket={ticket} /></div><div className="mt-5 flex gap-2"><Button className="flex-1" onClick={printArea}><Printer size={18} aria-hidden />{t('common.print')}</Button><Button kind="primary" className="flex-1" onClick={onClose}>{t('common.close')}</Button></div></Dialog>
}
