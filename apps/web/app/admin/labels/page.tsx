'use client';
import { LABEL_SIZES } from '@rufuf/shared';
import { Printer, Trash2, Wand2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ProductPicker } from '@/components/picker';
import { Need } from '@/components/shell';
import { Button, Check, cn, Empty, Field, Input, num, PageHead, Panel } from '@/components/ui';
import { api, post } from '@/lib/api';
import { LABEL_CSS, labelHtml, labelsPage, printHtml, type LabelItem, type LabelOpts } from '@/lib/print';
import { useError, useMe, useUi } from '@/lib/ui';

interface Row { id: string; name: string; code: string; format: string; sku: string; price: any; copies: string; stock: number }
const row = (v: any, p: any): Row => ({ id: v.id, name: p.nameAr + (v.label ? ` ${v.label}` : ''), code: v.barcodes[0]?.code ?? '', format: v.barcodes[0]?.format ?? 'CODE128', sku: v.sku, price: v.effectivePrice, copies: '1', stock: Math.max(0, Math.floor(v.available)) });

export default function Labels() {
  const { t, lang } = useUi(), { me, settings, can } = useMe(), err = useError(); const [rows, setRows] = useState<Row[]>([]), [busy, setBusy] = useState(false);
  const [o, setO] = useState<LabelOpts>({ w: 40, h: 30, name: true, price: true, sku: false, store: true, logo: false }); const x = { store: me.store, lang, t }, set = (p: Partial<LabelOpts>) => setO({ ...o, ...p });
  useEffect(() => { const ids = new URLSearchParams(location.search).get('ids'); if (ids) void (async () => { for (const id of ids.split(',').slice(0, 100)) try { const p = await api('/products/' + id); setRows((r) => [...r, ...p.variants.filter((v: any) => v.isActive && !r.some((y) => y.id === v.id)).map((v: any) => row(v, p))]); } catch { /* حُذف */ } })(); }, []);
  const items: LabelItem[] = rows.filter((r) => r.code).map((r) => ({ ...r, copies: Math.min(500, num(r.copies) ?? 0) })), n = items.reduce((s, i) => s + i.copies, 0), patch = (k: number, p: Partial<Row>) => setRows(rows.map((y, j) => (j === k ? { ...y, ...p } : y)));
  const print = async () => { setBusy(true); try { await printHtml(labelsPage(items, o, x), { settings, kind: 'label', w: o.w, h: o.h }); } catch (e) { err(e); } finally { setBusy(false); } };
  return <Need p="products.view"><style>{LABEL_CSS}</style><PageHead title={t('ملصقات الباركود', 'Barcode labels')}><Button variant="primary" size="lg" disabled={!n} busy={busy} onClick={print} data-testid="print-labels"><Printer className="size-5" />{t(`طباعة ${n} ملصق`, `Print ${n} labels`)}</Button></PageHead>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]"><div className="grid min-w-0 gap-5"><Panel><ProductPicker onPick={(v) => setRows((r) => (r.some((y) => y.id === v.id) ? r.map((y) => (y.id === v.id ? { ...y, copies: String((num(y.copies) ?? 0) + 1) } : y)) : [...r, row(v, v.product)]))} />
      {rows.length ? <ul className="mt-3 divide-y divide-line">{rows.map((r, k) => <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5"><span className="min-w-40 flex-1"><span className="font-medium">{r.name}</span><span className="num block text-sm text-muted" dir="ltr">{r.code || '-'}</span></span>
        {!r.code && can('products.create') ? <Button size="sm" variant="soft" onClick={async () => { try { const b = await post(`/variants/${r.id}/barcode`); patch(k, { code: b.code, format: b.format }); } catch (e) { err(e); } }}><Wand2 className="size-4" />{t('توليد باركود', 'Create barcode')}</Button> : <><Button size="sm" variant="ghost" onClick={() => patch(k, { copies: String(r.stock) })}>{t('بعدد المخزون', 'Match stock')}</Button><Input aria-label={t('عدد النسخ', 'Copies')} dir="ltr" inputMode="numeric" className="num w-20 text-center" value={r.copies} onChange={(e) => patch(k, { copies: e.target.value })} data-testid="copies" /></>}
        <Button size="iconSm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== k))} aria-label={t('حذف', 'Remove')}><Trash2 className="size-4 text-danger" /></Button></li>)}</ul> : <Empty title={t('أضف المنتجات التي تريد طباعة ملصقاتها', 'Add the products you want labels for')} />}</Panel>
      {items.length > 0 && <Panel title={t('معاينة بالحجم الفعلي', 'Preview at actual size')}><div className="flex flex-wrap gap-3 overflow-x-auto p-1" data-testid="label-preview">{items.slice(0, 12).map((i, k) => <div key={k} className="shadow-[0_0_0_1px_var(--line)]" dangerouslySetInnerHTML={{ __html: labelHtml(i, o, x) }} />)}</div></Panel>}</div>
      <Panel title={t('تصميم الملصق', 'Label design')}><div className="grid gap-4"><div className="grid grid-cols-2 gap-2">{LABEL_SIZES.map(([w, h]) => <button key={w} type="button" aria-pressed={o.w === w && o.h === h} onClick={() => set({ w, h })} className={cn('num h-11 rounded-lg border border-line font-medium', o.w === w && o.h === h && 'border-brand bg-brand-soft text-brand')} dir="ltr">{w} × {h} mm</button>)}</div>
        <div className="grid grid-cols-2 gap-3"><Field label={t('عرض مخصص (مم)', 'Custom width (mm)')}><Input type="number" min={20} max={110} value={o.w} onChange={(e) => set({ w: Math.min(110, Math.max(20, +e.target.value || 20)) })} dir="ltr" /></Field><Field label={t('ارتفاع مخصص (مم)', 'Custom height (mm)')}><Input type="number" min={15} max={150} value={o.h} onChange={(e) => set({ h: Math.min(150, Math.max(15, +e.target.value || 15)) })} dir="ltr" /></Field></div>
        <div className="grid gap-1"><Check checked={o.name} onChange={(name) => set({ name })}>{t('اسم المنتج', 'Product name')}</Check><Check checked={o.price} onChange={(price) => set({ price })}>{t('السعر', 'Price')}</Check><Check checked={o.sku} onChange={(sku) => set({ sku })}>{t('رقم المنتج SKU', 'SKU')}</Check><Check checked={o.store} onChange={(store) => set({ store })}>{t('اسم المتجر', 'Store name')}</Check><Check checked={o.logo} disabled={!settings.logoId} onChange={(logo) => set({ logo })}>{t('الشعار', 'Logo')}</Check></div>
        <p className="text-sm text-muted">{t('في نافذة الطباعة اختر طابعة الملصقات، والهوامش «بلا»، والمقياس 100%.', 'In the print window choose the label printer, margins “None”, and scale 100%.')}</p></div></Panel></div></Need>;
}
