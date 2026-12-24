'use client'
import type { AddonGroup } from '@platform/commerce'
import { api, Button, Dialog, Empty, Input, Loaded, PageHead, useSchemaForm, useUi } from '@platform/ui'
import { saveAddonGroup } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useFieldArray } from 'react-hook-form'
import { useMayChange } from '../../../me.tsx'

export default function Page() {
  const { t, money, number, name } = useUi(), client = useQueryClient(), can = useMayChange('products.edit_price'), [open, setOpen] = useState<AddonGroup | 'new' | null>(null), query = useQuery({ queryKey: ['addons'], queryFn: () => api<AddonGroup[]>('GET', '/addons') }), add = can && <Button kind="primary" onClick={() => setOpen('new')}>{t('addon.add')}</Button>
  return <><PageHead title={t('addon.title')}>{(query.data?.length ?? 0) > 0 && add}</PageHead><p className="-mt-3 mb-5 max-w-[65ch] text-muted">{t('addon.help')}</p><Loaded query={query}>{(all) => all.length === 0 ? <div className="panel"><Empty title={t('addon.none')} help={t('addon.none_help')}>{add}</Empty></div> : <ul className="grid gap-4 md:grid-cols-2">{all.map((g) => <li key={g.id} className="panel p-5"><div className="flex items-start justify-between gap-3"><div><h2>{name(g)}</h2><p className="text-[0.9rem] text-muted">{g.min > 0 ? t('addon.pick_min', { n: number(g.min) }) : t('addon.pick_max', { n: number(g.max) })}</p></div>{can && <Button onClick={() => setOpen(g)}>{t('common.edit')}</Button>}</div><ul className="mt-3 space-y-1">{g.choices.map((c) => <li key={c.id} className={`flex justify-between ${c.isActive ? '' : 'text-muted line-through'}`}><span>{name(c)}</span><span>{c.price > 0 ? `+${money(c.price)}` : t('addon.free')}</span></li>)}</ul></li>)}</ul>}</Loaded>
    {open && <Editor group={open === 'new' ? null : open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void client.invalidateQueries({ queryKey: ['addons'] }) }} />}</>
}
function Editor({ group: g, onClose, onDone }: { group: AddonGroup | null; onClose(): void; onDone(): void }) {
  const { t, fail } = useUi(), blank = { nameAr: '', nameEn: '', price: 0, isActive: true }, { form, submit, busy } = useSchemaForm(saveAddonGroup, { nameAr: g?.nameAr ?? '', nameEn: g?.nameEn ?? '', min: g?.min ?? 0, max: g?.max ?? 3, choices: g?.choices ?? [blank] }, async (v) => { await api(g ? 'PATCH' : 'POST', g ? `/addons/${g.id}` : '/addons', v); onDone() }), list = useFieldArray({ control: form.control, name: 'choices', keyName: 'key' })
  const remove = async () => { if (!window.confirm(t('addon.remove_help'))) return; try { await api('DELETE', `/addons/${g!.id}`); onDone() } catch (e) { fail(e) } }
  return <Dialog title={t(g ? 'addon.edit' : 'addon.add')} onClose={onClose} wide><form onSubmit={(e) => void submit(e)} noValidate className="space-y-5"><div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]"><Input form={form} name="nameAr" label={t('addon.name')} hint={t('addon.name_hint')} autoFocus /><Input form={form} name="min" label={t('addon.min')} type="number" min={0} /><Input form={form} name="max" label={t('addon.max')} type="number" min={1} /></div>
    <fieldset><legend className="mb-2 font-semibold">{t('addon.choices')}</legend><ul className="space-y-2">{list.fields.map((f, i) => <li key={f.key} className="grid grid-cols-[1fr_8rem_auto] items-start gap-2"><Input form={form} name={`choices.${i}.nameAr`} label={t('addon.choice')} /><Input form={form} name={`choices.${i}.price`} label={t('addon.price')} type="number" min={0} inputMode="numeric" /><button type="button" disabled={list.fields.length === 1} aria-label={t('common.delete')} onClick={() => list.remove(i)} className="mt-7 flex size-11 items-center justify-center rounded-control text-bad hover:bg-sunk disabled:opacity-40"><Trash2 size={18} aria-hidden /></button></li>)}</ul><Button kind="quiet" className="mt-2" onClick={() => list.append(blank)}><Plus size={18} aria-hidden />{t('addon.add_choice')}</Button></fieldset>
    <div className="flex justify-between gap-2">{g ? <Button kind="danger" onClick={() => void remove()}>{t('common.delete')}</Button> : <span />}<Button type="submit" kind="primary" busy={busy}>{t('common.save')}</Button></div></form></Dialog>
}
