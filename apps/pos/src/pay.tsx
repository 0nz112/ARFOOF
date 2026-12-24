'use client'
import { Button, Dialog, useUi } from '@platform/ui'
import { Delete, Printer } from 'lucide-react'
import { useState } from 'react'

const NOTES = [1_000, 5_000, 10_000, 25_000, 50_000], KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0', '<'] as const
export interface Approval { username: string; pin: string }
/** Amounts a customer is likely to hand over: the total, then the next sums that can be made with common notes. */
const suggestions = (total: number) => [...new Set([total, ...NOTES.map((n) => Math.ceil(total / n) * n)])].sort((a, b) => a - b).slice(0, 4)
export function PayDialog({ total, onPay, onClose }: { total: number; onPay(received: number, print: boolean): Promise<void>; onClose(): void }) {
  const { t, money, number } = useUi(), [received, setReceived] = useState(''), [busy, setBusy] = useState<'print' | 'plain' | null>(null), amount = received === '' ? total : Math.round(Number(received)), change = amount - total
  const press = (k: (typeof KEYS)[number]) => setReceived((v) => (k === '<' ? v.slice(0, -1) : `${v}${k}`.replace(/^0+/, '').slice(0, 11)))
  const pay = (print: boolean) => { if (change < 0 || busy) return; setBusy(print ? 'print' : 'plain'); void onPay(amount, print).finally(() => setBusy(null)) }
  return <Dialog title={t('pos.pay')} onClose={onClose} full><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); pay(true) }}>
    <p className="text-center"><span className="block text-muted">{t('sale.total')}</span><b className="text-4xl tabular-nums text-accent-ink">{money(total)}</b></p>
    <div className="flex flex-wrap justify-center gap-2">{suggestions(total).map((n) => <button key={n} type="button" aria-pressed={amount === n} onClick={() => setReceived(String(n))} className="chip tabular-nums">{n === total ? t('pos.exact') : money(n)}</button>)}</div>
    {/* On a touch screen the keys below do the typing, so the phone's own keyboard stays out of the way. */}
    <label className="block font-medium">{t('pos.received')}<input type="text" inputMode="none" dir="ltr" autoFocus value={received} placeholder={String(total)} onChange={(e) => setReceived(e.target.value.replace(/\D/g, '').slice(0, 11))} className="control mt-1 text-end text-2xl font-bold tabular-nums" /></label>
    <p aria-live="polite" className={`flex items-baseline justify-between rounded-control px-4 py-2.5 text-xl font-bold ${change < 0 ? 'bg-bad-soft text-bad' : 'bg-good-soft text-good'}`}><span>{t(change < 0 ? 'error.NOT_ENOUGH_CASH' : 'pos.change')}</span><span className="tabular-nums">{money(Math.abs(change))}</span></p>
    <div dir="ltr" className="grid grid-cols-3 gap-2">{KEYS.map((k) => <button key={k} type="button" aria-label={k === '<' ? t('common.delete') : undefined} onClick={() => press(k)} className="chip min-h-12! text-lg tabular-nums">{k === '<' ? <Delete size={20} aria-hidden /> : k === '000' ? '000' : number(Number(k))}</button>)}</div>
    <div className="grid gap-2 sm:grid-cols-[1.6fr_1fr]"><Button type="submit" kind="primary" busy={busy === 'print'} disabled={change < 0} className="min-h-14! text-lg"><Printer size={19} aria-hidden />{t('pos.complete_print')}</Button><Button busy={busy === 'plain'} disabled={change < 0} onClick={() => pay(false)} className="min-h-14!">{t('pos.complete')}</Button></div></form></Dialog>
}
export function ApprovalFields({ onApprove }: { onApprove(a: Approval): Promise<void> }) {
  const { t } = useUi(), [username, setUsername] = useState(''), [pin, setPin] = useState(''), [busy, setBusy] = useState(false)
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setBusy(true); void onApprove({ username, pin }).finally(() => { setBusy(false); setPin('') }) }}><label className="block font-medium">{t('pos.manager')}<input dir="ltr" autoFocus autoComplete="off" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} className="control mt-1" /></label><label className="block font-medium">{t('pos.pin')}<input dir="ltr" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} className="control mt-1 text-xl" /></label><Button type="submit" kind="primary" busy={busy} disabled={!username || pin.length < 4} className="w-full">{t('pos.approve')}</Button></form>
}
