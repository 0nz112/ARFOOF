'use client';
import { clsx, type ClassValue } from 'clsx';
import { ChevronLeft, ChevronRight, Loader2, Search, X } from 'lucide-react';
import { AlertDialog, Dialog as RD, DropdownMenu as DM, Switch as RS } from 'radix-ui';
import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { createContext, useContext, useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { twMerge } from 'tailwind-merge';
import { useUi } from '@/lib/ui';

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

const VARIANT = {
  primary: 'bg-brand text-brand-ink hover:brightness-110', tag: 'bg-tag text-tag-ink hover:brightness-105', outline: 'border border-line bg-surface hover:bg-sunken',
  ghost: 'hover:bg-ink/6', danger: 'bg-danger text-white dark:text-[#2b0a12] hover:brightness-110', soft: 'bg-brand-soft text-brand hover:brightness-95',
};
const SIZE = { sm: 'h-9 px-3 text-sm gap-1.5', md: 'h-11 px-4 gap-2', lg: 'h-13 px-5 text-lg gap-2.5', icon: 'size-11 shrink-0', iconSm: 'size-9 shrink-0' };
export function Button({ variant = 'outline', size = 'md', busy, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANT; size?: keyof typeof SIZE; busy?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} className={cn('inline-flex items-center justify-center rounded-lg font-medium transition-[background,filter,transform] active:scale-[.985] disabled:opacity-45 disabled:active:scale-100 whitespace-nowrap select-none', VARIANT[variant], SIZE[size], className)}>{busy && <Loader2 className="size-4 animate-spin" />}{children}</button>;
}
const FieldId = createContext<string | undefined>(undefined);
export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return <div className={cn('grid gap-1.5 content-start', className)}><label htmlFor={id} className="text-sm font-medium">{label}</label><FieldId.Provider value={id}>{children}</FieldId.Provider>{hint && <p className="text-xs text-muted">{hint}</p>}</div>;
}
const box = 'w-full rounded-lg border border-line bg-surface px-3 text-ink placeholder:text-muted/70 focus:border-brand focus:outline-2 focus:outline-brand/25 disabled:opacity-60 disabled:bg-sunken';
export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) { const id = useContext(FieldId); return <input id={id} {...p} className={cn(box, 'h-11', p.type === 'number' && 'num', className)} />; }
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) { const id = useContext(FieldId); return <textarea id={id} rows={3} {...p} className={cn(box, 'py-2', className)} />; }
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) { const id = useContext(FieldId); return <select id={id} {...p} className={cn(box, 'h-11', className)}>{children}</select>; }
export function SearchBox({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  const [v, setV] = useState(value); useEffect(() => { const t = setTimeout(() => v !== value && onChange(v), 250); return () => clearTimeout(t); }, [v]); // eslint-disable-line
  return <div className={cn('relative min-w-0', className)}><Search className="absolute inset-y-0 start-3 my-auto size-4 text-muted" /><Input type="search" aria-label={placeholder} placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} className="ps-9" /></div>;
}
export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return <label className="flex items-start justify-between gap-4 py-2"><span><span className="font-medium">{label}</span>{hint && <span className="block text-sm text-muted">{hint}</span>}</span>
    <RS.Root dir="ltr" disabled={disabled} checked={checked} onCheckedChange={onChange} aria-label={label} className="mt-0.5 h-7 w-12 shrink-0 rounded-full border border-line bg-line p-0.5 transition-colors data-[state=checked]:border-brand data-[state=checked]:bg-brand disabled:opacity-50"><RS.Thumb className="block size-5.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-5" /></RS.Root></label>;
}
export function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children?: ReactNode; disabled?: boolean }) {
  return <label className="flex min-h-9 items-center gap-2.5"><input type="checkbox" disabled={disabled} checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-[var(--brand)]" />{children}</label>;
}
const TONE = { neutral: 'bg-ink/8 text-ink', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', danger: 'bg-danger-soft text-danger', brand: 'bg-brand-soft text-brand', tag: 'bg-tag text-tag-ink' };
export type Tone = keyof typeof TONE;
export const Badge = ({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) => <span className={cn('inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium whitespace-nowrap', TONE[tone], className)}>{children}</span>;
export const Panel = ({ title, action, children, className, pad = true }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) => <section className={cn('min-w-0 rounded-xl border border-line bg-surface', className)}>{(title || action) && <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2"><h2 className="font-semibold">{title}</h2>{action}</header>}<div className={pad ? 'p-4' : ''}>{children}</div></section>;
export const Skeleton = ({ className }: { className?: string }) => <div className={cn('skeleton', className)} aria-hidden />;
export const Empty = ({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) => <div className="grid place-items-center gap-2 px-6 py-14 text-center"><div className="text-muted [&_svg]:size-9">{icon}</div><p className="font-semibold">{title}</p>{hint && <p className="max-w-sm text-sm text-muted">{hint}</p>}{action && <div className="mt-2">{action}</div>}</div>;
export const PageHead = ({ title, children }: { title: string; children?: ReactNode }) => <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold">{title}</h1><div className="flex flex-wrap gap-2">{children}</div></div>;

/** نافذة وسطية على الشاشات الكبيرة، وصفحة سفلية على الهاتف */
export function Dialog({ open, onClose, title, children, footer, wide, side }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean; side?: boolean }) {
  const { t, lang } = useUi();
  return <RD.Root open={open} onOpenChange={(o) => !o && onClose()}><RD.Portal>
    <RD.Overlay className="fixed inset-0 z-50 bg-[#06191b]/55 animate-[fade_.15s]" />
    <RD.Content aria-describedby={undefined} dir={lang === 'ar' ? 'rtl' : 'ltr'} style={side ? ({ '--from': lang === 'ar' ? '-100%' : '100%' } as any) : undefined}
      className={cn('fixed z-50 flex flex-col bg-surface text-ink shadow-2xl', side ? 'inset-y-0 end-0 w-full max-w-xl animate-[slide-x_.2s_ease-out]' : cn('inset-x-0 bottom-0 max-h-[94dvh] rounded-t-2xl animate-[rise_.18s_ease-out] sm:inset-0 sm:m-auto sm:h-fit sm:rounded-2xl', wide ? 'sm:max-w-4xl' : 'sm:max-w-lg'))}>
      <header className="flex items-center justify-between gap-3 border-b border-line py-2.5 pe-2.5 ps-5"><RD.Title className="min-w-0 truncate text-lg font-semibold">{title}</RD.Title><RD.Close asChild><Button variant="ghost" size="icon" aria-label={t('إغلاق', 'Close')}><X className="size-5" /></Button></RD.Close></header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">{children}</div>
      {footer && <footer className="safe-b flex flex-wrap justify-end gap-2 border-t border-line px-5 pt-3">{footer}</footer>}
    </RD.Content></RD.Portal></RD.Root>;
}
export function Confirm({ open, title, body, action, danger = true, onClose, onYes }: { open: boolean; title: string; body?: ReactNode; action: string; danger?: boolean; onClose: () => void; onYes: () => unknown }) {
  const { t, lang } = useUi(); const [busy, setBusy] = useState(false);
  return <AlertDialog.Root open={open} onOpenChange={(o) => !o && onClose()}><AlertDialog.Portal><AlertDialog.Overlay className="fixed inset-0 z-[60] bg-[#06191b]/55" />
    <AlertDialog.Content dir={lang === 'ar' ? 'rtl' : 'ltr'} className="fixed inset-0 z-[60] m-auto h-fit w-[calc(100%-2rem)] max-w-md rounded-2xl bg-surface p-5 shadow-2xl"><AlertDialog.Title className="text-lg font-semibold">{title}</AlertDialog.Title><AlertDialog.Description asChild><div className="mt-2 text-muted">{body}</div></AlertDialog.Description>
      <div className="mt-5 flex justify-end gap-2"><AlertDialog.Cancel asChild><Button>{t('تراجع', 'Go back')}</Button></AlertDialog.Cancel><Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={async () => { setBusy(true); try { await onYes(); onClose(); } finally { setBusy(false); } }}>{action}</Button></div></AlertDialog.Content></AlertDialog.Portal></AlertDialog.Root>;
}
export function Menu({ trigger, items }: { trigger: ReactNode; items: ({ label: string; icon?: ReactNode; onClick: () => void; danger?: boolean } | null | false | undefined)[] }) {
  const { lang } = useUi();
  return <DM.Root dir={lang === 'ar' ? 'rtl' : 'ltr'}><DM.Trigger asChild>{trigger}</DM.Trigger><DM.Portal><DM.Content sideOffset={6} align="end" className="z-[70] min-w-48 rounded-xl border border-line bg-surface p-1.5 shadow-xl animate-[fade_.1s]">{items.map((i, k) => i && <DM.Item key={k} onSelect={i.onClick} className={cn('flex h-10 items-center gap-2.5 rounded-lg px-3 outline-none data-[highlighted]:bg-ink/6 [&_svg]:size-4', i.danger && 'text-danger')}>{i.icon}{i.label}</DM.Item>)}</DM.Content></DM.Portal></DM.Root>;
}
export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string }) {
  return <div role="tablist" className={cn('no-bar flex gap-1 overflow-x-auto rounded-xl bg-ink/6 p-1', className)}>{options.map((o) => <button key={o.value} role="tab" type="button" aria-selected={value === o.value} onClick={() => onChange(o.value)} className={cn('h-9 flex-1 rounded-lg px-3 text-sm font-medium whitespace-nowrap text-muted', value === o.value && 'bg-surface text-ink shadow-sm')}>{o.label}</button>)}</div>;
}
export function ImageBox({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [bad, setBad] = useState(false);
  return src && !bad ? <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setBad(true)} className={cn('object-contain', className)} /> : <div aria-hidden className={cn('grid place-items-center bg-ink/5 font-display font-semibold text-muted', className)}>{alt.trim().slice(0, 1)}</div>;
}
export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  const { t, lang } = useUi(); const pages = Math.max(1, Math.ceil(total / size)); const [P, N] = lang === 'ar' ? [ChevronRight, ChevronLeft] : [ChevronLeft, ChevronRight];
  if (pages <= 1) return null;
  return <nav className="flex items-center justify-between gap-3 border-t border-line px-3 py-2 text-sm text-muted"><span className="num">{t(`${total} نتيجة`, `${total} results`)}</span><span className="flex items-center gap-1"><Button variant="ghost" size="iconSm" aria-label={t('السابق', 'Previous')} disabled={page <= 1} onClick={() => onPage(page - 1)}><P className="size-4" /></Button><span className="num px-1">{page} / {pages}</span><Button variant="ghost" size="iconSm" aria-label={t('التالي', 'Next')} disabled={page >= pages} onClick={() => onPage(page + 1)}><N className="size-4" /></Button></span></nav>;
}
export type Col<T> = ColumnDef<T, any>;
/** جدول TanStack بفرز، ويتحول على الهاتف إلى بطاقات مقروءة */
export function DataTable<T extends { id?: string }>({ data, columns, loading, empty, onRow, page, size = 30, total, onPage, rowKey }: { data?: T[]; columns: Col<T>[]; loading?: boolean; empty: ReactNode; onRow?: (r: T) => void; page?: number; size?: number; total?: number; onPage?: (p: number) => void; rowKey?: (r: T) => string }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({ data: data ?? [], columns, state: { sorting }, onSortingChange: setSorting, getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getRowId: (r, i) => (rowKey ? rowKey(r) : r.id ?? String(i)) });
  if (loading && !data) return <div className="grid gap-3 p-4">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-11" />)}</div>;
  if (!data?.length) return <>{empty}</>;
  const rows = table.getRowModel().rows; const click = (r: T) => onRow ? { role: 'button', tabIndex: 0, onClick: () => onRow(r), onKeyDown: (e: any) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r); } } : {};
  return <div className={loading ? 'opacity-60' : ''}>
    <div className="hidden overflow-x-auto md:block"><table className="w-full text-start"><thead>{table.getHeaderGroups().map((g) => <tr key={g.id} className="border-b border-line bg-sunken">{g.headers.map((h) => <th key={h.id} scope="col" className="px-4 py-2.5 text-start text-sm font-medium whitespace-nowrap text-muted">{h.column.getCanSort() && h.column.columnDef.header ? <button type="button" onClick={h.column.getToggleSortingHandler()} className="inline-flex items-center gap-1 hover:text-ink">{flexRender(h.column.columnDef.header, h.getContext())}<span aria-hidden className="text-xs">{{ asc: '▲', desc: '▼' }[h.column.getIsSorted() as string] ?? ''}</span></button> : flexRender(h.column.columnDef.header, h.getContext())}</th>)}</tr>)}</thead>
      <tbody>{rows.map((r) => <tr key={r.id} {...click(r.original)} className={cn('border-b border-line last:border-0', onRow && 'cursor-pointer hover:bg-sunken focus-visible:bg-sunken')}>{r.getVisibleCells().map((c) => <td key={c.id} className="px-4 py-2.5 align-middle">{flexRender(c.column.columnDef.cell, c.getContext())}</td>)}</tr>)}</tbody></table></div>
    <ul className="divide-y divide-line md:hidden">{rows.map((r) => { const [first, ...rest] = r.getVisibleCells(); return <li key={r.id} {...click(r.original)} className="grid gap-2 px-4 py-3 active:bg-sunken"><div className="min-w-0 font-medium">{flexRender(first.column.columnDef.cell, first.getContext())}</div><dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">{rest.map((c) => { const h = c.column.columnDef.header; return <div key={c.id} className={cn('flex min-w-0 flex-wrap items-center gap-x-1.5', !h && 'col-span-2')}>{h && <dt className="text-muted">{flexRender(h, c.getContext() as any)}</dt>}<dd className="min-w-0 break-words">{flexRender(c.column.columnDef.cell, c.getContext())}</dd></div>; })}</dl></li>; })}</ul>
    {page && onPage && <Pager page={page} size={size} total={total ?? 0} onPage={onPage} />}
  </div>;
}
/** حالة نموذج بسيطة */
export function useForm<T extends object>(init: T) {
  const [v, setV] = useState<T>(init); const set = (p: Partial<T>) => setV((x) => ({ ...x, ...p }));
  return { v, set, setV, bind: (k: keyof T) => ({ value: (v[k] ?? '') as any, onChange: (e: { target: { value: string } }) => set({ [k]: e.target.value } as any) }) };
}
export const num = (s: any): number | null => { const x = String(s ?? '').replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[,٬\s]/g, ''); return x === '' || !Number.isFinite(Number(x)) ? null : Number(x); };
