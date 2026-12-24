/** Shapes the API returns. Both web apps compile against these. */
import type { AddonGroup, Look, Tool, Trade } from '@platform/commerce'
import type { Permission, PlatformPermission, PlatformRole } from '@platform/permissions'

export const ERROR_CODES = ['INVALID_INPUT', 'SIGN_IN_REQUIRED', 'WRONG_CREDENTIALS', 'WRONG_CODE', 'MFA_REQUIRED', 'BAD_ORIGIN', 'BAD_CSRF', 'PASSWORD_CHANGE_REQUIRED', 'FORBIDDEN',
  'ACCOUNT_SUSPENDED', 'ACCOUNT_DISABLED', 'READ_ONLY', 'NOT_FOUND', 'SLUG_TAKEN', 'USERNAME_TAKEN', 'CODE_TAKEN', 'NAME_TAKEN', 'CONFLICT', 'STALE', 'EMPLOYEE_LIMIT', 'ROLE_IN_USE', 'INSUFFICIENT_STOCK', 'PRICE_CHANGED', 'APPROVAL_NEEDED', 'APPROVAL_WRONG', 'SHIFT_CLOSED', 'SHIFT_OPEN', 'BARCODE_TAKEN', 'PRODUCT_LIMIT', 'NO_DELIVERY', 'BELOW_MINIMUM', 'STORE_CLOSED', 'WRONG_STEP', 'NOT_ENOUGH_CASH', 'SERIAL_UNAVAILABLE', 'SERIALS_NEEDED', 'EXPIRED_STOCK', 'TOOL_IN_USE', 'TOO_MANY_ATTEMPTS', 'UNAVAILABLE', 'INTERNAL'] as const
export type ErrorCode = (typeof ERROR_CODES)[number]
export interface ApiError { error: { code: ErrorCode; fields?: Record<string, string>; requestId: string } }

export type TenantState = 'pending' | 'trial' | 'active' | 'expiring' | 'grace' | 'expired' | 'suspended' | 'archived'
export interface SubscriptionInfo { planId: string; planNameAr: string; planNameEn: string; billingCycle: 'trial' | 'monthly' | 'annual'; startsAt: string; endsAt: string; graceDays: number }

export interface PlatformMe { csrf: string; admin: { id: string; fullName: string; email: string; role: PlatformRole }; permissions: PlatformPermission[]; mfa: 'done' | 'enter_code' | 'set_up' }
export interface MfaSetup { secret: string; uri: string }
export interface Plan { id: string; code: string; nameAr: string; nameEn: string; currency: string; monthlyPrice: number; annualPrice: number; trialDays: number; graceDays: number; maxProducts: number | null; maxEmployees: number | null; maxBranches: number | null; maxStorageMb: number | null; customDomain: boolean; isActive: boolean }
export interface TenantRow { id: string; name: string; slug: string; category: string | null; state: TenantState; createdAt: string; subscription: SubscriptionInfo | null; ownerName: string | null; ownerPhone: string | null; employees: number; products: number; lastActivityAt: string | null }
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export interface TenantDetail extends TenantRow {
  notes: string | null; suspendedReason: string | null; storeUrl: string; posUrl: string; ownerUsername: string | null; activeSessions: number; storageBytes: number
  payments: { id: string; amount: number; currency: string; method: string; reference: string | null; periodStart: string; periodEnd: string; paidAt: string }[]
  history: { id: number; action: string; adminName: string | null; reason: string | null; at: string }[]
}
export interface NewCredentials { username: string; temporaryPassword: string; business: string }
export interface PlatformOverview {
  total: number; byState: Record<TenantState, number>; newThisMonth: number; expiringToday: number; expiring3Days: number; expiring7Days: number
  monthlyRecurring: number; collectedThisMonth: number; currency: string; attention: TenantRow[]
}

export interface TenantMe {
  csrf: string; user: { id: string; fullName: string; username: string; isOwner: boolean }; permissions: Permission[]; mustChangePassword: boolean
  business: { id: string; slug: string; nameAr: string; nameEn: string; state: TenantState; isSetUp: boolean; trade: Trade; tools: Tool[]; look: Look }; subscription: SubscriptionInfo | null
}
export interface Employee { id: string; fullName: string; username: string; phone: string | null; isOwner: boolean; status: 'active' | 'disabled'; roles: { id: string; nameAr: string; nameEn: string }[]; lastActivityAt: string | null; activeSessions: number }
export interface Role { id: string; nameAr: string; nameEn: string; isDefault: boolean; permissions: Permission[]; members: number }
export interface Settings { nameAr: string; nameEn: string; description: string; phone: string | null; whatsapp: string | null; governorate: string | null; address: string; currency: string; timezone: string; version: number }
export interface TenantOverview { employees: number; employeeLimit: number | null; products: number; productLimit: number | null; branches: number; branchLimit: number | null; storeUrl: string; posUrl: string; recent: AuditEntry[] }
export interface AuditEntry { seq: number; at: string; actorName: string | null; actorType: 'user' | 'platform_admin' | 'system'; action: string; entity: string; entityId: string | null; before: unknown; after: unknown; reason: string | null }
export interface AuditPage { items: AuditEntry[]; nextBefore: number | null; brokenAt: number | null }

export interface Category { id: string; nameAr: string; nameEn: string; sort: number; isVisible: boolean; products: number }
export interface Variant { id: string; title: string; options: Record<string, string>; sku: string; barcode: string | null; sellingPrice: number; discountPrice: number | null; reorderLevel: number; isActive: boolean; onHand: number; reserved: number; averageCost: number | null }
export interface Image { id: string; url: string; thumb: string }
export interface Product { id: string; nameAr: string; nameEn: string; descriptionAr: string; descriptionEn: string; categoryId: string | null; unit: string; status: 'draft' | 'active' | 'archived'; visibleInPos: boolean; visibleInStore: boolean; isFeatured: boolean; tracksStock: boolean; tracksSerials: boolean; tracksBatches: boolean; addonGroupIds: string[]; warrantyMonths: number | null; attributes: Record<string, string>; variants: Variant[]; images: Image[] }
export interface BarcodeResult { product: Product | null; suggestion: { name: string; brand: string; source: string } | null }
export interface Supplier { id: string; name: string; phone: string | null; address: string; notes: string; balance: number }
export interface Movement { id: string; at: string; product: string; variant: string; kind: string; quantity: number; onHandAfter: number; reason: string | null; by: string | null }

export interface Serial { serial: string; kind: string; status: string; variantId: string; name: string; receivedAt: string; soldAt: string | null; saleNumber: number | null; orderNumber: number | null; customer: string | null; phone: string | null; warrantyEndsOn: string | null }
export interface Expiring { batchId: string; variantId: string; name: string; batchNumber: string; expiresOn: string; days: number; quantity: number }

export interface CartLine { variantId: string; quantity: number; discount: number; addons?: string[]; note?: string; serial?: string | null }
export interface SavedCart { lines: CartLine[]; invoiceDiscount: number }
export interface Table { id: string; name: string; seats: number | null; isActive: boolean; bill: { id: string; version: number; cart: SavedCart; since: string; waiting: number; ready: boolean } | null }
export interface KitchenTicket { id: string; number: number; service: 'dine_in' | 'takeaway' | 'delivery'; table: string | null; orderNumber: number | null; status: 'queued' | 'preparing' | 'ready' | 'served' | 'cancelled'; at: string; readyAt: string | null; items: { name: string; quantity: number; addons: string[]; note: string; cancelled: boolean }[] }
export interface PosItem { variantId: string; productId: string; options: Record<string, string>; addonGroupIds: string[]; tracksSerials: boolean; name: string; nameEn: string; title: string; sku: string; barcode: string | null; categoryId: string | null; unit: string; price: number; fullPrice: number; available: number | null; image: string | null }
export interface Shift { id: string; registerId: string; userName: string; openedAt: string; openingCash: number; closedAt: string | null; countedCash: number | null; expectedCash: number | null; difference: number | null; sales: number; salesTotal: number; refunds: number; deposits: number; withdrawals: number; expenses: number }
export interface PosStart { items: PosItem[]; categories: Category[]; registers: { id: string; name: string; branch: string }[]; shift: Shift | null; held: { id: string; label: string; at: string; cart: SavedCart }[]; tables: Table[]; addonGroups: AddonGroup[]; popular: string[]; rounding: number; blindCount: boolean; maxDiscountBp: number; receipt: Receipt; lastNotification: number }
export interface Receipt { name: string; phone: string | null; address: string; footer: string }
export interface Sale { id: string; number: number; at: string; cashier: string; customer: string | null; subtotal: number; discount: number; rounding: number; total: number; cashReceived: number; change: number; refunded: number; service: 'retail' | 'dine_in' | 'takeaway'; table: string | null; items: { id: string; name: string; title: string; note: string; serial: string | null; warrantyEndsOn: string | null; quantity: number; returned: number; unitPrice: number; discount: number; total: number; refundable: number }[] }
export interface SaleRow { id: string; number: number; at: string; cashier: string; total: number; refunded: number }

export interface OrderRow { id: string; number: number; status: string; paymentStatus: string; customerName: string; phone: string; governorate: string; city: string; total: number; at: string }
export interface OrderDetail extends OrderRow { phoneAlt: string | null; district: string; street: string; landmark: string; customerNotes: string; subtotal: number; discount: number; deliveryFee: number; cancellationReason: string | null; items: { name: string; title: string; quantity: number; unitPrice: number; total: number; tracksSerials: boolean; serials: string[] }[]; history: { to: string; note: string | null; by: string | null; at: string }[]; next: string[] }
export interface Zone { id: string; governorate: string; city: string; district: string; estimatedDays: string; fee: number; minOrder: number; freeFrom: number | null; isActive: boolean }
export interface StoreSettings { themeKey: string | null; isPublished: boolean; heroTitle: string; heroText: string; storeMessage: string; returnPolicy: string; url: string; posUrl: string; category: string | null }
export interface Notification { seq: number; kind: string; payload: Record<string, unknown>; at: string }
export interface Expense { id: string; number: number; category: string; amount: number; spentOn: string; description: string; by: string }
export interface Report {
  days: { day: string; pos: number; online: number }[]; grossSales: number; discounts: number; returns: number; netSales: number; deliveryIncome: number; cost: number; grossProfit: number; expenses: number; stockLoss: number; cashDifference: number; netProfit: number
  posCount: number; onlineCount: number; cashInDelivery: number; stockValue: number; payable: number; products: { name: string; quantity: number; total: number }[]; employees: { name: string; count: number; total: number }[]; expenseList: { name: string; total: number }[]
  visitors: { sessions: number; views: number; orders: number }; balanced: boolean
}

export interface StoreInfo { slug: string; name: string; nameEn: string; description: string; phone: string | null; whatsapp: string | null; address: string; governorate: string | null; themeKey: string | null; heroTitle: string; heroText: string; message: string; returnPolicy: string; currency: string; open: boolean; categories: { id: string; nameAr: string; nameEn: string }[]; delivers: string[] }
export interface StoreItem { id: string; nameAr: string; nameEn: string; categoryId: string | null; price: number; fullPrice: number; image: string | null; inStock: boolean; options: number; quick: string | null; attributes: Record<string, string> }
export interface StoreProduct extends StoreItem { descriptionAr: string; descriptionEn: string; images: string[]; variants: { id: string; title: string; options: Record<string, string>; price: number; fullPrice: number; available: boolean }[]; warrantyMonths: number | null; addonGroups: AddonGroup[] }
export interface Quote { lines: { key: string; variantId: string; productId: string; nameAr: string; nameEn: string; title: string; image: string | null; quantity: number; unitPrice: number; total: number; available: number | null }[]; subtotal: number; deliveryFee: number | null; estimatedDays: string; minOrder: number; total: number }
export interface Placed { number: number; token: string; total: number }
export interface Tracking { number: number; status: string; at: string; total: number; deliveryFee: number; items: { name: string; title: string; quantity: number; total: number }[]; history: { to: string; at: string }[] }
