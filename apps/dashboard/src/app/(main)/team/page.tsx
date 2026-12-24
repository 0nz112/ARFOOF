'use client'
import { api, Button, CredentialsDialog, Loaded, PageHead, Tag, useUi } from '@platform/ui'
import { formatPhone } from '@platform/localization'
import type { Employee, NewCredentials, Role } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Tabs } from 'radix-ui'
import { useState } from 'react'
import { useMayChange, useMe } from '../../../me.tsx'
import { EmployeeEditor, PinEditor, RoleEditor } from './editors.tsx'

export default function Page() {
  const { t, name, dateTime, number, locale } = useUi(), comma = locale === 'ar' ? '، ' : ', ', me = useMe(), client = useQueryClient(), can = useMayChange('employees.manage')
  const [person, setPerson] = useState<Employee | 'new' | null>(null), [role, setRole] = useState<Role | 'new' | null>(null), [made, setMade] = useState<NewCredentials | null>(null), [tab, setTab] = useState('people'), [pin, setPin] = useState(false), approves = useMayChange('approvals.decide')
  const people = useQuery({ queryKey: ['employees'], queryFn: () => api<Employee[]>('GET', '/employees') }), roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('GET', '/roles') })
  const saved = (c?: NewCredentials) => { setPerson(null); setRole(null); if (c) setMade(c); void client.invalidateQueries() }
  const tabStyle = 'min-h-11 border-b-2 border-transparent px-1 font-medium text-muted hover:text-ink data-[state=active]:border-brand data-[state=active]:text-ink'
  return <Tabs.Root value={tab} onValueChange={setTab}>
    <PageHead title={t('nav.team')}>{approves && <Button onClick={() => setPin(true)}>{t('pin.set')}</Button>}{can && (tab === 'people' ? <Button kind="primary" onClick={() => setPerson('new')} disabled={!roles.data}>{t('team.add')}</Button> : <Button kind="primary" onClick={() => setRole('new')}>{t('roles.add')}</Button>)}</PageHead>
    <Tabs.List className="mb-5 flex gap-6 border-b border-line"><Tabs.Trigger value="people" className={tabStyle}>{t('team.people')}</Tabs.Trigger><Tabs.Trigger value="roles" className={tabStyle}>{t('team.roles')}</Tabs.Trigger></Tabs.List>
    <Tabs.Content value="people"><div className="panel"><Loaded query={people}>{(all) => <><div className="relative overflow-x-auto"><table className="data"><thead><tr><th>{t('team.person')}</th><th>{t('team.role')}</th><th className="max-sm:hidden">{t('create.phone')}</th><th className="max-sm:hidden">{t('merchants.last_seen')}</th><th><span className="sr-only">{t('common.edit')}</span></th></tr></thead>
      <tbody>{all.map((e) => <tr key={e.id}><td className="min-w-40"><span className="font-semibold">{e.fullName}</span> {e.status === 'disabled' && <Tag tone="bg-bad-soft text-bad">{t('team.disabled')}</Tag>}<bdi dir="ltr" className="block text-[0.87rem] text-muted rtl:text-right">{e.username}</bdi></td><td>{e.isOwner ? t('team.owner') : e.roles.map(name).join(comma)}</td><td className="whitespace-nowrap max-sm:hidden">{e.phone && formatPhone(e.phone)}</td><td className="whitespace-nowrap text-muted max-sm:hidden">{e.lastActivityAt ? dateTime(e.lastActivityAt) : t('merchants.never')}</td><td className="text-end">{can && !e.isOwner && e.id !== me.user.id && <Button kind="quiet" onClick={() => setPerson(e)} aria-label={`${t('common.edit')}: ${e.fullName}`}>{t('common.edit')}</Button>}</td></tr>)}</tbody></table></div>
      {all.length === 1 && <div className="border-t border-line px-5 py-6"><h2>{t('team.only_owner')}</h2><p className="max-w-[60ch] text-muted">{t('team.only_owner_help')}</p></div>}</>}</Loaded></div></Tabs.Content>
    <Tabs.Content value="roles"><div className="panel"><Loaded query={roles}>{(all) => <ul className="divide-y divide-line">{all.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"><span><span className="font-semibold">{name(r)}</span><span className="block text-[0.87rem] text-muted">{t('roles.count', { n: number(r.permissions.length) })}{comma}{t('roles.members', { n: number(r.members) })}</span></span>{can && <Button kind="quiet" onClick={() => setRole(r)} aria-label={`${t('common.edit')}: ${name(r)}`}>{t('common.edit')}</Button>}</li>)}</ul>}</Loaded></div></Tabs.Content>
    {person && roles.data && <EmployeeEditor person={person === 'new' ? null : person} roles={roles.data} onClose={() => setPerson(null)} onSaved={saved} />}
    {role && <RoleEditor role={role === 'new' ? null : role} onClose={() => setRole(null)} onSaved={() => saved()} />}
    {pin && <PinEditor onClose={() => setPin(false)} />}
    {made && <CredentialsDialog value={made} onClose={() => setMade(null)} />}
  </Tabs.Root>
}
