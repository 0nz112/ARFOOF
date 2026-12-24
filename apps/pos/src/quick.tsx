'use client'
import { api, Button, Dialog, Failure, Labels, Scanner, useMayChange, useUi } from '@platform/ui'
import type { BarcodeResult, Category, Product } from '@platform/validation'
import { useQueryClient } from '@tanstack/react-query'
import { ScanLine } from 'lucide-react'
import { useEffect, useState } from 'react'

/** A product nobody entered yet, without leaving the till: name, price and barcode. The label can be printed right away. */
export function QuickProduct({ code, categories, onClose }: { code: string; categories: Category[]; onClose(): void }) {
  const { t, name: both, toast, fail } = useUi(), client = useQueryClient(), stocks = useMayChange('inventory.manage'), [name, setName] = useState(''), [price, setPrice] = useState(''), [barcode, setBarcode] = useState(code), [categoryId, setCategory] = useState(''), [quantity, setQuantity] = useState(''), [cost, setCost] = useState(''), [camera, setCamera] = useState(false), [busy, setBusy] = useState(false), [saved, setSaved] = useState<Product | null>(null)
  useEffect(() => { if (code) void api<BarcodeResult>('GET', `/barcodes/${encodeURIComponent(code)}`).then((r) => { if (r.suggestion) setName((n) => n || r.suggestion!.name) }, () => undefined) }, [code])
  const save = async () => {
    setBusy(true)
    try {
      const { id } = await api<{ id: string }>('POST', '/products', { nameAr: name, categoryId, tracksStock: stocks, variants: [{ sellingPrice: price, barcode }] }); if (!barcode) await api('POST', `/products/${id}/barcodes`)
      const p = await api<Product>('GET', `/products/${id}`); if (stocks && Number(quantity) > 0) await api('POST', '/stock/receive', { idempotencyKey: crypto.randomUUID(), items: [{ variantId: p.variants[0]!.id, quantity, lineCost: cost || 0 }] })
      await client.invalidateQueries({ queryKey: ['start'] }); toast(t('common.saved')); setSaved(p)
    } catch (e) { if (e instanceof Failure && Object.values(e.fields)[0] === 'invalid_barcode') toast(t('field.invalid_barcode'), 'bad'); else fail(e) } finally { setBusy(false) }
  }
  if (saved) { const v = saved.variants[0]!; return <Labels items={v.barcode ? [{ id: v.id, name: saved.nameAr, price: v.sellingPrice, code: v.barcode, count: Math.max(1, Math.floor(Number(quantity))) }] : []} onClose={onClose} /> }
  return <Dialog title={t('pos.new_product')} help={code ? t('pos.new_help') : undefined} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
    <label className="block font-medium">{t('product.name')}<input required autoFocus value={name} onChange={(e) => setName(e.target.value)} className="control mt-1" /></label>
    <div className="grid gap-4 sm:grid-cols-2"><label className="font-medium">{t('product.price')}<input required type="number" min={0} inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} className="control mt-1" /></label><label className="font-medium">{t('product.category')}<select value={categoryId} onChange={(e) => setCategory(e.target.value)} className="control mt-1"><option value="">{t('product.no_category')}</option>{categories.map((c) => <option key={c.id} value={c.id}>{both(c)}</option>)}</select></label></div>
    <div className="flex items-end gap-2"><label className="grow font-medium">{t('product.barcode')} <span className="font-normal text-muted">({t('common.optional')})</span><input dir={barcode ? 'ltr' : undefined} value={barcode} placeholder={t('pos.auto_barcode')} onChange={(e) => setBarcode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} className="control mt-1" /></label><Button aria-label={t('product.scan')} onClick={() => setCamera(true)}><ScanLine size={19} aria-hidden /></Button></div>
    {stocks && <div className="grid gap-4 sm:grid-cols-2"><label className="font-medium">{t('common.quantity')} <span className="font-normal text-muted">({t('common.optional')})</span><input type="number" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="control mt-1" /></label><label className="font-medium">{t('stock.line_cost')}<input type="number" min={0} value={cost} onChange={(e) => setCost(e.target.value)} className="control mt-1" /></label></div>}
    <Button type="submit" kind="primary" busy={busy} className="w-full">{t('pos.save_label')}</Button></form>
    {camera && <Scanner onClose={() => setCamera(false)} onCode={(c) => { setBarcode(c); setCamera(false) }} />}</Dialog>
}
