'use client'
import { useState } from 'react'
import { barcodeSvg, Code, printArea } from './codes.tsx'
import { useUi } from './context.tsx'
import { Dialog } from './dialog.tsx'
import { Button, Empty } from './parts.tsx'
import { useMe } from './tenant.tsx'

const SIZES = [[30, 20], [40, 20], [50, 30], [60, 40]] as const
export function Labels({ items, onClose }: { items: { id: string; name: string; price: number; code: string; count: number }[]; onClose(): void }) {
  const { t, money, name } = useUi(), me = useMe(), [size, setSize] = useState(2), [counts, setCounts] = useState(() => Object.fromEntries(items.map((i) => [i.id, i.count]))), [w, h] = SIZES[size]!
  return <Dialog title={t('product.labels')} help={t('label.note')} onClose={onClose} wide>{items.length === 0 ? <Empty title={t('common.none_found')} help={t('product.make_barcode')} /> : <>
    {/* Each label is its own page of exactly the label's size, which is what label printers expect. */}
    <style>{`@media print { @page { size: ${w}mm ${h}mm; margin: 0 } .label { width: ${w}mm; height: ${h}mm; break-after: page } }`}</style>
    <label className="no-print block max-w-xs font-medium">{t('label.size')}<select value={size} onChange={(e) => setSize(Number(e.target.value))} className="control mt-1">{SIZES.map(([a, b], i) => <option key={i} value={i}>{a} × {b} mm</option>)}</select></label>
    <ul className="no-print my-4 divide-y divide-line">{items.map((i) => <li key={i.id} className="flex items-center justify-between gap-3 py-2"><span>{i.name}</span><input type="number" min={0} max={1000} value={counts[i.id]} aria-label={`${t('label.count')}: ${i.name}`} onChange={(e) => setCounts({ ...counts, [i.id]: Math.min(1000, Math.max(0, Number(e.target.value))) })} className="control max-w-24" /></li>)}</ul>
    <div className="print-area flex max-h-72 flex-wrap gap-2 overflow-y-auto print:block print:max-h-none">{items.flatMap((i) => Array.from({ length: counts[i.id] ?? 0 }, (_, n) => <div key={`${i.id}${n}`} className={`label flex flex-col items-center justify-between overflow-hidden bg-white p-[1mm] text-center text-black ${n > 2 ? 'hidden print:flex' : ''}`} style={{ width: `${w}mm`, height: `${h}mm`, fontSize: `${h / 10}mm`, lineHeight: 1.25 }}><b className="w-full truncate">{h > 20 ? `${name(me.business)}، ` : ''}{i.name}</b><Code markup={barcodeSvg(i.code)} label={i.code} className="min-h-0 max-w-full flex-1 object-contain" /><b>{money(i.price)}</b></div>))}</div>
    <Button kind="primary" className="no-print mt-5" onClick={printArea}>{t('common.print')}</Button></>}</Dialog>
}
