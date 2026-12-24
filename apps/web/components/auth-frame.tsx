'use client';
import { Moon, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import { useUi } from '@/lib/ui';
import { Button } from './ui';
/** رف محل مرسوم: الهوية البصرية لصفحات الدخول */
function Shelves() {
  const rows = [[['#ffcf33', 58, 120], ['#fff', 74, 86], ['#e07a5f', 46, 140], ['#7fb8b6', 88, 70], ['#fff', 40, 112]], [['#7fb8b6', 50, 104], ['#fff', 50, 104], ['#ffcf33', 92, 62], ['#e07a5f', 60, 118]], [['#fff', 84, 78], ['#e07a5f', 52, 52], ['#ffcf33', 44, 132], ['#fff', 66, 96], ['#7fb8b6', 40, 74]]] as [string, number, number][][];
  return <svg viewBox="0 0 460 620" className="h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden>{rows.map((r, k) => { let x = 36; const y = 190 + k * 190; return <g key={k}>{r.map(([c, w, h], i) => { const e = <rect key={i} x={x} y={y - h} width={w} height={h} rx={i % 2 ? 10 : 3} fill={c} opacity={0.94} />; x += w + 18; return e; })}<rect x="0" y={y} width="460" height="14" fill="#06393e" />{[60, 190, 320].map((p, i) => <g key={p}><rect x={p + k * 14} y={y + 4} width="74" height="30" rx="2" fill={i === k ? '#ffcf33' : '#eef2f1'} />{[0, 5, 8, 14, 18, 24, 27, 33, 39, 43, 48].map((b, j) => <rect key={b} x={p + k * 14 + 11 + b} y={y + 10} width={j % 3 ? 2 : 3.4} height="17" fill="#10282b" />)}</g>)}</g>; })}</svg>;
}
export function AuthFrame({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const { t, lang, setLang, dark, setDark } = useUi();
  return <main className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,44%)]"><div className="flex flex-col px-5 py-6 sm:px-10"><header className="flex items-center justify-between"><span className="flex items-center gap-2.5 font-display text-xl font-semibold"><img src="/icons/icon.svg" alt="" className="size-9 rounded-lg" />{t('رفوف', 'Rufuf')}</span><span className="flex gap-1"><Button variant="ghost" size="sm" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</Button><Button variant="ghost" size="iconSm" aria-label={t('الوضع الداكن', 'Dark mode')} onClick={() => setDark(!dark)}>{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</Button></span></header>
    <div className="m-auto w-full max-w-md py-10"><h1 className="text-3xl font-semibold">{title}</h1>{hint && <p className="mt-2 text-muted">{hint}</p>}<div className="mt-7">{children}</div></div></div>
    <div className="hidden bg-[#0b5c63] lg:block"><div className="sticky top-0 h-dvh"><Shelves /></div></div></main>;
}
