import { cleanSerial, LOOKS, TOOLS, TRADES } from '@platform/commerce'
import { GOVERNORATES, type Governorate } from '@platform/localization'
import { z } from 'zod'
import { id, optional, phone, text } from './fields.ts'

const money = z.coerce.number().int().min(0).max(1e12)
const quantity = z.coerce.number().positive().max(1e7).refine((q) => Math.abs(Math.round(q * 1000) / 1000 - q) < 1e-9, 'too_many_decimals')
const long = (max: number) => z.string().trim().max(max).default('')
const governorate = z.enum(Object.keys(GOVERNORATES) as [Governorate, ...Governorate[]])
export const UNITS = ['piece', 'kg', 'g', 'l', 'ml', 'm', 'box', 'pack'] as const
export const pageQuery = z.object({ search: z.string().trim().max(100).default(''), page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(30) })

export const saveCategory = z.object({ nameAr: text(1, 80), nameEn: long(80), sort: z.coerce.number().int().min(0).max(9999).default(0), isVisible: z.boolean().default(true) })
const names = z.string().trim().min(1).max(40)
export const serial = z.string().max(80).transform(cleanSerial).pipe(z.string().regex(/^[A-Z0-9][A-Z0-9\-/.]{3,39}$/, 'invalid_serial'))
export const saveVariant = z.object({
  id: id.optional(), title: long(80), options: z.record(names, names).default({}), sku: long(60), barcode: long(48), sellingPrice: money, discountPrice: optional(money), reorderLevel: z.coerce.number().min(0).max(1e7).default(0), isActive: z.boolean().default(true),
}).refine((v) => v.discountPrice === null || v.discountPrice < v.sellingPrice, { path: ['discountPrice'], message: 'discount_too_high' })
export const saveProduct = z.object({
  nameAr: text(1, 160), nameEn: long(160), descriptionAr: long(4000), descriptionEn: long(4000), categoryId: optional(id), unit: z.enum(UNITS).default('piece'), status: z.enum(['draft', 'active']).default('active'),
  visibleInPos: z.boolean().default(true), visibleInStore: z.boolean().default(true), isFeatured: z.boolean().default(false), tracksStock: z.boolean().default(true), warrantyMonths: optional(z.coerce.number().int().min(0).max(240)),
  attributes: z.record(z.string().trim().min(1).max(40), z.string().trim().max(200)).default({}), variants: z.array(saveVariant).min(1).max(100),
  tracksSerials: z.boolean().default(false), tracksBatches: z.boolean().default(false), addonGroupIds: z.array(id).max(20).default([]),
})
export const PRODUCT_FILTERS = ['all', 'active', 'draft', 'archived', 'low', 'out'] as const
export const listProducts = pageQuery.extend({ filter: z.enum(PRODUCT_FILTERS).default('all'), categoryId: optional(id) })
export const importProducts = z.object({ rows: z.array(z.object({ name: text(1, 160), category: long(80), barcode: long(48), sku: long(60), price: money, cost: money.default(0), quantity: z.coerce.number().min(0).max(1e7).default(0) })).min(1).max(2000) })
export const bulkProducts = z.object({ ids: z.array(id).min(1).max(500), action: z.enum(['activate', 'draft', 'archive', 'restore', 'category', 'price']), categoryId: optional(id), percent: z.coerce.number().min(-90).max(500).default(0) })

export const saveSupplier = z.object({ name: text(2, 120), phone: optional(phone), address: long(300), notes: long(1000) })
export const receiveStock = z.object({ supplierId: optional(id), reference: long(80), paid: money.default(0), idempotencyKey: id, items: z.array(z.object({ variantId: id, quantity, lineCost: money, serials: z.array(serial).max(500).default([]), batchNumber: long(40), expiresOn: optional(z.iso.date()) })).min(1).max(500) })
export const adjustStock = z.object({ variantId: id, quantity: z.coerce.number().min(-1e7).max(1e7).refine((q) => q !== 0, 'required'), kind: z.enum(['damage', 'expiry', 'adjustment', 'count']), reason: text(3, 300), serial: optional(serial), batchId: optional(id) })
export const paySupplier = z.object({ amount: money.refine((n) => n > 0, 'required') })

const approval = z.object({ username: z.string().trim().toLowerCase().min(1).max(60), pin: z.string().regex(/^\d{4,8}$/, 'invalid_pin') })
export const setPin = z.object({ currentPassword: z.string().min(1).max(200), pin: z.string().regex(/^\d{4,8}$/, 'invalid_pin') })
export const openShift = z.object({ registerId: id, openingCash: money, notes: long(300) })
export const closeShift = z.object({ countedCash: money, notes: long(500) })
export const cashMovement = z.object({ kind: z.enum(['deposit', 'withdrawal']), amount: money.refine((n) => n > 0, 'required'), note: text(2, 300), approval: approval.optional() })
/** Prices are never sent: only what was chosen. The server prices add-ons itself. */
const saleLine = z.object({ variantId: id, quantity, discount: money.default(0), addons: z.array(id).max(30).default([]), note: long(120), serial: optional(serial) })
const cart = z.object({ lines: z.array(saleLine).min(1).max(200), invoiceDiscount: money.default(0) })
export const SERVICES = ['retail', 'dine_in', 'takeaway'] as const
export const createSale = z.object({
  registerId: id, idempotencyKey: id, customerPhone: optional(phone), customerName: long(120), invoiceDiscount: money.default(0), cashReceived: money, expectedTotal: money, approval: approval.optional(), heldId: id.optional(),
  service: z.enum(SERVICES).default('retail'), tableId: optional(id), billVersion: z.coerce.number().int().min(1).optional(), lines: z.array(saleLine).min(1).max(200),
})
export const createReturn = z.object({ saleId: id, registerId: id, idempotencyKey: id, reason: text(2, 300), approval: approval.optional(), items: z.array(z.object({ saleItemId: id, quantity, restock: z.boolean().default(true) })).min(1).max(200) })
export const holdSale = z.object({ registerId: id, label: long(80), cart })
/** Saves what a table has ordered. `version` is the bill this till last saw, so two tills cannot overwrite each other. */
export const saveBill = z.object({ tableId: id, registerId: id, version: optional(z.coerce.number().int().min(1)), send: z.boolean().default(false), cart: cart.extend({ lines: z.array(saleLine).max(200) }) })
export const moveBill = z.object({ tableId: id })
export const saveTable = z.object({ name: text(1, 40), seats: optional(z.coerce.number().int().min(1).max(100)), isActive: z.boolean().default(true) })
export const kitchenStep = z.object({ status: z.enum(['queued', 'preparing', 'ready', 'served']) })
export const saveAddonGroup = z.object({ nameAr: text(1, 80), nameEn: long(80), min: z.coerce.number().int().min(0).max(30).default(0), max: z.coerce.number().int().min(1).max(30).default(1),
  choices: z.array(z.object({ id: id.optional(), nameAr: text(1, 80), nameEn: long(80), price: money.default(0), isActive: z.boolean().default(true) })).min(1).max(40) })
  .refine((g) => g.min <= g.max && g.min <= g.choices.length, { path: ['min'], message: 'too_many_required' })
export const listSerials = pageQuery.extend({ variantId: optional(id), status: z.enum(['all', 'in_stock', 'sold', 'damaged']).default('all') })
export const saveWorkspace = z.object({ category: z.enum(TRADES), look: z.enum(LOOKS), tools: z.array(z.enum(TOOLS)).max(TOOLS.length) })

export const saveZone = z.object({ governorate, city: long(80), district: long(80), estimatedDays: long(60), fee: money, minOrder: money.default(0), freeFrom: optional(money), isActive: z.boolean().default(true) })
export const saveStore = z.object({ themeKey: z.string().max(40), isPublished: z.boolean(), heroTitle: long(120), heroText: long(300), storeMessage: long(160), returnPolicy: long(4000) })
export const onboarding = z.object({ nameAr: text(2, 120), category: z.enum(TRADES), themeKey: z.string().max(40), whatsapp: optional(phone), governorate, address: long(300), deliveryFee: money, otherFee: money, look: z.enum(LOOKS).default('pulse'), tables: z.coerce.number().int().min(0).max(100).default(0), shelves: z.boolean().default(true) })
export const cartLines = z.array(z.object({ variantId: id, quantity: z.coerce.number().int().min(1).max(999), addons: z.array(id).max(30).default([]) })).max(100)
export const quote = z.object({ lines: cartLines, governorate: governorate.optional(), city: long(80), district: long(80) })
export const checkout = z.object({
  lines: cartLines.min(1), idempotencyKey: id, expectedTotal: money, fullName: text(3, 120), phone, phoneAlt: optional(phone), governorate, city: text(2, 80), district: long(80), street: long(160), landmark: long(160), notes: long(500),
  website: z.string().max(0).default(''), // people never see this field; form-filling robots do
})
export const orderStep = z.object({ to: z.enum(['pending_confirmation', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled', 'failed_delivery', 'returned']), note: long(300), serials: z.array(serial).max(500).default([]) })
export const listOrders = pageQuery.extend({ status: z.enum(['all', 'open', 'new', 'pending_confirmation', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled', 'failed_delivery', 'returned']).default('open') })
export const createExpense = z.object({ categoryId: id, amount: money.refine((n) => n > 0, 'required'), spentOn: z.iso.date(), description: long(300), fromRegister: z.boolean().default(false) })
export const reportRange = z.object({ from: z.iso.date(), to: z.iso.date() }).refine((r) => r.from <= r.to && Date.parse(r.to) - Date.parse(r.from) <= 400 * 86_400_000, { path: ['to'], message: 'invalid_range' })
export const storeEvent = z.object({ kind: z.enum(['page_view', 'product_view', 'add_to_cart', 'checkout_start']), session: z.string().min(16).max(64), subjectId: id.optional(), source: long(60) })
