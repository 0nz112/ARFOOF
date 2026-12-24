'use client'
import { formatPhone } from '@platform/localization'
import { api, Button, CopyLine, CredentialsDialog, DayWall, Dialog, Empty, Input, Loaded, Notice, PageHead, Select, StateTag, TextArea, useSchemaForm, useUi } from '@platform/ui'
import { extendSubscription, PAYMENT_METHODS, renewSubscription, withReason, type NewCredentials, type Plan, type TenantDetail, type z } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { use, useState } from 'react'
import type { MessageKey } from '@platform/localization'
import { useCan } from '../../../../me.tsx'

type Open = 'renew' | 'extend' | 'suspend' | 'reactivate' | 'reset' | null
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params), { t, name, date, dateTime, number, money, toast } = useUi(), client = useQueryClient()
  const [open, setOpen] = useState<Open>(null), [made, setMade] = useState<NewCredentials | null>(null)
  const manage = useCan('tenants.manage'), bill = useCan('billing.record'), support = useCan('tenants.support')
  const query = useQuery({ queryKey: ['merchant', id], queryFn: () => api<TenantDetail>('GET', `/platform/tenants/${id}`) })
  const done = () => { setOpen(null); toast(t('merchant.done')); void client.invalidateQueries() }
  return <><Link href="/merchants" className="link mb-3 inline-block">{t('merchant.back')}</Link><Loaded query={query} rows={8}>{(m) => <>
    <PageHead title={<span className="flex flex-wrap items-center gap-3">{m.name}<StateTag state={m.state} /></span>}>{bill && <Button kind="primary" onClick={() => setOpen('renew')}>{t('merchant.renew')}</Button>}{manage && <Button onClick={() => setOpen('extend')}>{t('merchant.extend')}</Button>}</PageHead>
    {m.suspendedReason && <div className="mb-6"><Notice tone="bad">{t('merchant.suspended_because', { reason: m.suspendedReason })}</Notice></div>}
    <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
      <div className="space-y-6">
        {m.subscription && <section className="panel p-5"><div className="mb-3 flex flex-wrap justify-between gap-2"><h2>{name({ nameAr: m.subscription.planNameAr, nameEn: m.subscription.planNameEn })}</h2><span className="text-muted">{t(`cycle.${m.subscription.billingCycle}`)}</span></div><DayWall large endsAt={m.subscription.endsAt} /><p className="mt-3 text-muted">{t(new Date(m.subscription.endsAt) > new Date() ? 'merchant.ends' : 'merchant.ended', { date: date(m.subscription.endsAt) })}</p></section>}
        <section className="panel"><h2 className="px-5 pt-5">{t('merchant.payments')}</h2>{m.payments.length === 0 ? <Empty title={t('merchant.payments_empty')} /> : <div className="mt-2 relative overflow-x-auto"><table className="data"><thead><tr><th>{t('merchant.amount')}</th><th>{t('merchant.method')}</th><th>{t('merchant.period')}</th><th>{t('merchant.reference')}</th></tr></thead><tbody>{m.payments.map((p) => <tr key={p.id}><td className="whitespace-nowrap font-semibold">{money(p.amount, p.currency)}</td><td>{t(`method.${p.method}` as MessageKey)}</td><td className="whitespace-nowrap">{date(p.periodStart)}<span className="block text-muted">{date(p.periodEnd)}</span></td><td><bdi>{p.reference ?? ''}</bdi></td></tr>)}</tbody></table></div>}</section>
        <section className="panel"><h2 className="px-5 pt-5">{t('merchant.history')}</h2><ul className="mt-2 divide-y divide-line">{m.history.map((h) => <li key={h.id} className="flex flex-wrap justify-between gap-x-4 px-5 py-3"><span>{t(`action.${h.action}` as MessageKey)}{h.reason && <span className="block text-muted">{h.reason}</span>}</span><span className="text-[0.87rem] text-muted">{h.adminName} <time className="block" dateTime={h.at}>{dateTime(h.at)}</time></span></li>)}</ul></section>
      </div>
      <div className="space-y-6">
        <section className="panel p-5"><h2>{t('create.owner')}</h2><p className="mt-2 font-medium">{m.ownerName}</p>{m.ownerPhone && <p className="text-muted">{formatPhone(m.ownerPhone)}</p>}<div className="mt-3 border-t border-line pt-1"><CopyLine label={t('create.slug')} value={m.slug} />{m.ownerUsername && <CopyLine label={t('login.username')} value={m.ownerUsername} />}<CopyLine label={t('merchant.storefront')} value={m.storeUrl} /><CopyLine label={t('merchant.pos')} value={m.posUrl} /></div></section>
        <section className="panel p-5"><h2>{t('merchant.usage')}</h2><dl className="mt-2 space-y-1.5">{([['merchant.employees', number(m.employees)], ['merchant.products', number(m.products)], ['merchant.sessions', number(m.activeSessions)], ['merchant.storage', `\u200E${number(Math.round(m.storageBytes / 1024 / 1024))} MB`]] as const).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{t(k)}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}</dl></section>
        {m.notes && <section className="panel p-5"><h2>{t('create.notes')}</h2><p className="mt-2 whitespace-pre-wrap">{m.notes}</p></section>}
        <div className="flex flex-col gap-2">{support && <Button onClick={() => setOpen('reset')}>{t('merchant.reset')}</Button>}{manage && (m.state === 'suspended' ? <Button onClick={() => setOpen('reactivate')}>{t('merchant.reactivate')}</Button> : <Button kind="danger" onClick={() => setOpen('suspend')}>{t('merchant.suspend')}</Button>)}</div>
        <p className="text-[0.87rem] text-muted">{t('merchant.created', { date: date(m.createdAt) })}</p>
      </div>
    </div>
    {open === 'renew' && <Renew merchant={m} onClose={() => setOpen(null)} onDone={done} />}
    {open === 'extend' && <Extend id={id} onClose={() => setOpen(null)} onDone={done} />}
    {(open === 'suspend' || open === 'reactivate') && <Why title={t(`merchant.${open}`)} help={t(`merchant.${open}_help`)} danger={open === 'suspend'} onClose={() => setOpen(null)} run={async (v) => { await api('POST', `/platform/tenants/${id}/${open}`, v); done() }} />}
    {open === 'reset' && <Why title={t('merchant.reset')} help={t('merchant.reset_help')} danger onClose={() => setOpen(null)} run={async (v) => { setMade(await api<NewCredentials>('POST', `/platform/tenants/${id}/reset-owner-password`, v)); setOpen(null); void client.invalidateQueries() }} />}
    {made && <CredentialsDialog value={made} onClose={() => setMade(null)} />}
  </>}</Loaded></>
}
function Why({ title, help, danger, onClose, run }: { title: string; help: string; danger: boolean; onClose(): void; run(v: z.output<typeof withReason>): Promise<void> }) {
  const { t } = useUi(), { form, submit, busy } = useSchemaForm(withReason, { reason: '' }, run)
  return <Dialog title={title} help={help} onClose={onClose}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-5"><TextArea form={form} name="reason" label={t('common.reason')} hint={t('common.reason_hint')} autoFocus /><Buttons label={title} busy={busy} danger={danger} onClose={onClose} /></form></Dialog>
}
function Extend({ id, onClose, onDone }: { id: string; onClose(): void; onDone(): void }) {
  const { t } = useUi(), { form, submit, busy } = useSchemaForm(extendSubscription, { days: 7, reason: '' }, async (v) => { await api('POST', `/platform/tenants/${id}/extend`, v); onDone() })
  return <Dialog title={t('merchant.extend')} help={t('merchant.extend_help')} onClose={onClose}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4"><Input form={form} name="days" label={t('merchant.days')} type="number" min={1} max={365} inputMode="numeric" /><TextArea form={form} name="reason" label={t('common.reason')} hint={t('common.reason_hint')} /><Buttons label={t('merchant.extend')} busy={busy} onClose={onClose} /></form></Dialog>
}
function Renew({ merchant, onClose, onDone }: { merchant: TenantDetail; onClose(): void; onDone(): void }) {
  const { t } = useUi(), plans = useQuery({ queryKey: ['plans'], queryFn: () => api<Plan[]>('GET', '/platform/plans') })
  return <Dialog title={t('merchant.renew')} help={t('merchant.renew_help')} onClose={onClose}><Loaded query={plans}>{(all) => <RenewFields merchant={merchant} plans={all} onClose={onClose} onDone={onDone} />}</Loaded></Dialog>
}
function RenewFields({ merchant, plans, onClose, onDone }: { merchant: TenantDetail; plans: Plan[]; onClose(): void; onDone(): void }) {
  const { t, name } = useUi(), [key] = useState(() => crypto.randomUUID()) // one key per opened form: a double click records one payment
  const offered = plans.filter((p) => p.isActive || p.id === merchant.subscription?.planId), first = offered.find((p) => p.id === merchant.subscription?.planId) ?? offered[0]!
  const cycle = merchant.subscription?.billingCycle === 'annual' ? 'annual' : 'monthly', price = (p: Plan | undefined, c: string) => (c === 'annual' ? p?.annualPrice : p?.monthlyPrice) ?? 0
  const { form, submit, busy } = useSchemaForm(renewSubscription, { planId: first.id, billingCycle: cycle, amount: price(first, cycle), method: 'cash', reference: '', idempotencyKey: key }, async (v) => { await api('POST', `/platform/tenants/${merchant.id}/renew`, v); onDone() })
  const suggest = () => { const v = form.getValues(); form.setValue('amount', price(offered.find((p) => p.id === v.planId), v.billingCycle as string)) }
  return <form onSubmit={(e) => void submit(e)} onChange={(e) => { if (e.target instanceof HTMLSelectElement && e.target.name !== 'method') setTimeout(suggest) }} noValidate className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2"><Select form={form} name="planId" label={t('create.plan')}>{offered.map((p) => <option key={p.id} value={p.id}>{name(p)}</option>)}</Select><Select form={form} name="billingCycle" label={t('create.cycle')}><option value="monthly">{t('cycle.monthly')}</option><option value="annual">{t('cycle.annual')}</option></Select>
      <Input form={form} name="amount" label={t('merchant.amount')} type="number" min={0} inputMode="numeric" /><Select form={form} name="method" label={t('merchant.method')}>{PAYMENT_METHODS.map((x) => <option key={x} value={x}>{t(`method.${x}`)}</option>)}</Select></div><Input form={form} name="reference" label={t('merchant.reference')} optional />
    <Buttons label={t('merchant.renew')} busy={busy} onClose={onClose} /></form>
}
function Buttons({ label, busy, danger, onClose }: { label: string; busy: boolean; danger?: boolean; onClose(): void }) {
  const { t } = useUi()
  return <div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" kind={danger ? 'danger' : 'primary'} busy={busy}>{label}</Button></div>
}
