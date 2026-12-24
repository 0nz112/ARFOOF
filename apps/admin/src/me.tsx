'use client'
import { platformCan, type PlatformPermission } from '@platform/permissions'
import { api, Failure, setCsrf, Shell, Skeleton, useUi, Loaded, type NavItem } from '@platform/ui'
import type { PlatformMe } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LayoutDashboard, Store, Tags } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { createContext, useContext, useEffect, type ReactNode } from 'react'

const NAV: NavItem[] = [{ href: '/', label: 'nav.overview', icon: LayoutDashboard }, { href: '/merchants', label: 'nav.merchants', icon: Store }, { href: '/plans', label: 'nav.plans', icon: Tags }]
const Me = createContext<PlatformMe | null>(null)
export const useMe = (): PlatformMe => { const me = useContext(Me); if (!me) throw new Error('not signed in'); return me }
export const useCan = (permission: PlatformPermission): boolean => platformCan(useMe().admin.role, permission)
export const fetchMe = async (): Promise<PlatformMe> => { const me = await api<PlatformMe>('GET', '/platform/auth/me'); setCsrf(me.csrf); return me }

export function SignedIn({ children }: { children: ReactNode }) {
  const { t, fail } = useUi(), router = useRouter(), client = useQueryClient()
  const query = useQuery({ queryKey: ['me'], queryFn: fetchMe })
  const away = query.data ? query.data.mfa !== 'done' : query.error instanceof Failure && query.error.code === 'SIGN_IN_REQUIRED'
  useEffect(() => { if (away) router.replace('/login') }, [away, router])
  // Any later request that finds the session gone sends the person back to sign in.
  useEffect(() => client.getQueryCache().subscribe((e) => { if (e.type === 'updated' && e.query.state.error instanceof Failure && e.query.state.error.code === 'SIGN_IN_REQUIRED') router.replace('/login') }), [client, router])
  if (away) return <Skeleton />
  const signOut = async () => { try { await api('POST', '/platform/auth/logout'); client.clear(); router.replace('/login') } catch (e) { fail(e) } }
  return <Loaded query={query}>{(me) => <Me value={me}><Shell nav={NAV} title={t('app.admin')} subtitle={me.admin.fullName} onSignOut={() => void signOut()}>{children}</Shell></Me>}</Loaded>
}
