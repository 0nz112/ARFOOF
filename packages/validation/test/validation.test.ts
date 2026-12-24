import { messages } from '@platform/localization'
import { ALL_PERMISSIONS, DEFAULT_ROLES } from '@platform/permissions'
import { describe, expect, it } from 'vitest'
import { ERROR_CODES, newPassword, saveSettings, slug } from '../src/index.ts'

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) => schema.safeParse(v).success
it('accepts sensible addresses only', () => {
  for (const s of ['noor', 'al-rasheed-2', 'NOOR']) expect(ok(slug, s), s).toBe(true)
  for (const s of ['a', '-noor', 'noor-', 'pos-noor', 'admin', 'نور', 'a_b', 'a.b']) expect(ok(slug, s), s).toBe(false)
})
it('asks for long passwords, not awkward ones', () => {
  expect(ok(newPassword, 'baghdad tea garden')).toBe(true)
  for (const p of ['short1!', 'aaaaaaaaaaaaaa', 'password2026', '1234567890']) expect(ok(newPassword, p), p).toBe(false)
})
describe('texts', () => {
  it('cover every error code and permission', () => {
    for (const c of ERROR_CODES) expect(messages.ar, c).toHaveProperty([`error.${c}`])
    for (const p of ALL_PERMISSIONS) expect(messages.ar, p).toHaveProperty([`permission.${p}`])
  })
})
it('never gives a cashier costs, refunds, cash withdrawals or reports by default', () => {
  const cashier = DEFAULT_ROLES.find((r) => r.key === 'cashier')!.permissions
  for (const p of ['products.view_cost', 'products.edit_price', 'sales.return', 'cash.withdraw', 'finance.view_reports', 'employees.manage'] as const) expect(cashier).not.toContain(p)
})
it('explains a bad optional value and accepts an empty one', () => {
  const base = { nameAr: 'متجر', version: 1 }
  expect(saveSettings.safeParse({ ...base, whatsapp: '123' }).error?.issues[0]).toMatchObject({ path: ['whatsapp'], message: 'invalid_phone' })
  expect(saveSettings.parse({ ...base, whatsapp: '' }).whatsapp).toBeNull(); expect(saveSettings.parse(base).whatsapp).toBeNull()
})
