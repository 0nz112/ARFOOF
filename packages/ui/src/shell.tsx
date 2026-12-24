'use client'
import type { MessageKey } from '@platform/localization'
import { Languages, LogOut, Menu, Moon, Sun, X, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Dialog } from 'radix-ui'
import { useState, type ReactNode } from 'react'
import { Logo } from './bricks.tsx'
import { useUi } from './context.tsx'

export interface NavItem { href: string; label: MessageKey; icon: LucideIcon }
const ROW = 'flex min-h-11 w-full items-center gap-3 rounded-control px-3 font-medium transition-colors'

export function Preferences() {
  const { t, locale, setLocale, theme, setTheme, look } = useUi()
  const other = locale === 'ar' ? 'en' : 'ar'
  return <>
    <button type="button" lang={other} onClick={() => setLocale(other)} className={`${ROW} text-muted hover:bg-sunk hover:text-ink`}><Languages size={19} aria-hidden />{t('common.language')}</button>
    {look === 'pulse' && <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className={`${ROW} text-muted hover:bg-sunk hover:text-ink`}>{theme === 'dark' ? <Sun size={19} aria-hidden /> : <Moon size={19} aria-hidden />}{t(theme === 'dark' ? 'common.theme_light' : 'common.theme_dark')}</button>}
  </>
}

export function Shell({ nav, title, subtitle, onSignOut, banner, children }: { nav: NavItem[]; title: string; subtitle: string; onSignOut(): void; banner?: ReactNode; children: ReactNode }) {
  const { t, locale } = useUi(), path = usePathname(), [open, setOpen] = useState(false)
  const side = (
    <div className="flex h-full flex-col p-3">
      <div className="px-3 pb-5 pt-3"><Logo className="mb-5 h-9" /><div className="text-lg font-bold leading-snug">{title}</div><div className="text-[0.87rem] text-muted">{subtitle}</div></div>
      <nav className="space-y-1">{nav.map(({ href, label, icon: Icon }) => {
        const here = href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`)
        return <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={here ? 'page' : undefined} className={`${ROW} ${here ? 'picked' : 'border border-transparent text-ink hover:bg-sunk'}`}><Icon size={19} aria-hidden />{t(label)}</Link>
      })}</nav>
      <div className="mt-auto space-y-1 border-t border-line pt-3"><Preferences /><button type="button" onClick={onSignOut} className={`${ROW} text-muted hover:bg-sunk hover:text-ink`}><LogOut size={19} aria-hidden className="rtl:-scale-x-100" />{t('common.sign_out')}</button></div>
    </div>
  )
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[250px_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:text-on-brand">{t('common.skip')}</a>
      <aside className="sticky top-0 hidden h-dvh overflow-y-auto border-e border-line bg-surface lg:block">{side}</aside>
      <div className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-solid px-2 lg:hidden">
        <Dialog.Root open={open} onOpenChange={setOpen}><Dialog.Trigger aria-label={t('common.menu')} className="flex size-11 items-center justify-center rounded-control hover:bg-sunk"><Menu size={22} aria-hidden /></Dialog.Trigger>
          <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-40 bg-(--shade) animate-[overlay-in_120ms_ease-out]" />
            <Dialog.Content aria-describedby={undefined} style={{ '--from': locale === 'ar' ? '100%' : '-100%' } as React.CSSProperties} className="fixed inset-y-0 start-0 z-40 w-72 max-w-[85vw] overflow-y-auto bg-solid animate-[drawer-in_200ms_ease-out]">
              <Dialog.Title className="sr-only">{t('common.menu')}</Dialog.Title><Dialog.Close aria-label={t('common.close')} className="absolute end-2 top-2 flex size-11 items-center justify-center rounded-control text-muted hover:bg-sunk"><X size={20} aria-hidden /></Dialog.Close>{side}
            </Dialog.Content></Dialog.Portal></Dialog.Root>
        <span className="truncate font-bold">{title}</span>
      </div>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl px-4 py-6 outline-none sm:px-8 sm:py-9">{banner && <div className="mb-6">{banner}</div>}{children}</main>
    </div>
  )
}

/** Sign-in pages: the form on one side, the mark on the other. On a phone it becomes a band along the top. */
export function Entrance({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh grid-rows-[120px_1fr] lg:grid-cols-[minmax(0,1fr)_44%] lg:grid-rows-1">
      <div className="flex items-center justify-center bg-[#101010] text-white lg:order-2"><Logo className="h-14 lg:h-auto lg:w-[58%] [&>path:last-child]:animate-[logo-drop_520ms_cubic-bezier(.2,.9,.3,1)]" /></div>
      <div className="flex flex-col px-5 py-8 sm:px-10"><div className="m-auto w-full max-w-sm"><h1>{title}</h1>{help && <p className="mt-2 text-muted">{help}</p>}<div className="mt-7">{children}</div></div><div className="mx-auto flex w-full max-w-sm pt-6 [&>button]:justify-center [&>button]:text-[0.9rem]"><Preferences /></div></div>
    </main>
  )
}
