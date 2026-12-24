'use client'
import { api, Button, Scanner, useUi } from '@platform/ui'
import type { Page, Product, Variant } from '@platform/validation'
import { useQuery } from '@tanstack/react-query'
import { ScanLine } from 'lucide-react'
import { useEffect, useState } from 'react'

export const useLater = (value: string): string => { const [v, set] = useState(value); useEffect(() => { const id = setTimeout(() => set(value), 250); return () => clearTimeout(id) }, [value]); return v }
export interface Picked { product: Product; variant: Variant }
export const variantName = (p: { nameAr: string }, v: { title: string }): string => (v.title ? `${p.nameAr}، ${v.title}` : p.nameAr)
/** Finds a product by typing, by a USB scanner (which types and presses Enter) or by camera. */
export function ProductPicker({ onPick }: { onPick(p: Picked): void }) {
  const { t, number, toast } = useUi(), [text, setText] = useState(''), [camera, setCamera] = useState(false), q = useLater(text.trim())
  const found = useQuery({ queryKey: ['pick', q], enabled: q.length > 1, queryFn: () => api<Page<Product>>('GET', `/products?pageSize=8&search=${encodeURIComponent(q)}`) })
  const choose = (p: Product, v: Variant) => { onPick({ product: p, variant: v }); setText('') }
  const exact = async (code: string) => { const r = await api<Page<Product>>('GET', `/products?pageSize=2&search=${encodeURIComponent(code)}`).catch(() => null), p = r?.items.find((x) => x.variants.some((v) => v.barcode === code || v.sku === code)); if (p) choose(p, p.variants.find((v) => v.barcode === code || v.sku === code)!); else toast(t('pos.no_barcode'), 'bad') }
  return <div className="relative"><div className="flex gap-2"><input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) void exact(text.trim()) } }} aria-label={t('stock.pick')} placeholder={t('stock.pick')} className="control" /><Button onClick={() => setCamera(true)} aria-label={t('product.scan')}><ScanLine size={20} aria-hidden /></Button></div>
    {text.trim().length > 1 && found.data && <ul className="panel absolute inset-x-0 top-full z-10 mt-1 max-h-72 divide-y divide-line overflow-y-auto">{found.data.items.length === 0 && <li className="px-4 py-3 text-muted">{t('common.none_found')}</li>}{found.data.items.flatMap((p) => p.variants.map((v) => <li key={v.id}><button type="button" onClick={() => choose(p, v)} className="flex w-full justify-between gap-3 px-4 py-2.5 text-start hover:bg-sunk"><span>{variantName(p, v)}</span><span className="text-muted">{number(v.onHand)}</span></button></li>))}</ul>}
    {camera && <Scanner onClose={() => setCamera(false)} onCode={(c) => { setCamera(false); void exact(c) }} />}</div>
}
export function Pages({ page, total, size, go }: { page: number; total: number; size: number; go(p: number): void }) {
  const { t, number } = useUi()
  return total > size ? <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-muted"><span>{t('common.of', { n: number(Math.min(page * size, total)), max: number(total) })}</span><div className="flex gap-2"><Button disabled={page <= 1} onClick={() => go(page - 1)}>{t('common.previous')}</Button><Button disabled={page * size >= total} onClick={() => go(page + 1)}>{t('common.next')}</Button></div></div> : null
}
