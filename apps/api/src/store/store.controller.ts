import { randomUUID } from 'node:crypto'
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common'
import { hashToken, newToken } from '@platform/auth'
import { chooseAddons, deliveryFee, deliveryRule, lineGross, lineKey, type AddonChoice } from '@platform/commerce'
import { sql, type Database, type Tx } from '@platform/database'
import { checkout, id, optional, pageQuery, quote, storeEvent, z, type Page, type Placed, type Quote, type StoreInfo, type StoreItem, type StoreProduct, type TenantState, type Tracking } from '@platform/validation'
import type { FastifyRequest } from 'fastify'
import { Accepts, Public, TENANT_DB, valid } from '../common/access.ts'
import { AppError } from '../common/errors.ts'
import { RateLimiter } from '../common/rate-limit.ts'
import { imageUrl } from '../trade/catalog.controller.ts'
import { expiredUnits, fullTitle, groupsFor } from '../trade/choices.ts'
import { orderedIds } from '../trade/kitchen.ts'
import { announce, nextNumber } from '../trade/ledger.ts'
import { customer } from '../trade/pos.controller.ts'
import { once } from '../trade/stock.controller.ts'

const browse = pageQuery.extend({ categoryId: optional(id), sort: z.enum(['new', 'price_up', 'price_down']).default('new'), only: z.enum(['all', 'featured', 'offers']).default('all') })
type Browse = z.infer<typeof browse>

/**
 * What the public can see. Each answer lists its fields one by one: cost, supplier, stock counts, staff and internal
 * notes are never selected. Only active, published products of the shop named in the address appear.
 */
@Controller('v1/store')
export class StoreController {
  constructor(@Inject(TENANT_DB) private readonly db: Database, @Inject(RateLimiter) private readonly limiter: RateLimiter) {}

  private async within<T>(slug: string, work: (tx: Tx, tenantId: string) => Promise<T>): Promise<T> {
    const tenantId = (await sql<{ id: string | null }>`select auth_tenant_by_slug(${slug.toLowerCase()}) as id`.execute(this.db.preAuth)).rows[0]?.id
    if (!tenantId) throw new AppError('NOT_FOUND')
    return this.db.withTenant(tenantId, async (tx) => {
      const s = await tx.selectFrom('stores').select(['is_published', sql<TenantState>`tenant_state(tenant_id)`.as('state')]).executeTakeFirst()
      if (!s?.is_published || s.state === 'suspended' || s.state === 'archived') throw new AppError('NOT_FOUND')
      return work(tx, tenantId)
    })
  }
  @Get('by-host/:host') @Public('Which shop a verified web address belongs to')
  async byHost(@Param('host') host: string): Promise<{ slug: string }> {
    const found = (await sql<{ tenant_id: string; surface: string }>`select * from resolve_domain(${host.slice(0, 253)})`.execute(this.db.preAuth)).rows[0]
    if (found?.surface !== 'storefront') throw new AppError('NOT_FOUND')
    return this.db.withTenant(found.tenant_id, (tx) => tx.selectFrom('tenants').select('slug').executeTakeFirstOrThrow())
  }
  @Get(':slug') @Public('Shop name, contact, template and categories')
  info(@Param('slug') slug: string): Promise<StoreInfo> {
    return this.within(slug, async (tx) => {
      const s = await tx.selectFrom('tenant_settings as t').innerJoin('stores as st', 'st.tenant_id', 't.tenant_id').innerJoin('tenants as n', 'n.id', 't.tenant_id').select(['n.slug', 't.name_ar', 't.name_en', 't.description', 't.phone', 't.whatsapp', 't.address', 't.governorate', 'st.theme_key', 't.hero_title', 't.hero_text', 't.store_message', 't.return_policy', 't.currency', sql<TenantState>`tenant_state(n.id)`.as('state')]).executeTakeFirstOrThrow()
      const categories = await tx.selectFrom('categories as c').select(['id', 'name_ar', 'name_en']).where('deleted_at', 'is', null).where('is_visible', '=', true).where(sql<boolean>`exists (select 1 from products p where p.category_id = c.id and p.status = 'active' and p.visible_in_store and p.deleted_at is null)`).orderBy('sort').orderBy('name_ar').execute()
      const delivers = await tx.selectFrom('delivery_zones').select('governorate').distinct().where('is_active', '=', true).execute()
      return { slug: s.slug, name: s.name_ar, nameEn: s.name_en, description: s.description, phone: s.phone, whatsapp: s.whatsapp, address: s.address, governorate: s.governorate, themeKey: s.theme_key, heroTitle: s.hero_title, heroText: s.hero_text, message: s.store_message, returnPolicy: s.return_policy, currency: s.currency, open: s.state !== 'expired', categories: categories.map((c) => ({ id: c.id, nameAr: c.name_ar, nameEn: c.name_en })), delivers: delivers.map((d) => d.governorate) }
    })
  }
  private shown(tx: Tx) { return tx.selectFrom('products as p').where('p.status', '=', 'active').where('p.visible_in_store', '=', true).where('p.deleted_at', 'is', null).where(sql<boolean>`exists (select 1 from product_variants v where v.product_id = p.id and v.is_active and v.deleted_at is null)`) }
  private price = sql<number>`(select min(coalesce(v.discount_price, v.selling_price)) from product_variants v where v.product_id = p.id and v.is_active and v.deleted_at is null)`
  private async cards(tx: Tx, q: Browse, ids?: string[]): Promise<{ items: StoreItem[]; total: number }> {
    let f = this.shown(tx)
    if (ids) f = f.where('p.id', 'in', ids)
    if (q.categoryId) f = f.where('p.category_id', '=', q.categoryId)
    if (q.search) f = f.where(sql<boolean>`(p.name_ar || ' ' || p.name_en) ilike ${`%${q.search.replace(/[\\%_]/g, '\\$&')}%`}`)
    if (q.only === 'featured') f = f.where('p.is_featured', '=', true)
    if (q.only === 'offers') f = f.where(sql<boolean>`exists (select 1 from product_variants v where v.product_id = p.id and v.is_active and v.deleted_at is null and v.discount_price is not null)`)
    const { total } = await f.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
    const rows = await f.select(['p.id', 'p.tenant_id', 'p.name_ar', 'p.name_en', 'p.category_id', 'p.attributes', this.price.as('price'),
      sql<number>`(select v.selling_price from product_variants v where v.product_id = p.id and v.is_active and v.deleted_at is null order by coalesce(v.discount_price, v.selling_price), v.id limit 1)`.as('full_price'),
      sql<number>`(select count(*) from product_variants v where v.product_id = p.id and v.is_active and v.deleted_at is null)`.as('options'),
      sql<string | null>`(select id from product_images m where m.product_id = p.id and m.deleted_at is null order by sort, created_at limit 1)`.as('image'),
      sql<string | null>`(select min(v.id::text) from product_variants v where v.product_id = p.id and v.is_active and v.deleted_at is null and not exists (select 1 from product_addon_groups g where g.product_id = p.id) having count(*) = 1)`.as('quick'),
      sql<boolean>`(not p.tracks_stock or exists (select 1 from product_variants v join inventory i on i.variant_id = v.id join warehouses w on w.id = i.warehouse_id and w.serves_storefront where v.product_id = p.id and v.is_active and v.deleted_at is null and i.on_hand > i.reserved))`.as('in_stock')])
      .orderBy((e) => (q.sort === 'new' ? e.ref('p.created_at') : this.price), q.sort === 'price_up' ? 'asc' : 'desc').orderBy('p.id').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute()
    return { total, items: rows.map((r) => ({ id: r.id, nameAr: r.name_ar, nameEn: r.name_en, categoryId: r.category_id, price: r.price, fullPrice: r.full_price, image: r.image && imageUrl(r.tenant_id, r.image, true), inStock: r.in_stock, options: r.options, quick: r.in_stock ? r.quick : null, attributes: r.attributes as Record<string, string> })) }
  }
  @Get(':slug/products') @Public('Browse and search')
  products(@Param('slug') slug: string, @Query(valid(browse)) q: Browse): Promise<Page<StoreItem>> { return this.within(slug, async (tx) => ({ ...(await this.cards(tx, q)), page: q.page, pageSize: q.pageSize })) }
  @Get(':slug/products/:id') @Public('One product')
  product(@Param('slug') slug: string, @Param('id', valid(id)) productId: string): Promise<StoreProduct> {
    return this.within(slug, async (tx) => {
      const card = (await this.cards(tx, browse.parse({}), [productId])).items[0]
      if (!card) throw new AppError('NOT_FOUND')
      const p = await tx.selectFrom('products').select(['tenant_id', 'description_ar', 'description_en', 'tracks_stock', 'warranty_months']).where('id', '=', productId).executeTakeFirstOrThrow()
      const variants = await tx.selectFrom('product_variants as v').select(['v.id', 'v.title', 'v.options', 'v.selling_price', 'v.discount_price', sql<boolean>`exists (select 1 from inventory i join warehouses w on w.id = i.warehouse_id and w.serves_storefront where i.variant_id = v.id and i.on_hand > i.reserved)`.as('stock')]).where('v.product_id', '=', productId).where('v.is_active', '=', true).where('v.deleted_at', 'is', null).orderBy('v.created_at').orderBy('v.id').execute()
      const images = await tx.selectFrom('product_images').select('id').where('product_id', '=', productId).where('deleted_at', 'is', null).orderBy('sort').orderBy('created_at').execute()
      return { ...card, descriptionAr: p.description_ar, descriptionEn: p.description_en, warrantyMonths: p.warranty_months, addonGroups: ((await groupsFor(tx, [productId])).get(productId) ?? []).map((g) => ({ ...g, choices: g.choices.filter((c) => c.isActive) })), images: images.map((i) => imageUrl(p.tenant_id, i.id)), variants: variants.map((v) => ({ id: v.id, title: v.title, options: v.options as Record<string, string>, price: v.discount_price ?? v.selling_price, fullPrice: v.selling_price, available: !p.tracks_stock || v.stock })) }
    })
  }

  /** Prices a cart from the database. Products that are gone are left out, so the shopper sees it before ordering. */
  private async price_(tx: Tx, b: { lines: { variantId: string; quantity: number; addons: string[] }[]; governorate?: string; city: string; district: string }): Promise<Quote & { tracks: Map<string, boolean>; addons: Map<string, AddonChoice[]> }> {
    const wanted = new Map<string, { variantId: string; addons: string[]; quantity: number }>()
    for (const l of b.lines) { const k = lineKey(l.variantId, l.addons); wanted.set(k, { ...l, quantity: (wanted.get(k)?.quantity ?? 0) + l.quantity }) }
    const rows = wanted.size ? await tx.selectFrom('product_variants as v').innerJoin('products as p', 'p.id', 'v.product_id').leftJoin(expiredUnits.as('x'), 'x.variant_id', 'v.id').select(['v.id', 'v.product_id', 'v.tenant_id', 'p.name_ar', 'p.name_en', 'v.title', 'v.selling_price', 'v.discount_price', 'p.tracks_stock', 'x.expired', sql<number>`(select coalesce(sum(i.on_hand - i.reserved), 0)::float8 from inventory i join warehouses w on w.id = i.warehouse_id and w.serves_storefront where i.variant_id = v.id)`.as('free'), sql<string | null>`(select id from product_images m where m.product_id = p.id and m.deleted_at is null order by sort, created_at limit 1)`.as('image')])
      .where('v.id', 'in', [...wanted.values()].map((l) => l.variantId)).where('v.is_active', '=', true).where('v.deleted_at', 'is', null).where('p.status', '=', 'active').where('p.visible_in_store', '=', true).where('p.deleted_at', 'is', null).execute() : []
    const groups = await groupsFor(tx, [...new Set(rows.map((r) => r.product_id))]), addons = new Map<string, AddonChoice[]>()
    const lines = [...wanted].flatMap(([key, { variantId, quantity, addons: ids }]) => { const r = rows.find((x) => x.id === variantId), picked = r && chooseAddons(groups.get(r.product_id) ?? [], ids); if (!r || !picked) return []; addons.set(key, picked.chosen); const unitPrice = (r.discount_price ?? r.selling_price) + picked.extra; return [{ key, variantId, productId: r.product_id, nameAr: r.name_ar, nameEn: r.name_en, title: fullTitle(r.title, { addons: picked.chosen.map((c) => ({ name: c.nameAr, price: c.price })) }), image: r.image && imageUrl(r.tenant_id, r.image, true), quantity, unitPrice, total: lineGross(unitPrice, quantity), available: r.tracks_stock ? Math.max(0, Math.floor(r.free - Number(r.expired ?? 0))) : null }] })
    const subtotal = lines.reduce((s, l) => s + l.total, 0)
    const rules = b.governorate ? await tx.selectFrom('delivery_zones as z').innerJoin('delivery_fee_rules as f', 'f.zone_id', 'z.id').select(['z.governorate', 'z.city', 'z.district', 'z.estimated_days', 'f.fee', 'f.min_order as minOrder', 'f.free_from as freeFrom']).where('z.is_active', '=', true).where('z.governorate', '=', b.governorate).execute() : []
    const rule = b.governorate ? deliveryRule(rules, { governorate: b.governorate, city: b.city, district: b.district }) : null, fee = rule && deliveryFee(rule, subtotal)
    return { lines, subtotal, deliveryFee: fee, estimatedDays: rules.find((r) => r === rule)?.estimated_days ?? '', minOrder: rule?.minOrder ?? 0, total: subtotal + (fee ?? 0), tracks: new Map(rows.map((r) => [r.id, r.tracks_stock])), addons }
  }
  @Post(':slug/quote') @HttpCode(200) @Public('Price a cart, with delivery once the area is known') @Accepts(quote)
  quote(@Param('slug') slug: string, @Body(valid(quote)) b: z.infer<typeof quote>): Promise<Quote> { return this.within(slug, async (tx) => { const { tracks: _t, addons: _a, ...q } = await this.price_(tx, b); return q }) }

  @Post(':slug/orders') @HttpCode(200) @Public('Place an order, paid in cash on delivery') @Accepts(checkout)
  async order(@Param('slug') slug: string, @Body(valid(checkout)) b: z.infer<typeof checkout>, @Req() req: FastifyRequest): Promise<Placed> {
    await this.limiter.hit(`order-ip:${req.ip}`, 12, 3600); await this.limiter.hit(`order-phone:${slug}:${b.phone}`, 5, 3600)
    return this.within(slug, async (tx, tenant_id) => {
      const settings = await tx.selectFrom('tenant_settings').select(['currency', sql<TenantState>`tenant_state(tenant_id)`.as('state')]).executeTakeFirstOrThrow()
      if (settings.state === 'expired') throw new AppError('STORE_CLOSED')
      return once(tx, tenant_id, 'checkout', b.idempotencyKey, b, async () => {
        const q = await this.price_(tx, b)
        if (q.lines.length !== new Set(b.lines.map((l) => lineKey(l.variantId, l.addons))).size) throw new AppError('PRICE_CHANGED')
        if (q.deliveryFee === null) throw new AppError('NO_DELIVERY')
        if (q.subtotal < q.minOrder) throw new AppError('BELOW_MINIMUM')
        if (q.total !== b.expectedTotal) throw new AppError('PRICE_CHANGED')
        const wh = await tx.selectFrom('warehouses').select('id').where('serves_storefront', '=', true).orderBy('created_at').executeTakeFirstOrThrow(), orderId = randomUUID(), number = await nextNumber(tx, 'order'), token = newToken()
        await tx.insertInto('orders').values({ id: orderId, tenant_id, number, tracking_token_hash: hashToken(token), customer_id: await customer(tx, tenant_id, b.phone, b.fullName), warehouse_id: wh.id, currency: settings.currency, subtotal: q.subtotal, delivery_fee: q.deliveryFee, total: q.total, customer_name: b.fullName, phone: b.phone, phone_alt: b.phoneAlt, governorate: b.governorate, city: b.city, district: b.district, street: b.street, landmark: b.landmark, customer_notes: b.notes, idempotency_key: b.idempotencyKey }).execute()
        const ids = orderedIds(q.lines.length), titles = new Map((await tx.selectFrom('product_variants').select(['id', 'title']).where('id', 'in', q.lines.map((l) => l.variantId)).execute()).map((v) => [v.id, v.title]))
        await tx.insertInto('order_items').values(q.lines.map((l, i) => ({ id: ids[i]!, tenant_id, order_id: orderId, variant_id: l.variantId, product_name: l.nameAr, variant_title: titles.get(l.variantId) ?? '', options: JSON.stringify(q.addons.get(l.key)!.length ? { addons: q.addons.get(l.key)!.map((a) => ({ name: a.nameAr, price: a.price })) } : {}), sku: '', quantity: String(l.quantity), unit_price: l.unitPrice, line_total: l.total }))).execute()
        // Reserving locks each stock row, in a fixed order; the database refuses if someone else just took the last one.
        const need = new Map<string, number>(); for (const l of q.lines) if (q.tracks.get(l.variantId)) need.set(l.variantId, (need.get(l.variantId) ?? 0) + l.quantity)
        if (q.lines.some((l) => l.available !== null && (need.get(l.variantId) ?? 0) > l.available)) throw new AppError('INSUFFICIENT_STOCK')
        for (const [variant_id, quantity] of [...need].sort(([x], [y]) => x.localeCompare(y))) await tx.insertInto('stock_reservations').values({ tenant_id, warehouse_id: wh.id, variant_id, order_id: orderId, quantity: String(quantity) }).execute()
        await tx.insertInto('order_status_history').values({ tenant_id, order_id: orderId, to_status: 'new' }).execute()
        await announce(tx, tenant_id, 'order.new', { id: orderId, number, total: q.total, name: b.fullName })
        return { number, token, total: q.total }
      })
    })
  }
  @Get(':slug/track/:token') @Public('Follow an order with the private link given at checkout')
  track(@Param('slug') slug: string, @Param('token') token: string): Promise<Tracking> {
    return this.within(slug, async (tx) => {
      const o = await tx.selectFrom('orders').select(['id', 'number', 'status', 'placed_at', 'total', 'delivery_fee']).where('tracking_token_hash', '=', hashToken(token.slice(0, 100))).executeTakeFirst()
      if (!o) throw new AppError('NOT_FOUND')
      const items = await tx.selectFrom('order_items').select(['product_name', 'variant_title', 'options', 'quantity', 'line_total']).where('order_id', '=', o.id).orderBy('id').execute(), history = await tx.selectFrom('order_status_history').select(['to_status', 'created_at']).where('order_id', '=', o.id).orderBy('created_at').execute()
      return { number: o.number, status: o.status, at: o.placed_at.toISOString(), total: o.total, deliveryFee: o.delivery_fee, items: items.map((i) => ({ name: i.product_name, title: fullTitle(i.variant_title, i.options), quantity: Number(i.quantity), total: i.line_total })), history: history.map((h) => ({ to: h.to_status, at: h.created_at.toISOString() })) }
    })
  }
  @Post(':slug/events') @HttpCode(204) @Public('Count a visit. The visitor id is random, stays in their browser, and is stored hashed.') @Accepts(storeEvent)
  async event(@Param('slug') slug: string, @Body(valid(storeEvent)) b: z.infer<typeof storeEvent>, @Req() req: FastifyRequest): Promise<void> {
    await this.limiter.hit(`event:${req.ip}`, 240, 60)
    await this.within(slug, (tx, tenant_id) => tx.insertInto('analytics_events').values({ tenant_id, kind: b.kind, session_key: hashToken(`${tenant_id}:${b.session}`), subject_id: b.subjectId ?? null, source: b.source || null, device_category: /Mobi|Android/i.test(req.headers['user-agent'] ?? '') ? 'mobile' : 'desktop' }).execute())
  }
}
