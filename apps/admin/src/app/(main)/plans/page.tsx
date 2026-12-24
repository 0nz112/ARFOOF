'use client'
import { api, Button, Checkbox, Dialog, Empty, Input, Loaded, PageHead, Tag, useSchemaForm, useUi } from '@platform/ui'
import { savePlan, type Plan } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useCan } from '../../../me.tsx'

export default function Page() {
  const { t, name, money, number } = useUi(), client = useQueryClient(), can = useCan('plans.manage'), [editing, setEditing] = useState<Plan | 'new' | null>(null)
  const query = useQuery({ queryKey: ['plans'], queryFn: () => api<Plan[]>('GET', '/platform/plans') })
  const limit = (n: number | null) => (n === null ? t('common.unlimited') : number(n)), add = can && <Button kind="primary" onClick={() => setEditing('new')}>{t('plans.new')}</Button>
  return <><PageHead title={t('nav.plans')}>{add}</PageHead>
    <div className="panel"><Loaded query={query}>{(plans) => plans.length === 0 ? <Empty title={t('plans.empty_title')} help={t('plans.empty_help')}>{add}</Empty> : <div className="relative overflow-x-auto"><table className="data"><thead><tr><th>{t('create.plan')}</th><th>{t('cycle.monthly')}</th><th>{t('cycle.annual')}</th><th>{t('plans.limits')}</th><th>{t('plans.trial')}</th><th><span className="sr-only">{t('common.edit')}</span></th></tr></thead>
      <tbody>{plans.map((p) => <tr key={p.id}><td><span className="font-semibold">{name(p)}</span> {!p.isActive && <Tag tone="bg-sunk text-muted">{t('plans.inactive')}</Tag>}</td><td className="whitespace-nowrap">{money(p.monthlyPrice, p.currency)}</td><td className="whitespace-nowrap">{money(p.annualPrice, p.currency)}</td><td className="min-w-52">{t('plans.limits_line', { products: limit(p.maxProducts), employees: limit(p.maxEmployees), branches: limit(p.maxBranches) })}</td><td>{number(p.trialDays)}</td><td className="text-end">{can && <Button kind="quiet" onClick={() => setEditing(p)} aria-label={`${t('common.edit')}: ${name(p)}`}>{t('common.edit')}</Button>}</td></tr>)}</tbody></table></div>}</Loaded></div>
    {editing && <Editor plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void client.invalidateQueries({ queryKey: ['plans'] }) }} />}</>
}
function Editor({ plan, onClose, onSaved }: { plan: Plan | null; onClose(): void; onSaved(): void }) {
  const { t, toast } = useUi(), text = (n: number | null | undefined) => n ?? ''
  const { form, submit, busy } = useSchemaForm(savePlan, { code: plan?.code ?? '', nameAr: plan?.nameAr ?? '', nameEn: plan?.nameEn ?? '', monthlyPrice: plan?.monthlyPrice ?? '', annualPrice: plan?.annualPrice ?? '', trialDays: plan?.trialDays ?? 14, graceDays: plan?.graceDays ?? 3, maxProducts: text(plan?.maxProducts), maxEmployees: text(plan?.maxEmployees), maxBranches: text(plan?.maxBranches), maxStorageMb: text(plan?.maxStorageMb), customDomain: plan?.customDomain ?? false, isActive: plan?.isActive ?? true },
    async (v) => { await api(plan ? 'PATCH' : 'POST', plan ? `/platform/plans/${plan.id}` : '/platform/plans', v); toast(t('common.saved')); onSaved() })
  const n = { type: 'number', min: 0, inputMode: 'numeric' } as const
  return <Dialog title={t(plan ? 'plans.edit' : 'plans.new')} onClose={onClose} wide><form onSubmit={(e) => void submit(e)} noValidate className="space-y-6">
    <div className="grid gap-4 sm:grid-cols-3"><Input form={form} name="nameAr" label={t('plans.name_ar')} dir="rtl" autoFocus /><Input form={form} name="nameEn" label={t('plans.name_en')} code /><Input form={form} name="code" label={t('plans.code')} hint={t('plans.code_hint')} code /></div>
    <div className="grid gap-4 sm:grid-cols-2"><Input form={form} name="monthlyPrice" label={t('plans.monthly')} {...n} /><Input form={form} name="annualPrice" label={t('plans.annual')} {...n} /><Input form={form} name="trialDays" label={t('plans.trial')} {...n} /><Input form={form} name="graceDays" label={t('plans.grace')} hint={t('plans.grace_hint')} {...n} /></div>
    <fieldset><legend className="font-semibold">{t('plans.limits')}</legend><p className="mb-3 text-[0.87rem] text-muted">{t('plans.limit_hint')}</p><div className="grid grid-cols-2 gap-4 sm:grid-cols-4"><Input form={form} name="maxProducts" label={t('plans.max_products')} {...n} /><Input form={form} name="maxEmployees" label={t('plans.max_employees')} {...n} /><Input form={form} name="maxBranches" label={t('plans.max_branches')} {...n} min={1} /><Input form={form} name="maxStorageMb" label={t('plans.max_storage')} {...n} /></div></fieldset>
    <div className="flex flex-wrap gap-x-8"><Checkbox form={form} name="customDomain" label={t('plans.custom_domain')} /><Checkbox form={form} name="isActive" label={t('plans.active')} /></div>
    <div className="flex justify-end gap-2"><Button onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" kind="primary" busy={busy}>{t(plan ? 'common.save' : 'plans.new')}</Button></div></form></Dialog>
}
