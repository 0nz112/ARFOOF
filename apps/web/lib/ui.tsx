'use client';
import { formatMoney, type MoneyFormat, type PermissionKey } from '@rufuf/shared';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Toaster, toast } from 'sonner';
import { api, ApiError, OfflineError } from './api';

export type Lang = 'ar' | 'en';
interface Ui { lang: Lang; dark: boolean; t: (ar: string, en: string) => string; setLang: (l: Lang) => void; setDark: (d: boolean) => void }
const UiCtx = createContext<Ui>(null!);
const cookie = (k: string, v: string) => { document.cookie = `${k}=${v}; path=/; max-age=31536000; samesite=lax`; };

export function Providers({ lang, dark, children }: { lang: Lang; dark: boolean; children: ReactNode }) {
  const [l, setL] = useState(lang), [d, setD] = useState(dark);
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: (n, e) => !(e instanceof ApiError) && n < 2, staleTime: 5000, refetchOnWindowFocus: true, networkMode: 'always' }, mutations: { networkMode: 'always' } } }));
  const v = useMemo<Ui>(() => ({
    lang: l, dark: d, t: (ar, en) => (l === 'ar' ? ar : en),
    setLang: (x) => { cookie('lang', x); document.documentElement.lang = x; document.documentElement.dir = x === 'ar' ? 'rtl' : 'ltr'; setL(x); },
    setDark: (x) => { cookie('theme', x ? 'dark' : 'light'); document.documentElement.classList.toggle('dark', x); setD(x); },
  }), [l, d]);
  return <UiCtx.Provider value={v}><QueryClientProvider client={qc}>{children}<Toaster theme={d ? 'dark' : 'light'} dir={l === 'ar' ? 'rtl' : 'ltr'} position="top-center" richColors closeButton toastOptions={{ style: { fontFamily: 'inherit' } }} /></QueryClientProvider></UiCtx.Provider>;
}
export const useUi = () => useContext(UiCtx);

export function useError() {
  const { lang } = useUi();
  return useCallback((e: unknown) => {
    const m = e instanceof ApiError ? (lang === 'ar' ? e.ar : e.en) : e instanceof OfflineError ? (lang === 'ar' ? 'لا يوجد اتصال بالخادم' : 'No connection to the server') : String((e as any)?.message ?? e);
    toast.error(m, e instanceof ApiError && Array.isArray(e.details) ? { description: e.details.slice(0, 3).map((d: any) => d.path).filter(Boolean).join('، ') } : undefined);
  }, [lang]);
}

export interface Me { user: { id: string; name: string; role: string; isSuper: boolean; permissions: PermissionKey[]; branchId: string | null; orgId: string }; store: any; branches: any[] }
const MeCtx = createContext<{ me: Me; can: (p: PermissionKey) => boolean; money: (v: any) => string; settings: any }>(null!);
export function MeProvider({ me, children }: { me: Me; children: ReactNode }) {
  const { lang } = useUi();
  const v = useMemo(() => ({ me, can: (p: PermissionKey) => me.user.permissions.includes(p), settings: me.store?.settings, money: (x: any) => formatMoney(x, me.store?.settings, lang) }), [me, lang]);
  return <MeCtx.Provider value={v}>{children}</MeCtx.Provider>;
}
export const useMe = () => useContext(MeCtx);
export const useMeQuery = () => useQuery<Me>({ queryKey: ['me'], queryFn: () => api('/auth/me'), staleTime: 60000 });
export const useMoney = (f: MoneyFormat) => { const { lang } = useUi(); return (v: any) => formatMoney(v, f, lang); };

export function useDate() {
  const { lang } = useUi(); const tz = useContext(MeCtx)?.settings?.timezone ?? 'Asia/Baghdad';
  return (d: string | Date | null | undefined, style: 'full' | 'date' | 'time' = 'full') => (d ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-IQ-u-nu-latn' : 'en-GB', { timeZone: tz, ...(style !== 'time' ? { day: 'numeric', month: 'short', year: 'numeric' } : {}), ...(style !== 'date' ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(new Date(d)) : '');
}
export const qtyText = (n: number) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 });
