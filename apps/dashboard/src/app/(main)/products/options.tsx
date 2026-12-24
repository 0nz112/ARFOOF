'use client'
import { combine, TRADE, type Axis } from '@platform/commerce'
import { Button, useMe, useUi } from '@platform/ui'
import { Plus } from 'lucide-react'
import { useState } from 'react'

/** Pick the colours and sizes once; every combination becomes an option with its own stock and barcode. */
export function OptionMaker({ onMake }: { onMake(options: Record<string, string>[]): void }) {
  const { t, number, locale } = useUi(), axes = TRADE[useMe().business.trade].axes, [chosen, setChosen] = useState<Record<string, string[]>>({}), label = (n: readonly [string, string]) => n[locale === 'ar' ? 0 : 1]
  const all = combine(axes.map((a) => ({ name: a.name[0], values: chosen[a.name[0]] ?? [] })))
  return <section className="space-y-5 rounded-control border border-line p-4"><div><h3 className="font-semibold">{t('option.title')}</h3><p className="text-[0.9rem] text-muted">{t('option.help')}</p></div>
    {axes.map((a) => <AxisPicker key={a.name[0]} axis={a} label={label} values={chosen[a.name[0]] ?? []} onChange={(v) => setChosen({ ...chosen, [a.name[0]]: v })} />)}
    <Button disabled={!all.length || all.length > 100} onClick={() => { onMake(all); setChosen({}) }}>{all.length > 100 ? t('option.too_many') : t('option.make', { n: number(all.length) })}</Button></section>
}
function AxisPicker({ axis, label, values, onChange }: { axis: Axis; label(n: readonly [string, string]): string; values: string[]; onChange(v: string[]): void }) {
  const { t } = useUi(), [set, setSet] = useState(0), [text, setText] = useState(''), ready = axis.sets[set]?.values ?? [], toggle = (v: string) => onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]), add = () => { const v = text.trim().slice(0, 40); if (v && !values.includes(v)) onChange([...values, v]); setText('') }
  return <fieldset><legend className="mb-2 flex flex-wrap items-center gap-3 font-medium">{label(axis.name)}{axis.sets.length > 1 && <select value={set} aria-label={t('option.list')} onChange={(e) => setSet(Number(e.target.value))} className="control min-h-9! w-auto! py-0! text-[0.9rem]">{axis.sets.map((s, i) => <option key={i} value={i}>{label(s.name)}</option>)}</select>}</legend>
    <div className="flex flex-wrap gap-2">{[...ready, ...values.filter((v) => !ready.includes(v))].map((v) => <button key={v} type="button" aria-pressed={values.includes(v)} onClick={() => toggle(v)} className="chip px-3.5!">{v}</button>)}<span className="flex gap-1"><input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} aria-label={`${t('option.other')}: ${label(axis.name)}`} placeholder={t('option.other')} className="control w-28!" /><Button aria-label={t('common.add')} onClick={add}><Plus size={17} aria-hidden /></Button></span></div></fieldset>
}
