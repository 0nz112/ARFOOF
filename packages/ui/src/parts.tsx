'use client'
import type { TenantState } from '@platform/validation'
import { Check, Copy, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { failureKey, useUi } from './context.tsx'

const KIND = {
  primary: 'cta', secondary: 'border border-line-strong bg-surface hover:bg-sunk',
  quiet: 'text-link hover:bg-brand-soft', danger: 'border border-bad text-bad hover:bg-bad-soft',
}
export function Button({ kind = 'secondary', busy = false, className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof KIND; busy?: boolean }) {
  return <button type="button" {...props} disabled={props.disabled || busy} aria-busy={busy || undefined} className={`inline-flex min-h-11 items-center justify-center gap-2 px-4 font-medium transition-colors active:translate-y-px disabled:opacity-60 ${kind === 'primary' ? '' : 'rounded-control'} ${KIND[kind]} ${className}`}>{busy && <LoaderCircle size={18} className="animate-spin" aria-hidden />}{children}</button>
}

const TONE: Record<TenantState, string> = { pending: 'bg-sunk text-muted', trial: 'bg-brand-soft text-link', active: 'bg-good-soft text-good', expiring: 'bg-warn-soft text-warn', grace: 'bg-warn-soft text-warn', expired: 'bg-bad-soft text-bad', suspended: 'bg-bad-soft text-bad', archived: 'bg-sunk text-muted' }
export function Tag({ tone, children }: { tone: string; children: ReactNode }) { return <span className={`inline-block whitespace-nowrap rounded-control px-2 py-0.5 text-[0.85rem] font-medium ${tone}`}>{children}</span> }
export function StateTag({ state }: { state: TenantState }) { const { t } = useUi(); return <Tag tone={TONE[state]}>{t(`state.${state}`)}</Tag> }

export function PageHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return <header className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3"><h1>{title}</h1>{children && <div className="flex flex-wrap items-center gap-2">{children}</div>}</header>
}
export function Empty({ title, help, children }: { title: string; help?: string; children?: ReactNode }) {
  return <div className="px-5 py-12 text-center"><h2>{title}</h2>{help && <p className="mx-auto mt-1 max-w-[46ch] text-muted">{help}</p>}{children && <div className="mt-5">{children}</div>}</div>
}
export function Notice({ tone, children }: { tone: 'warn' | 'bad' | 'good'; children: ReactNode }) {
  return <p role="status" className={`rounded-control px-4 py-3 font-medium ${{ warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad', good: 'bg-good-soft text-good' }[tone]}`}>{children}</p>
}
export function Skeleton({ rows = 5 }: { rows?: number }) {
  const { t } = useUi()
  return <div role="status" aria-label={t('common.loading')} className="space-y-3 p-5">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-6 rounded-control bg-sunk animate-[pulse-soft_1.4s_ease-in-out_infinite]" style={{ width: `${92 - (i % 3) * 14}%` }} />)}</div>
}
/** The three things a request can be: waiting, failed, or here. */
export function Loaded<T>({ query, rows, children }: { query: { data: T | undefined; error: unknown; refetch(): unknown; isFetching: boolean }; rows?: number; children: (data: T) => ReactNode }) {
  const { t } = useUi()
  if (query.data !== undefined) return <>{children(query.data)}</>
  if (query.error) return <Empty title={t(failureKey(query.error))}><Button onClick={() => void query.refetch()} busy={query.isFetching}>{t('common.retry')}</Button></Empty>
  return <Skeleton rows={rows} />
}
export function CopyLine({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const { t, toast } = useUi()
  const [copied, setCopied] = useState(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 2000) } catch { toast(value, 'bad') }
  }
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-2 last:border-0">
      <div className="min-w-0"><div className="text-[0.87rem] text-muted">{label}</div><bdi dir="ltr" className={`block break-all font-medium rtl:text-right ${secret ? 'text-lg tracking-wide' : ''}`}>{value}</bdi></div>
      <button type="button" onClick={() => void copy()} aria-label={`${t('common.copy')}: ${label}`} className="flex size-11 shrink-0 items-center justify-center rounded-control text-link hover:bg-brand-soft">{copied ? <Check size={19} aria-hidden /> : <Copy size={19} aria-hidden />}<span className="sr-only" aria-live="polite">{copied ? t('common.copied') : ''}</span></button>
    </div>
  )
}
