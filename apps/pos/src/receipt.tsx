'use client'
import { saleCode } from '@platform/commerce'
import { barcodeSvg, Code, Logo, useUi } from '@platform/ui'
import type { Receipt as Head, Sale } from '@platform/validation'
import { formatPhone } from '@platform/localization'

export interface Printable { number: number | null; at: string; cashier: string; service: Sale['service']; table: string | null; items: { name: string; title: string; quantity: number; total: number; unitPrice: number; note: string; serial: string | null; warrantyEndsOn: string | null }[]; subtotal: number; discount: number; rounding: number; total: number; received: number; change: number }
export const printable = (s: Sale): Printable => ({ number: s.number, at: s.at, cashier: s.cashier, service: s.service, table: s.table, items: s.items, subtotal: s.subtotal, discount: s.discount, rounding: s.rounding, total: s.total, received: s.cashReceived, change: s.change })
/** Printed at the paper's own width, so the same receipt suits 58 mm and 80 mm rolls. */
export function Receipt({ sale: s, head }: { sale: Printable; head: Head }) {
  const { t, money, number, date, dateTime } = useUi(), line = 'flex justify-between gap-2'
  return <div className="print-area mx-auto max-w-[76mm] bg-white p-3 text-[13px] leading-normal text-black"><style>{'@media print { @page { margin: 2mm } }'}</style>
    <div className="text-center"><b className="block text-lg">{head.name}</b>{head.address && <span className="block">{head.address}</span>}{head.phone && <span className="block">{formatPhone(head.phone)}</span>}</div>
    <div className="my-2 border-y border-dashed border-black py-1.5"><div className={line}><b>{s.number ? t('pos.sale_number', { n: number(s.number) }) : t('pos.pending_number')}</b><span>{dateTime(s.at)}</span></div><div className={line}><span>{t('pos.cashier')}: {s.cashier}</span>{s.service !== 'retail' && <b>{s.table ?? t(`service.${s.service}`)}</b>}</div></div>
    {s.items.map((i, k) => <div key={k} className="mb-1"><div>{i.name}{i.title && `، ${i.title}`}</div><div className={line}><span>{number(i.quantity)} × {money(i.unitPrice)}</span><span>{money(i.total)}</span></div>{i.note && <div>{i.note}</div>}{i.serial && <div className="font-semibold">{t('serial.number')}: <bdi dir="ltr">{i.serial}</bdi></div>}{i.warrantyEndsOn && <div>{t('serial.until', { date: date(i.warrantyEndsOn) })}</div>}</div>)}
    <div className="mt-2 border-t border-dashed border-black pt-1.5">{s.discount > 0 && <div className={line}><span>{t('sale.discount')}</span><span>{money(-s.discount)}</span></div>}{s.rounding !== 0 && <div className={line}><span>{t('sale.rounding')}</span><span>{money(s.rounding)}</span></div>}<div className={`${line} text-base font-bold`}><span>{t('common.total')}</span><span>{money(s.total)}</span></div><div className={line}><span>{t('pos.received')}</span><span>{money(s.received)}</span></div><div className={line}><span>{t('pos.change')}</span><span>{money(s.change)}</span></div></div>
    <div className="mt-3 text-center">{head.footer && <p className="whitespace-pre-wrap text-[11px]">{head.footer}</p>}{s.number !== null && <Code markup={barcodeSvg(saleCode(s.number))} label={saleCode(s.number)} className="mx-auto my-1.5 h-12" />}<p className="font-bold">{t('pos.thanks')}</p><Logo className="mx-auto mt-2 h-4 grayscale" /></div></div>
}
