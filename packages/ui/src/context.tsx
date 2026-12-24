'use client'
import type { Look } from '@platform/commerce'
import { formatDate, formatDateTime, formatMoney, formatNumber, translate, type Locale, type MessageKey } from '@platform/localization'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Direction } from 'radix-ui'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Failure } from './api.ts'
import type { Theme } from './server.ts'

interface Toast { id: number; text: string; tone: 'good' | 'bad' }
interface Ui {
  locale: Locale; theme: Theme; look: Look; setLook(l: Look): void; setLocale(l: Locale): void; setTheme(t: Theme): void
  t(key: MessageKey, values?: Record<string, string | number>): string
  money(minor: number, currency?: string): string; number(n: number): string; date(v: string): string; dateTime(v: string): string
  /** Picks the Arabic or English name of something stored in both. */
  name(item: { nameAr: string; nameEn: string }): string
  toast(text: string, tone?: Toast['tone']): void
  /** Shows a failed request in plain words. */
  fail(error: unknown): void
}
const Context = createContext<Ui | null>(null)
export const useUi = (): Ui => { const ui = useContext(Context); if (!ui) throw new Error('UiProvider is missing'); return ui }
const remember = (name: string, value: string) => { document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax` }
export const failureKey = (error: unknown): MessageKey => `error.${error instanceof Failure ? error.code : 'INTERNAL'}`

export function UiProvider({ locale: first, theme: firstTheme, look: firstLook = 'pulse', children }: { locale: Locale; theme: Theme; look?: Look; children: ReactNode }) {
  const [locale, setLocaleState] = useState(first), [theme, setThemeState] = useState(firstTheme), [look, setLookState] = useState(firstLook), [toasts, setToasts] = useState<Toast[]>([])
  const next = useRef(0)
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => n < 2 && e instanceof Failure && ['NETWORK', 'UNAVAILABLE'].includes(e.code) } } }))
  const toast = useCallback((text: string, tone: Toast['tone'] = 'good') => {
    const id = next.current++
    setToasts((all) => [...all.slice(-2), { id, text, tone }]); setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), tone === 'bad' ? 7000 : 3500)
  }, [])
  // Remembered, so the next visit opens in the shop's look before anyone has signed in.
  const setLook = useCallback((l: Look) => { remember('look', l); document.documentElement.dataset.look = l; setLookState(l) }, [])
  const value = useMemo<Ui>(() => {
    const t: Ui['t'] = (key, values) => translate(locale, key, values)
    return { locale, theme, look, t, toast, setLook, fail: (e) => toast(t(failureKey(e)), 'bad'),
      setLocale: (l) => { remember('locale', l); document.documentElement.lang = l; document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr'; setLocaleState(l) },
      setTheme: (v) => { remember('theme', v); document.documentElement.dataset.theme = v; setThemeState(v) },
      money: (n, currency = 'IQD') => formatMoney(n, currency, locale), number: (n) => formatNumber(n, locale), date: (v) => formatDate(v, locale), dateTime: (v) => formatDateTime(v, locale),
      name: (item) => (locale === 'ar' ? item.nameAr : item.nameEn || item.nameAr) }
  }, [locale, theme, look, setLook, toast])
  return (
    <Context value={value}><Direction.Provider dir={locale === 'ar' ? 'rtl' : 'ltr'}><QueryClientProvider client={client}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-center gap-2">
        {toasts.map((x) => <p key={x.id} className={`pointer-events-auto max-w-md rounded-control px-4 py-2.5 font-medium animate-[dialog-in_160ms_ease-out] ${x.tone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-ink text-solid'}`}>{x.text}</p>)}
      </div>
    </QueryClientProvider></Direction.Provider></Context>
  )
}
