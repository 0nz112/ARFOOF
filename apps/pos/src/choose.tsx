'use client'
import { chooseAddons, cleanSerial, type AddonGroup } from '@platform/commerce'
import { api, Button, Dialog, Empty, Loaded, Scanner, useTool, useUi } from '@platform/ui'
import type { Page, PosItem, Serial } from '@platform/validation'
import { useQuery } from '@tanstack/react-query'
import { Minus, Plus, ScanLine } from 'lucide-react'
import { useState } from 'react'
import { groupsOf, makeLine, type Group, type Line } from './cart.ts'

/** Everything to settle before a product goes on the bill: colour and size, add-ons, a note, or which exact device. */
export function Choose({ group, addonGroups, first, taken, onAdd, onClose }: { group: Group; addonGroups: AddonGroup[]; first?: PosItem; taken: string[]; onAdd(lines: Line[]): void; onClose(): void }) {
  const { t, money, number, name } = useUi(), kitchen = useTool('kitchen'), [picked, setPicked] = useState<PosItem | undefined>(first ?? (group.items.length === 1 ? group.items[0] : undefined)), [addons, setAddons] = useState<string[]>([]), [note, setNote] = useState(''), [quantity, setQuantity] = useState(1), [serials, setSerials] = useState<string[]>([])
  const groups = groupsOf(group.items[0]!, addonGroups), numbered = group.items[0]!.tracksSerials, more = groups.length > 0 || numbered || kitchen, priced = chooseAddons(groups, addons), title = name({ nameAr: group.name, nameEn: group.nameEn })
  // With nothing else to ask, touching a size is enough.
  const choose = (i: PosItem) => { if (more) { setPicked(i); setSerials([]) } else onAdd([makeLine({ variantId: i.variantId, quantity: 1, discount: 0 })]) }
  const toggle = (g: AddonGroup, id: string) => setAddons((all) => (all.includes(id) ? all.filter((x) => x !== id) : g.max === 1 ? [...all.filter((x) => !g.choices.some((c) => c.id === x)), id] : all.filter((x) => g.choices.some((c) => c.id === x)).length < g.max ? [...all, id] : all))
  const ready = picked && priced && (!numbered || serials.length > 0), total = picked && priced ? (picked.price + priced.extra) * (numbered ? serials.length : quantity) : 0
  const done = () => onAdd(numbered ? serials.map((serial) => makeLine({ variantId: picked!.variantId, quantity: 1, discount: 0, addons, note, serial })) : [makeLine({ variantId: picked!.variantId, quantity, discount: 0, addons, note: note.trim() })])
  return <Dialog title={title} onClose={onClose}><div className="space-y-5">
    {group.items.length > 1 && <Options items={group.items} picked={picked} onPick={choose} />}
    {groups.map((g) => <fieldset key={g.id}><legend className="mb-2 font-semibold">{name(g)} <span className="font-normal text-muted">{g.min > 0 ? t('addon.pick_min', { n: number(g.min) }) : t('addon.pick_max', { n: number(g.max) })}</span></legend><div className="flex flex-wrap gap-2">{g.choices.filter((c) => c.isActive).map((c) => <button key={c.id} type="button" aria-pressed={addons.includes(c.id)} onClick={() => toggle(g, c.id)} className="chip">{name(c)}{c.price > 0 && <span className="font-normal">+{money(c.price)}</span>}</button>)}</div></fieldset>)}
    {numbered && picked && <Devices item={picked} taken={taken} chosen={serials} onChange={setSerials} />}
    {kitchen && <label className="block font-medium">{t('kitchen.note')} <span className="font-normal text-muted">({t('common.optional')})</span><input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder={t('kitchen.note_hint')} className="control mt-1" /></label>}
    {more && <div className="flex items-center gap-3 border-t border-line pt-4">{!numbered && <Stepper value={quantity} onChange={setQuantity} />}<Button kind="primary" disabled={!ready} onClick={done} className="min-h-13! grow text-lg">{t('common.add')}{total > 0 && <span className="tabular-nums">{money(total)}</span>}</Button></div>}</div></Dialog>
}
export function Stepper({ value, onChange, fixed = false }: { value: number; onChange(n: number): void; fixed?: boolean }) {
  const { number } = useUi(), step = 'grid size-10 place-items-center disabled:opacity-40'
  return <span className="inline-flex shrink-0 items-center rounded-control border border-line bg-surface"><button type="button" aria-label="+" disabled={fixed} onClick={() => onChange(Math.round((value + 1) * 1000) / 1000)} className={step}><Plus size={16} aria-hidden /></button><b className="min-w-7 text-center tabular-nums">{number(value)}</b><button type="button" aria-label="-" onClick={() => onChange(Math.round((value - 1) * 1000) / 1000)} className={step}><Minus size={16} aria-hidden /></button></span>
}
/** Two choices, such as colour and size, make a table with what is left of each. Anything else is a row of buttons. */
function Options({ items, picked, onPick }: { items: PosItem[]; picked?: PosItem; onPick(i: PosItem): void }) {
  const { t, money, number } = useUi(), axes = Object.keys(items[0]!.options), table = axes.length === 2 && items.every((i) => axes.every((a) => i.options[a])), left = (i: PosItem) => (i.available === null ? '' : i.available <= 0 ? t('shop.sold_out') : number(i.available))
  const cell = (i: PosItem, label: string, inside = label) => <button type="button" aria-label={`${label}${left(i) && `، ${left(i)}`}`} aria-pressed={picked?.variantId === i.variantId} onClick={() => onPick(i)} className={`chip w-full flex-col gap-0! px-3! py-1.5 leading-snug ${i.available !== null && i.available <= 0 ? 'opacity-55' : ''}`}><span>{inside}</span></button>
  if (!table) return <div className="flex flex-wrap gap-2">{items.map((i) => <span key={i.variantId}>{cell(i, i.title || i.sku, `${i.title || i.sku}، ${money(i.price)}${left(i) && ` (${left(i)})`}`)}</span>)}</div>
  const [rows, columns] = axes.map((a) => [...new Set(items.map((i) => i.options[a]!))]) as [string[], string[]]
  return <div className="overflow-x-auto"><table className="w-full border-separate border-spacing-1.5 text-center"><thead><tr><th className="text-start font-medium text-muted">{axes[0]}</th>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r}><th scope="row" className="whitespace-nowrap text-start font-semibold">{r}</th>{columns.map((c) => { const i = items.find((x) => x.options[axes[0]!] === r && x.options[axes[1]!] === c); return <td key={c}>{i && cell(i, `${r} ${c}`, left(i) || '+')}</td> })}</tr>)}</tbody></table></div>
}
/** Devices are sold one by one: scan the box or pick the number. */
function Devices({ item, taken, chosen, onChange }: { item: PosItem; taken: string[]; chosen: string[]; onChange(s: string[]): void }) {
  const { t, toast } = useUi(), [text, setText] = useState(''), [camera, setCamera] = useState(false), query = useQuery({ queryKey: ['serials', item.variantId], staleTime: 0, queryFn: () => api<Page<Serial>>('GET', `/serials?status=in_stock&pageSize=200&variantId=${item.variantId}`) })
  const free = (query.data?.items ?? []).map((s) => s.serial).filter((s) => !taken.includes(s)), toggle = (s: string) => onChange(chosen.includes(s) ? chosen.filter((x) => x !== s) : [...chosen, s])
  const read = (raw: string) => { const s = cleanSerial(raw); setCamera(false); setText(''); if (!free.includes(s)) toast(t('error.SERIAL_UNAVAILABLE'), 'bad'); else if (!chosen.includes(s)) toggle(s) }
  return <section><h3 className="mb-2 font-semibold">{t('serial.which')}</h3><div className="flex gap-2"><input dir={text ? 'ltr' : undefined} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); read(text) } }} aria-label={t('serial.number')} placeholder={t('serial.scan')} className="control" /><Button aria-label={t('product.scan')} onClick={() => setCamera(true)}><ScanLine size={19} aria-hidden /></Button></div>
    <Loaded query={query}>{() => free.length === 0 ? <Empty title={t('serial.none')} /> : <div className="mt-3 flex max-h-52 flex-wrap gap-2 overflow-y-auto">{free.filter((s) => s.includes(cleanSerial(text))).slice(0, 60).map((s) => <button key={s} type="button" aria-pressed={chosen.includes(s)} onClick={() => toggle(s)} className="chip"><bdi dir="ltr" className="tabular-nums">{s}</bdi></button>)}</div>}</Loaded>
    {camera && <Scanner onClose={() => setCamera(false)} onCode={read} />}</section>
}
