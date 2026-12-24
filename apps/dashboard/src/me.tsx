'use client'
import type { Tool } from '@platform/commerce'
import type { Permission } from '@platform/permissions'
import { api, beep, Failure, Notice, Shell, TenantGate, useUi, type NavItem } from '@platform/ui'
import type { Notification, TenantMe } from '@platform/validation'
import { useQueryClient } from '@tanstack/react-query'
import { Armchair, Boxes, CalendarClock, ChartColumn, History, House, ListPlus, PackageOpen, Palette, Receipt, ScanBarcode, ShoppingBag, Store, Tag, Users } from 'lucide-react'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'

export { useCan, useMayChange, useMe } from '@platform/ui'
const NAV: (NavItem & { need?: Permission; tool?: Tool })[] = [
  { href: '/', label: 'nav.home', icon: House }, { href: '/orders', label: 'nav.orders', icon: ShoppingBag, need: 'orders.view' }, { href: '/products', label: 'nav.products', icon: Tag, need: 'products.view' }, { href: '/stock', label: 'nav.stock', icon: Boxes, need: 'inventory.view' },
  { href: '/tables', label: 'table.title', icon: Armchair, need: 'settings.manage', tool: 'tables' }, { href: '/addons', label: 'addon.title', icon: ListPlus, need: 'products.view', tool: 'addons' }, { href: '/serials', label: 'serial.title', icon: ScanBarcode, need: 'products.view', tool: 'serials' }, { href: '/expiry', label: 'expiry.title', icon: CalendarClock, need: 'inventory.view', tool: 'expiry' },
  { href: '/reports', label: 'nav.reports', icon: ChartColumn, need: 'finance.view_reports' }, { href: '/expenses', label: 'nav.expenses', icon: Receipt, need: 'finance.view_reports' }, { href: '/store', label: 'nav.store', icon: PackageOpen, need: 'store.design' },
  { href: '/team', label: 'nav.team', icon: Users, need: 'employees.view' }, { href: '/settings', label: 'nav.settings', icon: Store }, { href: '/workspace', label: 'nav.workspace', icon: Palette, need: 'settings.manage' }, { href: '/activity', label: 'nav.activity', icon: History, need: 'audit.view' }]

/** Listens for new orders on every page. After a lost connection it carries on from the last event it saw. */
function Live({ me }: { me: TenantMe }) {
  const { t, toast } = useUi(), client = useQueryClient(), watch = me.permissions.includes('orders.view')
  useEffect(() => {
    if (!watch) return
    let on = true, last = -1
    void (async () => {
      while (on) {
        try {
          const events = await api<Notification[]>('GET', last < 0 ? '/live' : `/live?after=${last}`), first = last === -1
          if (first) { last = events[0]?.seq ?? 0; continue } // what already happened is on the page, so start from now
          for (const e of events) { last = e.seq; if (e.kind === 'order.new') { beep('order'); toast(t('order.arrived', { name: String(e.payload.name) })) } }
          if (events.length && on) void client.invalidateQueries({ queryKey: ['orders'] })
        } catch (e) { if (e instanceof Failure && ['SIGN_IN_REQUIRED', 'FORBIDDEN'].includes(e.code)) return; await new Promise((r) => setTimeout(r, 4000)) }
      }
    })()
    return () => { on = false }
  }, [watch, client, t, toast])
  return null
}
/** A new owner lands in the setup wizard. Someone who leaves it finds the way back at the top of every page. */
function Welcome({ me }: { me: TenantMe }) {
  const path = usePathname(), router = useRouter(), start = path === '/' && !me.business.isSetUp && me.user.isOwner && me.business.state !== 'expired'
  useEffect(() => { if (!start) return; try { if (sessionStorage.getItem('welcomed')) return; sessionStorage.setItem('welcomed', '1') } catch { return } router.replace('/setup') }, [start, router])
  return null
}
export function SignedIn({ children }: { children: ReactNode }) {
  const { t, name } = useUi(), path = usePathname(), router = useRouter()
  return <TenantGate>{(me, signOut) => <><Welcome me={me} /><Live me={me} /><Shell nav={NAV.filter((n) => (!n.need || me.permissions.includes(n.need)) && (!n.tool || me.business.tools.includes(n.tool))).map((n) => (n.href === '/products' && me.business.tools.includes('kitchen') ? { ...n, label: 'nav.menu' as const } : n))} title={name(me.business)} subtitle={me.user.fullName} onSignOut={() => void signOut()}
    banner={me.business.state === 'expired' ? <Notice tone="bad">{t('home.expired')}</Notice> : me.business.state === 'grace' ? <Notice tone="warn">{t('home.grace')}</Notice> : !me.business.isSetUp && me.user.isOwner && path !== '/setup' ? <button type="button" onClick={() => router.push('/setup')} className="flex w-full flex-wrap items-center justify-between gap-3 cta px-5 py-4 text-start"><span><b className="block text-lg">{t('setup.needed')}</b>{t('setup.needed_help')}</span><b className="underline underline-offset-4">{t('setup.start')}</b></button> : undefined}>{children}</Shell></>}</TenantGate>
}
