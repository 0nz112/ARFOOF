'use client'
import { api, Button, Dialog, Empty, Input, Loaded, Select, TextArea, useSchemaForm, useUi } from '@platform/ui'
import { BILLING_CYCLES, createTenant, TENANT_CATEGORIES, type NewCredentials, type Plan } from '@platform/validation'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'

export function CreateMerchant({ onClose, onCreated }: { onClose(): void; onCreated(c: NewCredentials): void }) {
  const { t } = useUi(), plans = useQuery({ queryKey: ['plans'], queryFn: () => api<Plan[]>('GET', '/platform/plans') })
  return <Dialog title={t('merchants.new')} onClose={onClose} wide><Loaded query={plans}>{(all) => { const offered = all.filter((p) => p.isActive); return offered.length ? <Fields plans={offered} onClose={onClose} onCreated={onCreated} /> : <Empty title={t('plans.empty_title')} help={t('create.no_plans')}><Link href="/plans" className="link">{t('plans.new')}</Link></Empty> }}</Loaded></Dialog>
}
function Fields({ plans, onClose, onCreated }: { plans: Plan[]; onClose(): void; onCreated(c: NewCredentials): void }) {
  const { t, name } = useUi()
  const { form, submit, busy } = useSchemaForm(createTenant, { name: '', slug: '', category: '', ownerName: '', username: 'owner', phone: '', email: '', planId: plans[0]!.id, billingCycle: plans[0]!.trialDays ? 'trial' : 'monthly', notes: '' }, async (v) => onCreated(await api<NewCredentials>('POST', '/platform/tenants', v)))
  const plan = plans.find((p) => p.id === form.watch('planId'))
  const group = 'grid gap-4 sm:grid-cols-2', legend = 'mb-3 text-[1.05rem] font-semibold'
  return <form onSubmit={(e) => void submit(e)} noValidate className="space-y-7">
    <fieldset><legend className={legend}>{t('create.business')}</legend><div className={group}><Input form={form} name="name" label={t('create.name')} autoFocus /><Input form={form} name="slug" label={t('create.slug')} hint={t('create.slug_hint')} code />
      <Select form={form} name="category" label={t('create.category')} optional><option value="">{t('create.choose')}</option>{TENANT_CATEGORIES.map((c) => <option key={c} value={c}>{t(`category.${c}`)}</option>)}</Select></div></fieldset>
    <fieldset><legend className={legend}>{t('create.owner')}</legend><div className={group}><Input form={form} name="ownerName" label={t('create.owner_name')} /><Input form={form} name="username" label={t('login.username')} code /><Input form={form} name="phone" label={t('create.phone')} hint={t('create.phone_hint')} type="tel" code /><Input form={form} name="email" label={t('login.email')} type="email" optional code /></div></fieldset>
    <fieldset><legend className={legend}>{t('create.subscription')}</legend><div className={group}><Select form={form} name="planId" label={t('create.plan')}>{plans.map((p) => <option key={p.id} value={p.id}>{name(p)}</option>)}</Select>
      <Select form={form} name="billingCycle" label={t('create.cycle')}>{BILLING_CYCLES.filter((c) => c !== 'trial' || plan?.trialDays).map((c) => <option key={c} value={c}>{t(`cycle.${c}`)}</option>)}</Select><div className="sm:col-span-2"><TextArea form={form} name="notes" label={t('create.notes')} hint={t('create.notes_hint')} optional /></div></div></fieldset>
    <div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" kind="primary" busy={busy}>{t('merchants.new')}</Button></div>
  </form>
}
