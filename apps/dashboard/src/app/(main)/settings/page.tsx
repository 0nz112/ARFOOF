'use client'
import { formatPhone, GOVERNORATES } from '@platform/localization'
import { api, Button, Input, Loaded, Notice, PageHead, Select, TextArea, useSchemaForm, useUi } from '@platform/ui'
import { saveSettings, type Settings } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMayChange } from '../../../me.tsx'

export default function Page() {
  const { t } = useUi(), query = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('GET', '/settings'), refetchOnWindowFocus: false })
  return <><PageHead title={t('nav.settings')} /><Loaded query={query}>{(s) => <Fields key={s.version} settings={s} />}</Loaded></>
}
function Fields({ settings: s }: { settings: Settings }) {
  const { t, locale, toast } = useUi(), client = useQueryClient(), can = useMayChange('settings.manage'), shown = (p: string | null) => (p ? formatPhone(p) : '')
  const { form, submit, busy } = useSchemaForm(saveSettings, { nameAr: s.nameAr, nameEn: s.nameEn, description: s.description, phone: shown(s.phone), whatsapp: shown(s.whatsapp), governorate: (s.governorate ?? '') as '', address: s.address, version: s.version },
    async (v) => { await api('PATCH', '/settings', v); toast(t('common.saved')); await client.invalidateQueries() })
  return <form onSubmit={(e) => void submit(e)} noValidate className="panel max-w-3xl p-5 sm:p-7">{!can && <div className="mb-5"><Notice tone="warn">{t('settings.read_only')}</Notice></div>}
    <fieldset disabled={!can} className="grid gap-5 sm:grid-cols-2"><Input form={form} name="nameAr" label={t('settings.name_ar')} dir="rtl" /><Input form={form} name="nameEn" label={t('settings.name_en')} optional code />
      <div className="sm:col-span-2"><TextArea form={form} name="description" label={t('settings.description')} optional /></div><Input form={form} name="phone" label={t('create.phone')} type="tel" optional code /><Input form={form} name="whatsapp" label={t('settings.whatsapp')} type="tel" optional code />
      <Select form={form} name="governorate" label={t('settings.governorate')} optional><option value="">{t('create.choose')}</option>{Object.entries(GOVERNORATES).map(([k, [ar, en]]) => <option key={k} value={k}>{locale === 'ar' ? ar : en}</option>)}</Select><Input form={form} name="address" label={t('settings.address')} optional /></fieldset>
    {can && <Button type="submit" kind="primary" busy={busy} className="mt-6">{t('common.save')}</Button>}</form>
}
