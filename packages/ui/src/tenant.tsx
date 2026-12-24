'use client'
import type { Tool } from '@platform/commerce'
import type { Permission } from '@platform/permissions'
import { changePassword, tenantLogin, type TenantMe } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, Failure, setCsrf } from './api.ts'
import { useUi } from './context.tsx'
import { Input, useSchemaForm } from './form.tsx'
import { Button, Loaded, Skeleton } from './parts.tsx'
import { Entrance } from './shell.tsx'

/** Everything the merchant dashboard and the POS share about being signed in. */
const Me = createContext<TenantMe | null>(null)
export const useMe = (): TenantMe => { const me = useContext(Me); if (!me) throw new Error('not signed in'); return me }
/** Decides what to show. The server checks every permission again. */
export const useCan = (permission: Permission): boolean => useMe().permissions.includes(permission)
export const useMayChange = (permission: Permission): boolean => { const me = useMe(); return me.permissions.includes(permission) && me.business.state !== 'expired' }
/** Whether this shop's trade uses a tool: tables, serial numbers, expiry dates. */
export const useTool = (tool: Tool): boolean => useMe().business.tools.includes(tool)
export const fetchMe = async (): Promise<TenantMe> => { const me = await api<TenantMe>('GET', '/auth/me'); setCsrf(me.csrf); return me }

/** `offline` supplies the last known person when there is no connection; only the POS uses it. */
export function TenantGate({ children, offline }: { children: (me: TenantMe, signOut: () => Promise<void>) => ReactNode; offline?: { save(me: TenantMe): Promise<void>; load(): Promise<TenantMe | undefined> } }) {
  const { fail } = useUi(), router = useRouter(), client = useQueryClient()
  const query = useQuery({ queryKey: ['me'], queryFn: async () => {
    try { const me = await fetchMe(); await offline?.save(me); return me } catch (e) { const last = e instanceof Failure && (e.code === 'NETWORK' || e.code === 'UNAVAILABLE') ? await offline?.load() : undefined; if (last) { setCsrf(last.csrf); return last } throw e }
  } })
  const away = query.data?.mustChangePassword ? '/password' : query.error instanceof Failure && ['SIGN_IN_REQUIRED', 'ACCOUNT_SUSPENDED'].includes(query.error.code) ? '/login' : null
  useEffect(() => { if (away) router.replace(away) }, [away, router])
  useEffect(() => client.getQueryCache().subscribe((e) => { if (e.type === 'updated' && e.query.state.error instanceof Failure && e.query.state.error.code === 'SIGN_IN_REQUIRED') router.replace('/login') }), [client, router])
  const { setLook } = useUi(), look = query.data?.business.look
  useEffect(() => { if (look) setLook(look) }, [look, setLook])
  if (away) return <Skeleton />
  const signOut = async () => { try { await api('POST', '/auth/logout'); client.clear(); router.replace('/login') } catch (e) { fail(e) } }
  return <Loaded query={query}>{(me) => <Me value={me}>{children(me, signOut)}</Me>}</Loaded>
}
export function LoginPage() {
  const { t } = useUi(), router = useRouter(), client = useQueryClient(), [business] = useState(() => { try { return localStorage.getItem('business') ?? '' } catch { return '' } })
  const { form, submit, busy } = useSchemaForm(tenantLogin, { business, username: '', password: '' }, async (v) => { await api('POST', '/auth/login', v); try { localStorage.setItem('business', v.business) } catch { /* private browsing */ } client.clear(); router.replace('/') })
  return <Entrance title={t('login.title')}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
    <Input form={form} name="business" label={t('login.business')} hint={t('login.business_hint')} autoComplete="organization" code autoFocus /><Input form={form} name="username" label={t('login.username')} autoComplete="username" code /><Input form={form} name="password" label={t('login.password')} type="password" autoComplete="current-password" code />
    <Button type="submit" kind="primary" busy={busy} className="w-full">{t('login.submit')}</Button><p className="text-[0.87rem] text-muted">{t('login.no_account')}</p></form></Entrance>
}
export function PasswordPage() {
  const { t, toast } = useUi(), router = useRouter(), client = useQueryClient(), me = useQuery({ queryKey: ['me'], queryFn: fetchMe })
  const signedOut = me.error instanceof Failure && me.error.code === 'SIGN_IN_REQUIRED'
  useEffect(() => { if (signedOut) router.replace('/login') }, [signedOut, router])
  const { form, submit, busy } = useSchemaForm(changePassword, { currentPassword: '', newPassword: '' }, async (v) => { await api('POST', '/auth/change-password', v); client.clear(); toast(t('password.changed')); router.replace('/') })
  if (!me.data) return <Skeleton />
  return <Entrance title={t('password.title')} help={me.data.mustChangePassword ? t('password.help') : undefined}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
    <Input form={form} name="currentPassword" label={t('password.current')} type="password" autoComplete="current-password" code autoFocus /><Input form={form} name="newPassword" label={t('password.new')} hint={t('password.new_hint')} type="password" autoComplete="new-password" code />
    <Button type="submit" kind="primary" busy={busy} className="w-full">{t('password.submit')}</Button></form></Entrance>
}
