'use client'
import { TRADE, type Look, type Trade } from '@platform/commerce'
import { GOVERNORATES } from '@platform/localization'
import { LOOK_THEMES, THEMES } from '@platform/themes'
import { api, Button, Checkbox, CopyLine, Input, Loaded, Select, useSchemaForm, useUi } from '@platform/ui'
import { onboarding, type StoreSettings } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useState } from 'react'
import { Looks, ToolList, Trades } from '../../../looks.tsx'
import { useMe } from '../../../me.tsx'
import { previewBase, Templates } from '../../../templates.tsx'

export default function Page() { const query = useQuery({ queryKey: ['store-settings'], queryFn: () => api<StoreSettings>('GET', '/store-settings') }); return <Loaded query={query}>{(s) => <Wizard s={s} />}</Loaded> }
const STEPS = ['setup.step1', 'setup.step_look', 'setup.step2', 'setup.step3'] as const
function Wizard({ s }: { s: StoreSettings }) {
  const { t, locale, name, setLook } = useUi(), me = useMe(), client = useQueryClient(), [step, setStep] = useState(0), [done, setDone] = useState(false)
  const { form, submit, busy } = useSchemaForm(onboarding, { nameAr: me.business.nameAr, category: (s.category ?? 'general') as Trade, themeKey: s.themeKey ?? `sanad-${me.business.look}`, whatsapp: '', governorate: 'baghdad', address: '', deliveryFee: 5000, otherFee: 8000, look: me.business.look, tables: 10, shelves: true }, async (v) => { await api('POST', '/onboarding', v); setDone(true); await client.invalidateQueries() })
  const category = form.watch('category') as Trade, themeKey = form.watch('themeKey') as string, look = form.watch('look') as Look, trade = TRADE[category], go = (n: number) => { setStep(n); window.scrollTo({ top: 0 }) }, next = async () => { if (await form.trigger(['nameAr', 'category', 'whatsapp', 'governorate', 'address', 'tables'])) go(1) }
  if (done) return <section className="mx-auto max-w-lg text-center"><div aria-hidden className="mx-auto mb-6 size-20 bg-[#ff4800] animate-[logo-drop_520ms_cubic-bezier(.2,.9,.3,1)]" /><h1>{t('setup.done')}</h1><p className="mt-2 text-muted">{t('setup.done_help')}</p><div className="panel mt-6 px-5 text-start"><CopyLine label={t('merchant.storefront')} value={s.url} /><CopyLine label={t('merchant.pos')} value={s.posUrl} /></div><Link href="/products" className="cta mt-6 inline-flex min-h-11 items-center px-6 font-medium">{t('product.add')}</Link></section>
  return <div className="mx-auto max-w-5xl"><h1>{t('setup.title')}</h1><ol className="my-6 grid grid-cols-4 gap-2">{STEPS.map((k, i) => <li key={k} aria-current={i === step ? 'step' : undefined} className={`border-t-4 pt-2 font-medium max-sm:text-[0.82rem] ${i <= step ? 'border-brand' : 'border-line text-muted'}`}>{t(k)}</li>)}</ol>
    <form onSubmit={(e) => void submit(e)} noValidate>
      {step === 0 && <div className="space-y-6"><section><h2 className="mb-1">{t('setup.pick_trade')}</h2><p className="mb-3 text-muted">{t('setup.trade_help')}</p><Trades chosen={category} onChoose={(k) => { form.setValue('category', k); if (!themeKey.startsWith('sanad-')) form.setValue('themeKey', `sanad-${look}`) }} /></section>
        <section className="panel grid gap-6 p-5 md:grid-cols-[1.2fr_1fr]"><div><h2 className="mb-2">{t('setup.prepares', { trade: t(`category.${category}`) })}</h2><ToolList tools={trade.tools} /></div><div className="space-y-3"><Checkbox form={form} name="shelves" label={t('setup.shelves')} /><p className="text-[0.9rem] text-muted">{trade.shelves.map(([ar, en]) => name({ nameAr: ar, nameEn: en })).join('، ')}</p>{trade.tools.includes('tables') && <Input form={form} name="tables" label={t('setup.tables')} type="number" min={0} max={100} inputMode="numeric" />}</div></section>
        <section className="panel grid gap-5 p-5 sm:grid-cols-2"><Input form={form} name="nameAr" label={t('create.name')} /><Input form={form} name="whatsapp" label={t('settings.whatsapp')} type="tel" optional code /><Select form={form} name="governorate" label={t('settings.governorate')}>{Object.entries(GOVERNORATES).map(([k, [ar, en]]) => <option key={k} value={k}>{locale === 'ar' ? ar : en}</option>)}</Select><Input form={form} name="address" label={t('settings.address')} optional /></section></div>}
      {step === 1 && <><h2>{t('look.title')}</h2><p className="mb-4 text-muted">{t('look.help')}</p><Looks chosen={look} onChoose={(l) => { form.setValue('look', l); setLook(l); if (themeKey.startsWith('sanad-')) form.setValue('themeKey', `sanad-${l}`) }} /></>}
      {step === 2 && <><h2>{t('store.template')}</h2><p className="mb-4 text-muted">{t('setup.pick_template')}</p><Templates themes={[LOOK_THEMES.find((k) => k.key === `sanad-${look}`)!, ...THEMES.filter((k) => k.category === category)]} chosen={themeKey || null} trade={category} previewBase={previewBase(s.url)} onChoose={(k) => form.setValue('themeKey', k)} /></>}
      {step === 3 && <div className="panel grid gap-5 p-6 sm:grid-cols-2"><Input form={form} name="deliveryFee" label={t('setup.own_fee')} type="number" min={0} inputMode="numeric" /><Input form={form} name="otherFee" label={t('setup.other_fee')} type="number" min={0} inputMode="numeric" /></div>}
      <div className="mt-6 flex justify-between gap-2">{step > 0 ? <Button onClick={() => go(step - 1)}>{t('common.back')}</Button> : <span />}{/* Keys keep these as separate buttons. Without them the click on Continue would also press Open the shop. */}{step === 0 ? <Button key="a" kind="primary" onClick={() => void next()}>{t('common.continue')}</Button> : step < 3 ? <Button key={step} kind="primary" onClick={() => go(step + 1)}>{t('common.continue')}</Button> : <Button key="c" type="submit" kind="primary" busy={busy}>{t('setup.finish')}</Button>}</div></form></div>
}
