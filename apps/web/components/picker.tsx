'use client';
import { useQuery } from '@tanstack/react-query';
import { Camera, ScanBarcode } from 'lucide-react';
import { useState } from 'react';
import { api, img, qs } from '@/lib/api';
import { qtyText, useError, useMe, useUi } from '@/lib/ui';
import { CameraScanner } from './scanner';
import { Button, ImageBox, Input } from './ui';

/** حقل واحد للبحث أو قراءة الباركود يعيد نسخة المنتج المختارة */
export function ProductPicker({ onPick, autoFocus }: { onPick: (v: any) => void; autoFocus?: boolean }) {
  const { t } = useUi(), { money } = useMe(), err = useError(); const [q, setQ] = useState(''), [cam, setCam] = useState(false); const r = useQuery({ queryKey: ['products', 'pick', q], queryFn: () => api('/products' + qs({ q, size: 12 })), enabled: q.trim().length >= 2 });
  const rows = (r.data?.items ?? []).flatMap((p: any) => p.variants.filter((v: any) => v.isActive).map((v: any) => ({ ...v, product: p, fullName: p.nameAr + (v.label ? ` (${v.label})` : ''), image: p.images[0] })));
  const code = async (c: string) => { try { const x = await api('/products/lookup?code=' + encodeURIComponent(c)); const v = x.product.variants.find((y: any) => y.id === x.variantId); onPick({ ...v, product: x.product, fullName: x.product.nameAr + (v.label ? ` (${v.label})` : ''), image: x.product.images[0] }); setQ(''); } catch (e) { err(e); } };
  return <div className="relative"><div className="flex gap-2"><div className="relative flex-1"><ScanBarcode className="absolute inset-y-0 start-3 my-auto size-4.5 text-muted" /><Input autoFocus={autoFocus} data-testid="picker" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!q.trim()) return; const hit = rows.length === 1 && !/^\d{6,}$/.test(q.trim()); if (hit) { onPick(rows[0]); setQ(''); } else void code(q); } if (e.key === 'Escape') setQ(''); }} className="ps-10" aria-label={t('أضف منتجاً', 'Add product')} placeholder={t('أضف منتجاً: امسح الباركود أو اكتب الاسم', 'Add product: scan or type a name')} autoComplete="off" /></div><Button size="icon" onClick={() => setCam(true)} aria-label={t('مسح بالكاميرا', 'Scan with camera')}><Camera className="size-5" /></Button></div>
    {q.trim().length >= 2 && rows.length > 0 && <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-xl">{rows.map((v: any) => <li key={v.id}><button type="button" onClick={() => { onPick(v); setQ(''); }} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-start hover:bg-sunken"><ImageBox src={img(v.image, 160)} alt={v.fullName} className="size-10 rounded" /><span className="min-w-0 flex-1"><span className="block truncate">{v.fullName}</span><span className="num text-sm text-muted" dir="ltr">{v.sku}</span></span><span className="num text-sm">{money(v.effectivePrice)}<span className="block text-end text-muted">{qtyText(v.available)}</span></span></button></li>)}</ul>}<CameraScanner open={cam} onClose={() => setCam(false)} onCode={(c) => void code(c)} keepOpen /></div>;
}
