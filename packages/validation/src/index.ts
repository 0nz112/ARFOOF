import { TRADES } from '@platform/commerce'
import { GOVERNORATES, type Governorate } from '@platform/localization'
import { ALL_PERMISSIONS } from '@platform/permissions'
import { z } from 'zod'

export { z } from 'zod'
import { id, optional, phone, text } from './fields.ts'

export { id, optional, phone } from './fields.ts'
export const username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, 'invalid_username')
export const slug = z.string().trim().toLowerCase().regex(/^(?!pos-)[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'invalid_slug')
  .refine((s) => !['www', 'api', 'admin', 'app', 'dashboard', 'pos', 'mail', 'support', 'status', 'cdn', 'static'].includes(s), 'reserved_slug')
/** Length beats symbols: 10+ characters, not made of one repeated character or an obvious favourite. */
export const newPassword = z.string().min(10, 'password_too_short').max(200)
  .refine((p) => new Set(p).size >= 5 && !/^(password|12345|qwerty|admin|iraq)/i.test(p), 'password_too_common')
const currentPassword = z.string().min(1).max(200)

export const platformLogin = z.object({ email: z.string().trim().toLowerCase().max(200), password: currentPassword })
export const mfaCode = z.object({ code: z.string().trim().min(6).max(40) })
export const tenantLogin = z.object({ business: z.string().trim().toLowerCase().min(1).max(60), username: z.string().trim().toLowerCase().min(1).max(60), password: currentPassword })
export const changePassword = z.object({ currentPassword, newPassword }).refine((v) => v.currentPassword !== v.newPassword, { path: ['newPassword'], message: 'password_unchanged' })

export const TENANT_CATEGORIES = TRADES
export const BILLING_CYCLES = ['trial', 'monthly', 'annual'] as const
export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'mobile_wallet', 'other'] as const
export const createTenant = z.object({
  name: text(2, 120), slug, category: optional(z.enum(TENANT_CATEGORIES)),
  ownerName: text(2, 120), username, phone, email: optional(z.email().max(200)),
  planId: id, billingCycle: z.enum(BILLING_CYCLES), notes: z.string().trim().max(2000).default(''),
})
export const renewSubscription = z.object({
  billingCycle: z.enum(['monthly', 'annual']), planId: id, amount: z.coerce.number().int().min(0).max(1e12),
  method: z.enum(PAYMENT_METHODS), reference: z.string().trim().max(120).default(''), idempotencyKey: id,
})
export const extendSubscription = z.object({ days: z.coerce.number().int().min(1).max(365), reason: text(3, 500) })
export const withReason = z.object({ reason: text(3, 500) })
export const TENANT_FILTERS = ['all', 'trial', 'active', 'expiring', 'grace', 'expired', 'suspended', 'pending', 'archived'] as const
export const listTenants = z.object({
  search: z.string().trim().max(100).default(''), state: z.enum(TENANT_FILTERS).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20),
})
const limit = z.union([z.literal('').transform(() => null), z.null(), z.coerce.number().int().min(0).max(10_000_000)]).default(null)
export const savePlan = z.object({
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{2,40}$/, 'invalid_code'), nameAr: text(2, 80), nameEn: text(2, 80),
  monthlyPrice: z.coerce.number().int().min(0).max(1e12), annualPrice: z.coerce.number().int().min(0).max(1e12),
  trialDays: z.coerce.number().int().min(0).max(365), graceDays: z.coerce.number().int().min(0).max(90),
  maxProducts: limit, maxEmployees: limit, maxBranches: limit, maxStorageMb: limit, customDomain: z.boolean().default(false), isActive: z.boolean().default(true),
})

export const createEmployee = z.object({ fullName: text(2, 120), username, phone: optional(phone), roleIds: z.array(id).min(1, 'choose_role').max(10) })
export const updateEmployee = z.object({ fullName: text(2, 120), phone: optional(phone), roleIds: z.array(id).min(1, 'choose_role').max(10), status: z.enum(['active', 'disabled']) })
export const saveRole = z.object({ nameAr: text(2, 60), nameEn: text(2, 60), permissions: z.array(z.enum(ALL_PERMISSIONS)).max(100) })
export const saveSettings = z.object({
  nameAr: text(2, 120), nameEn: z.string().trim().max(120).default(''), description: z.string().trim().max(1000).default(''),
  phone: optional(phone), whatsapp: optional(phone), governorate: optional(z.enum(Object.keys(GOVERNORATES) as [Governorate, ...Governorate[]])),
  address: z.string().trim().max(300).default(''), version: z.coerce.number().int().min(1),
})
export const cursorPage = z.object({ before: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) })
export * from './contracts.ts'
export * from './trade.ts'
