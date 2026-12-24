'use client'
import { formatPhone, type MessageKey } from '@platform/localization'
import { ALL_PERMISSIONS, isSensitive } from '@platform/permissions'
import { api, Button, CheckList, Dialog, Input, useSchemaForm, useUi } from '@platform/ui'
import { createEmployee, saveRole, setPin, updateEmployee, type Employee, type NewCredentials, type Role } from '@platform/validation'
import { useState } from 'react'
import { useMe } from '../../../me.tsx'

export function EmployeeEditor(props: { person: Employee | null; roles: Role[]; onClose(): void; onSaved(c?: NewCredentials): void }) {
  return props.person ? <Edit {...props} person={props.person} /> : <Add {...props} />
}
function useRoleOptions(roles: Role[]) {
  const { t, name } = useUi(), me = useMe()
  return roles.map((r) => { const allowed = r.permissions.every((p) => me.permissions.includes(p)); return { value: r.id, label: name(r), disabled: !allowed, note: allowed ? undefined : t('roles.not_yours') } })
}
function Add({ roles, onClose, onSaved }: { roles: Role[]; onClose(): void; onSaved(c?: NewCredentials): void }) {
  const { t } = useUi(), options = useRoleOptions(roles)
  const { form, submit, busy } = useSchemaForm(createEmployee, { fullName: '', username: '', phone: '', roleIds: [] }, async (v) => onSaved(await api<NewCredentials>('POST', '/employees', v)))
  return <Dialog title={t('team.add')} onClose={onClose}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4"><Input form={form} name="fullName" label={t('create.owner_name')} autoFocus /><Input form={form} name="username" label={t('login.username')} hint={t('team.username_hint')} code /><Input form={form} name="phone" label={t('create.phone')} type="tel" optional code /><CheckList form={form} name="roleIds" label={t('team.role')} options={options} />
    <div className="flex justify-end gap-2"><Button onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" kind="primary" busy={busy}>{t('team.add')}</Button></div></form></Dialog>
}
function Edit({ person, roles, onClose, onSaved }: { person: Employee; roles: Role[]; onClose(): void; onSaved(c?: NewCredentials): void }) {
  const { t, toast, fail } = useUi(), options = useRoleOptions(roles), [busyWith, setBusyWith] = useState('')
  const base = { fullName: person.fullName, phone: person.phone ? formatPhone(person.phone) : '', roleIds: person.roles.map((r) => r.id), status: person.status }
  const { form, submit, busy } = useSchemaForm(updateEmployee, base, async (v) => { await api('PATCH', `/employees/${person.id}`, v); toast(t('common.saved')); onSaved() })
  const act = async (name: string, work: () => Promise<void>) => { setBusyWith(name); try { await work() } catch (e) { fail(e) } finally { setBusyWith('') } }
  const next = person.status === 'active' ? 'disabled' : 'active'
  return <Dialog title={t('team.edit')} help={person.username} onClose={onClose}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4"><Input form={form} name="fullName" label={t('create.owner_name')} /><Input form={form} name="phone" label={t('create.phone')} type="tel" optional code /><CheckList form={form} name="roleIds" label={t('team.role')} options={options} />
    <div className="flex justify-end gap-2"><Button onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" kind="primary" busy={busy}>{t('common.save')}</Button></div></form>
    <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-5"><Button busy={busyWith === 'reset'} onClick={() => void act('reset', async () => onSaved(await api<NewCredentials>('POST', `/employees/${person.id}/reset-password`)))}>{t('team.reset')}</Button>
      {person.activeSessions > 0 && <Button busy={busyWith === 'out'} onClick={() => void act('out', async () => { await api('POST', `/employees/${person.id}/sign-out`); toast(t('team.signed_out')); onSaved() })}>{t('team.sign_out')}</Button>}
      <Button kind={next === 'disabled' ? 'danger' : 'secondary'} busy={busyWith === 'status'} onClick={() => void act('status', async () => { await api('PATCH', `/employees/${person.id}`, { ...base, status: next }); toast(t('common.saved')); onSaved() })}>{t(next === 'disabled' ? 'team.disable' : 'team.enable')}</Button></div></Dialog>
}
const GROUPS = [...new Set(ALL_PERMISSIONS.map((p) => p.split('.')[0]!))]
export function RoleEditor({ role, onClose, onSaved }: { role: Role | null; onClose(): void; onSaved(): void }) {
  const { t, toast, fail } = useUi(), me = useMe(), [deleting, setDeleting] = useState(false)
  const { form, submit, busy } = useSchemaForm(saveRole, { nameAr: role?.nameAr ?? '', nameEn: role?.nameEn ?? '', permissions: role?.permissions ?? [] }, async (v) => { await api(role ? 'PATCH' : 'POST', role ? `/roles/${role.id}` : '/roles', v); toast(t('common.saved')); onSaved() })
  const remove = async () => { setDeleting(true); try { await api('DELETE', `/roles/${role!.id}`); toast(t('roles.deleted')); onSaved() } catch (e) { fail(e) } finally { setDeleting(false) } }
  return <Dialog title={t(role ? 'roles.edit' : 'roles.add')} onClose={onClose} wide><form onSubmit={(e) => void submit(e)} noValidate className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2"><Input form={form} name="nameAr" label={t('plans.name_ar')} dir="rtl" autoFocus={!role} /><Input form={form} name="nameEn" label={t('plans.name_en')} code /></div>
    <div className="divide-y divide-line border-y border-line">{GROUPS.map((g) => <div key={g} className="py-3"><CheckList form={form} name="permissions" label={t(`group.${g}` as MessageKey)} options={ALL_PERMISSIONS.filter((p) => p.startsWith(`${g}.`)).map((p) => ({ value: p, label: t(`permission.${p}`), disabled: !me.permissions.includes(p), note: isSensitive(p) ? t('roles.sensitive') : undefined }))} /></div>)}</div>
    <div className="flex flex-wrap justify-end gap-2">{role && role.members === 0 && <Button kind="danger" className="me-auto" busy={deleting} onClick={() => void remove()}>{t('roles.delete')}</Button>}<Button onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" kind="primary" busy={busy}>{t('common.save')}</Button></div></form></Dialog>
}
export function PinEditor({ onClose }: { onClose(): void }) {
  const { t, toast } = useUi(), { form, submit, busy } = useSchemaForm(setPin, { currentPassword: '', pin: '' }, async (v) => { await api('POST', '/pos/pin', v); toast(t('common.saved')); onClose() })
  return <Dialog title={t('pin.title')} help={t('pin.help')} onClose={onClose}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4"><Input form={form} name="currentPassword" label={t('password.current')} type="password" autoComplete="current-password" code autoFocus /><Input form={form} name="pin" label={t('pin.new')} hint={t('pin.hint')} type="password" inputMode="numeric" autoComplete="off" code /><Button type="submit" kind="primary" busy={busy} className="w-full">{t('pin.set')}</Button></form></Dialog>
}
