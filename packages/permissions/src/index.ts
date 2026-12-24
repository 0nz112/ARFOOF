/** The single list of what an employee can be allowed to do. Synced into the database on every migration. */
export const PERMISSIONS = {
  'products.view': false, 'products.create': false, 'products.edit': false, 'products.delete': true,
  'products.view_cost': true, 'products.edit_price': true,
  'inventory.view': false, 'inventory.manage': true,
  'sales.create': false, 'sales.discount': false, 'sales.return': true, 'sales.cancel': true,
  'receipts.print': false, 'receipts.reprint': true,
  'shifts.open': false, 'shifts.close': false, 'shifts.view_all': true,
  'cash.expense': true, 'cash.withdraw': true,
  'finance.view_reports': true, 'finance.manage': true,
  'kitchen.manage': false,
  'orders.view': false, 'orders.manage': false,
  'customers.view': false, 'customers.manage': false,
  'employees.view': false, 'employees.manage': true,
  'store.design': false, 'settings.manage': true,
  'data.export': true, 'audit.view': true, 'approvals.decide': true,
} as const satisfies Record<string, boolean>

export type Permission = keyof typeof PERMISSIONS
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[]
export const isPermission = (value: string): value is Permission => Object.hasOwn(PERMISSIONS, value)
export const isSensitive = (value: Permission): boolean => PERMISSIONS[value]

export interface RoleTemplate { key: string; nameAr: string; nameEn: string; permissions: Permission[] }

/** Starting roles for a new merchant. The owner is not a role: an owner always holds every permission. */
export const DEFAULT_ROLES: RoleTemplate[] = [
  { key: 'general_manager', nameAr: 'مدير عام', nameEn: 'General manager', permissions: ALL_PERMISSIONS.filter((p) => p !== 'finance.manage') },
  { key: 'cashier', nameAr: 'كاشير', nameEn: 'Cashier', permissions: ['products.view', 'sales.create', 'sales.discount', 'receipts.print', 'shifts.open', 'shifts.close', 'customers.view', 'customers.manage', 'kitchen.manage'] },
  { key: 'kitchen', nameAr: 'المطبخ', nameEn: 'Kitchen', permissions: ['kitchen.manage'] },
  { key: 'inventory_manager', nameAr: 'مسؤول مخزن', nameEn: 'Inventory manager', permissions: ['products.view', 'products.create', 'products.edit', 'products.view_cost', 'inventory.view', 'inventory.manage'] },
  { key: 'accountant', nameAr: 'محاسب', nameEn: 'Accountant', permissions: ['products.view', 'products.view_cost', 'inventory.view', 'orders.view', 'customers.view', 'shifts.view_all', 'cash.expense', 'finance.view_reports', 'finance.manage', 'data.export'] },
  { key: 'order_manager', nameAr: 'مسؤول الطلبات', nameEn: 'Online order manager', permissions: ['products.view', 'inventory.view', 'orders.view', 'orders.manage', 'customers.view', 'customers.manage', 'receipts.print'] },
  { key: 'content_manager', nameAr: 'مسؤول محتوى المتجر', nameEn: 'Store content manager', permissions: ['products.view', 'products.create', 'products.edit', 'store.design'] },
]

/** Platform staff. Kept apart from merchant permissions on purpose: the two never mix. */
export const PLATFORM_PERMISSIONS = {
  super_admin: ['tenants.view', 'tenants.create', 'tenants.manage', 'tenants.support', 'plans.manage', 'billing.record', 'audit.view'],
  billing: ['tenants.view', 'billing.record'],
  support: ['tenants.view', 'tenants.support'],
} as const
export type PlatformRole = keyof typeof PLATFORM_PERMISSIONS
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)['super_admin'][number]
export const platformCan = (role: PlatformRole, permission: PlatformPermission): boolean =>
  (PLATFORM_PERMISSIONS[role] as readonly string[]).includes(permission)
