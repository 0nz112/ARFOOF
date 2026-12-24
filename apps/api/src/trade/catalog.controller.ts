import { randomUUID } from 'node:crypto'
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common'
import { internalBarcode, readBarcode } from '@platform/commerce'
import { sql, type Database, type Tx } from '@platform/database'
import { bulkProducts, id, importProducts, listProducts, saveCategory, saveProduct, type BarcodeResult, type Category, type Image, type Page, type Product, type z } from '@platform/validation'
import type { FastifyReply, FastifyRequest } from 'fastify'
import sharp from 'sharp'
import { Accepts, Actor, Public, Tenant, TENANT_DB, valid, type TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { limits } from '../tenant/team.controller.ts'
import { groupsFor } from './choices.ts'
import { mainWarehouse, moveStock, nextNumber, post } from './ledger.ts'
import { mediaKey, STORAGE, type Storage } from './storage.ts'

export const imageUrl = (tenantId: string, imageId: string, small = false): string => `/api/v1/media/${tenantId}/${imageId}${small ? '-s' : ''}.webp`
const slugify = (name: string) => `${name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60)}-${randomUUID().slice(0, 6)}`

export async function loadProducts(tx: Tx, ids: string[], withCost: boolean): Promise<Product[]> {
  if (!ids.length) return []
  const groups = await groupsFor(tx, ids), [products, variants, images] = [
    await tx.selectFrom('products').selectAll().where('id', 'in', ids).execute(),
    await tx.selectFrom('product_variants as v').leftJoin('inventory as i', (j) => j.onRef('i.variant_id', '=', 'v.id').on('i.warehouse_id', '=', sql<string>`(select id from warehouses where is_default)`))
      .selectAll('v').select(['i.on_hand', 'i.reserved', 'i.stock_value', sql<string | null>`(select code from product_barcodes b where b.variant_id = v.id order by b.created_at limit 1)`.as('barcode')]).where('v.product_id', 'in', ids).where('v.deleted_at', 'is', null).orderBy('v.created_at').orderBy('v.id').execute(),
    await tx.selectFrom('product_images').select(['id', 'tenant_id', 'product_id']).where('product_id', 'in', ids).where('deleted_at', 'is', null).orderBy('sort').orderBy('created_at').execute(),
  ]
  return ids.map((pid) => products.find((p) => p.id === pid)).filter((p) => p !== undefined).map((p) => ({
    id: p.id, nameAr: p.name_ar, nameEn: p.name_en, descriptionAr: p.description_ar, descriptionEn: p.description_en, categoryId: p.category_id, unit: p.unit, status: p.status as Product['status'], visibleInPos: p.visible_in_pos, visibleInStore: p.visible_in_store, isFeatured: p.is_featured, tracksStock: p.tracks_stock, tracksSerials: p.tracks_serials, tracksBatches: p.tracks_batches, addonGroupIds: (groups.get(p.id) ?? []).map((g) => g.id), warrantyMonths: p.warranty_months, attributes: p.attributes as Record<string, string>,
    variants: variants.filter((v) => v.product_id === p.id).map((v) => { const onHand = Number(v.on_hand ?? 0); return { id: v.id, title: v.title, options: v.options as Record<string, string>, sku: v.sku, barcode: v.barcode, sellingPrice: v.selling_price, discountPrice: v.discount_price, reorderLevel: Number(v.reorder_level), isActive: v.is_active, onHand, reserved: Number(v.reserved ?? 0), averageCost: withCost && onHand > 0 ? Math.round((v.stock_value ?? 0) / onHand) : null } }),
    images: images.filter((i) => i.product_id === p.id).map((i) => ({ id: i.id, url: imageUrl(i.tenant_id, i.id), thumb: imageUrl(i.tenant_id, i.id, true) })),
  }))
}

@Controller('v1')
export class CatalogController {
  constructor(@Inject(TENANT_DB) private readonly db: Database, @Inject(STORAGE) private readonly storage: Storage) {}

  @Get('categories') @Tenant('products.view', 'Product categories')
  categories(@Actor() actor: TenantActor): Promise<Category[]> { return this.db.withTenant(actor.tenantId, (tx) => listCategories(tx)) }
  @Post('categories') @Tenant('products.edit', 'Add a category') @Accepts(saveCategory)
  addCategory(@Body(valid(saveCategory)) b: z.infer<typeof saveCategory>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const row = await tx.insertInto('categories').values({ tenant_id: actor.tenantId, name_ar: b.nameAr, name_en: b.nameEn, sort: b.sort, is_visible: b.isVisible, slug: slugify(b.nameAr) }).returning('id').executeTakeFirstOrThrow()
      await auditTenant(tx, actor, { action: 'category.created', entity: 'category', entityId: row.id, after: b }); return row
    })
  }
  @Patch('categories/:id') @HttpCode(204) @Tenant('products.edit', 'Change a category') @Accepts(saveCategory)
  editCategory(@Param('id', valid(id)) categoryId: string, @Body(valid(saveCategory)) b: z.infer<typeof saveCategory>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await tx.updateTable('categories').set({ name_ar: b.nameAr, name_en: b.nameEn, sort: b.sort, is_visible: b.isVisible }).where('id', '=', categoryId).where('deleted_at', 'is', null).returning('id').executeTakeFirst())) throw new AppError('NOT_FOUND')
      await auditTenant(tx, actor, { action: 'category.updated', entity: 'category', entityId: categoryId, after: b })
    })
  }
  @Delete('categories/:id') @HttpCode(204) @Tenant('products.edit', 'Remove a category. Its products stay, without a category.')
  removeCategory(@Param('id', valid(id)) categoryId: string, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await tx.updateTable('categories').set({ deleted_at: new Date() }).where('id', '=', categoryId).where('deleted_at', 'is', null).returning('id').executeTakeFirst())) throw new AppError('NOT_FOUND')
      await tx.updateTable('products').set({ category_id: null }).where('category_id', '=', categoryId).execute()
      await auditTenant(tx, actor, { action: 'category.deleted', entity: 'category', entityId: categoryId })
    })
  }

  @Get('products') @Tenant('products.view', 'Search products by name, SKU or barcode')
  list(@Query(valid(listProducts)) q: z.infer<typeof listProducts>, @Actor() actor: TenantActor): Promise<Page<Product>> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      let f = tx.selectFrom('products as p').select(['p.id', 'p.created_at'])
      f = q.filter === 'archived' ? f.where('p.deleted_at', 'is not', null) : f.where('p.deleted_at', 'is', null)
      if (q.filter === 'active' || q.filter === 'draft') f = f.where('p.status', '=', q.filter)
      if (q.categoryId) f = f.where('p.category_id', '=', q.categoryId)
      if (q.search) {
        const like = `%${q.search.replace(/[\\%_]/g, '\\$&')}%`
        f = f.where(sql<boolean>`((p.name_ar || ' ' || p.name_en) ilike ${like} or exists (select 1 from product_variants v where v.product_id = p.id and (v.sku ilike ${like} or exists (select 1 from product_barcodes b where b.variant_id = v.id and b.code = ${q.search}))))`)
      }
      if (q.filter === 'low' || q.filter === 'out') f = f.where(sql<boolean>`p.tracks_stock and exists (select 1 from product_variants v left join inventory i on i.variant_id = v.id and i.warehouse_id = (select id from warehouses where is_default) where v.product_id = p.id and v.deleted_at is null and ${q.filter === 'out' ? sql`coalesce(i.on_hand, 0) <= 0` : sql`coalesce(i.on_hand, 0) > 0 and i.on_hand <= v.reorder_level`})`)
      const { total } = await tx.selectFrom(f.as('f')).select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const rows = await f.orderBy('p.created_at', 'desc').orderBy('p.id').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute()
      return { items: await loadProducts(tx, rows.map((r) => r.id), actor.permissions.has('products.view_cost')), total, page: q.page, pageSize: q.pageSize }
    })
  }
  @Get('products/:id') @Tenant('products.view', 'One product')
  one(@Param('id', valid(id)) productId: string, @Actor() actor: TenantActor): Promise<Product> {
    return this.db.withTenant(actor.tenantId, async (tx) => { const p = (await loadProducts(tx, [productId], actor.permissions.has('products.view_cost')))[0]; if (!p) throw new AppError('NOT_FOUND'); return p })
  }

  private async room(tx: Tx, tenantId: string, adding: number) {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`products:${tenantId}`}, 0))`.execute(tx)
    const max = (await limits(tx))?.products ?? null
    if (max === null) return
    const { n } = await tx.selectFrom('products').select((e) => e.fn.countAll<number>().as('n')).where('deleted_at', 'is', null).executeTakeFirstOrThrow()
    if (n + adding > max) throw new AppError('PRODUCT_LIMIT')
  }
  private async barcode(tx: Tx, tenant_id: string, variant_id: string, input: string) {
    const read = readBarcode(input)
    if (!read) throw new AppError('INVALID_INPUT', { barcode: 'invalid_barcode' })
    await tx.insertInto('product_barcodes').values({ tenant_id, variant_id, code: read.code, symbology: read.symbology }).execute()
  }

  @Post('products') @Tenant('products.create', 'Add a product') @Accepts(saveProduct)
  create(@Body(valid(saveProduct)) b: z.infer<typeof saveProduct>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.room(tx, actor.tenantId, 1)
      const tenant_id = actor.tenantId
      const p = await tx.insertInto('products').values({ tenant_id, slug: slugify(b.nameAr), created_by: actor.userId, ...this.columns(b) }).returning('id').executeTakeFirstOrThrow()
      for (const v of b.variants) {
        // clock_timestamp() moves within a transaction, so options keep the order they were typed in.
        const row = await tx.insertInto('product_variants').values({ tenant_id, product_id: p.id, sku: v.sku || `P${await nextNumber(tx, 'sku')}`, title: v.title, options: JSON.stringify(v.options), selling_price: v.sellingPrice, discount_price: v.discountPrice, reorder_level: String(v.reorderLevel), is_active: v.isActive, created_at: sql`clock_timestamp()` }).returning('id').executeTakeFirstOrThrow()
        if (v.barcode) await this.barcode(tx, tenant_id, row.id, v.barcode)
      }
      await this.link(tx, tenant_id, p.id, b.addonGroupIds)
      await auditTenant(tx, actor, { action: 'product.created', entity: 'product', entityId: p.id, after: { nameAr: b.nameAr, prices: b.variants.map((v) => v.sellingPrice) } })
      return p
    })
  }
  private async link(tx: Tx, tenant_id: string, product_id: string, groups: string[]) {
    await tx.deleteFrom('product_addon_groups').where('product_id', '=', product_id).execute()
    if (groups.length) await tx.insertInto('product_addon_groups').values([...new Set(groups)].map((group_id, sort) => ({ tenant_id, product_id, group_id, sort }))).execute()
  }
  private columns(b: z.infer<typeof saveProduct>) {
    // Devices are counted one by one, so a serial number always means whole pieces held in stock.
    return { name_ar: b.nameAr, name_en: b.nameEn, description_ar: b.descriptionAr, description_en: b.descriptionEn, category_id: b.categoryId, unit: b.tracksSerials ? 'piece' : b.unit, tracks_serials: b.tracksSerials, tracks_batches: b.tracksBatches && !b.tracksSerials, status: b.status, visible_in_pos: b.visibleInPos, visible_in_store: b.visibleInStore, is_featured: b.isFeatured, tracks_stock: b.tracksStock || b.tracksSerials || b.tracksBatches, warranty_months: b.warrantyMonths, attributes: JSON.stringify(b.attributes) }
  }
  @Patch('products/:id') @HttpCode(204) @Tenant('products.edit', 'Change a product. Changing a price needs its own permission.') @Accepts(saveProduct)
  update(@Param('id', valid(id)) productId: string, @Body(valid(saveProduct)) b: z.infer<typeof saveProduct>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const tenant_id = actor.tenantId
      if (!(await tx.selectFrom('products').select('id').where('id', '=', productId).where('deleted_at', 'is', null).forUpdate().executeTakeFirst())) throw new AppError('NOT_FOUND')
      const old = (await loadProducts(tx, [productId], false))[0]!
      const price = (v: { sellingPrice: number; discountPrice: number | null }) => `${v.sellingPrice}/${v.discountPrice ?? ''}`
      const priced = b.variants.filter((v) => { const was = old.variants.find((o) => o.id === v.id); return v.id && !was ? true : !was || price(was) !== price(v) })
      if (b.variants.some((v) => v.id && !old.variants.some((o) => o.id === v.id))) throw new AppError('NOT_FOUND')
      if (priced.length && !actor.permissions.has('products.edit_price')) throw new AppError('FORBIDDEN')
      // Units already on the shelf have no number recorded, so they are counted out before this changes.
      if (old.tracksSerials !== b.tracksSerials && old.variants.some((v) => v.onHand !== 0)) throw new AppError('INVALID_INPUT', { tracksSerials: 'stock_first' })
      await tx.updateTable('products').set(this.columns(b)).where('id', '=', productId).execute(); await this.link(tx, tenant_id, productId, b.addonGroupIds)
      for (const gone of old.variants.filter((o) => !b.variants.some((v) => v.id === o.id))) {
        if (gone.onHand !== 0 || gone.reserved !== 0) throw new AppError('CONFLICT') // count its stock out first
        await tx.updateTable('product_variants').set({ deleted_at: new Date(), is_active: false }).where('id', '=', gone.id).execute()
        await tx.deleteFrom('product_barcodes').where('variant_id', '=', gone.id).execute()
      }
      for (const v of b.variants) {
        const values = { title: v.title, options: JSON.stringify(v.options), selling_price: v.sellingPrice, discount_price: v.discountPrice, reorder_level: String(v.reorderLevel), is_active: v.isActive }
        let variantId = v.id
        if (variantId) await tx.updateTable('product_variants').set({ ...values, ...(v.sku && { sku: v.sku }) }).where('id', '=', variantId).execute()
        else variantId = (await tx.insertInto('product_variants').values({ tenant_id, product_id: productId, sku: v.sku || `P${await nextNumber(tx, 'sku')}`, ...values, created_at: sql`clock_timestamp()` }).returning('id').executeTakeFirstOrThrow()).id
        if ((old.variants.find((o) => o.id === v.id)?.barcode ?? '') !== v.barcode) {
          await tx.deleteFrom('product_barcodes').where('variant_id', '=', variantId).execute()
          if (v.barcode) await this.barcode(tx, tenant_id, variantId, v.barcode)
        }
      }
      await auditTenant(tx, actor, { action: priced.length ? 'product.price_changed' : 'product.updated', entity: 'product', entityId: productId, before: { nameAr: old.nameAr, status: old.status, prices: old.variants.map(price) }, after: { nameAr: b.nameAr, status: b.status, prices: b.variants.map(price) } })
    })
  }
  @Post('products/bulk') @HttpCode(200) @Tenant('products.edit', 'Change many products at once') @Accepts(bulkProducts)
  bulk(@Body(valid(bulkProducts)) b: z.infer<typeof bulkProducts>, @Actor() actor: TenantActor): Promise<{ changed: number }> {
    if (b.action === 'price' && !actor.permissions.has('products.edit_price')) throw new AppError('FORBIDDEN')
    if ((b.action === 'archive' || b.action === 'restore') && !actor.permissions.has('products.delete')) throw new AppError('FORBIDDEN')
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (b.action === 'restore') await this.room(tx, actor.tenantId, b.ids.length)
      if (b.action === 'price') {
        const factor = 1 + b.percent / 100, step = 250 // prices stay payable in real notes
        await tx.updateTable('product_variants').set({ selling_price: sql`greatest(0, round(selling_price * ${factor}::numeric / ${step}) * ${step})`, discount_price: null }).where('product_id', 'in', b.ids).where('deleted_at', 'is', null).execute()
      }
      const set = { activate: { status: 'active' }, draft: { status: 'draft' }, archive: { deleted_at: new Date(), status: 'archived' }, restore: { deleted_at: null, status: 'draft' }, category: { category_id: b.categoryId }, price: { updated_at: new Date() } }[b.action]
      const r = await tx.updateTable('products').set(set).where('id', 'in', b.ids).executeTakeFirst()
      await auditTenant(tx, actor, { action: `product.bulk_${b.action}`, entity: 'product', after: { count: b.ids.length, percent: b.percent } })
      return { changed: Number(r.numUpdatedRows) }
    })
  }

  @Post('products/import') @HttpCode(200) @Tenant('products.create', 'Import rows from a spreadsheet. Either all of them are saved or none.') @Accepts(importProducts)
  import(@Body(valid(importProducts)) b: z.infer<typeof importProducts>, @Actor() actor: TenantActor): Promise<{ created: number }> {
    const stocked = b.rows.some((r) => r.quantity > 0)
    if (stocked && !actor.permissions.has('inventory.manage')) throw new AppError('FORBIDDEN')
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.room(tx, actor.tenantId, b.rows.length)
      const tenant_id = actor.tenantId, wh = await mainWarehouse(tx), batch = randomUUID(), categories = new Map((await tx.selectFrom('categories').select(['id', 'name_ar']).where('deleted_at', 'is', null).execute()).map((c) => [c.name_ar, c.id]))
      let value = 0
      for (const [i, r] of b.rows.entries()) {
        if (r.category && !categories.has(r.category)) categories.set(r.category, (await tx.insertInto('categories').values({ tenant_id, name_ar: r.category, slug: slugify(r.category) }).returning('id').executeTakeFirstOrThrow()).id)
        const p = await tx.insertInto('products').values({ tenant_id, name_ar: r.name, slug: slugify(r.name), category_id: categories.get(r.category) ?? null, status: 'active', visible_in_store: true, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow()
        const v = await tx.insertInto('product_variants').values({ tenant_id, product_id: p.id, sku: r.sku || `P${await nextNumber(tx, 'sku')}`, selling_price: r.price }).returning('id').executeTakeFirstOrThrow()
        if (r.barcode) await this.barcode(tx, tenant_id, v.id, r.barcode).catch((e: unknown) => { throw e instanceof AppError ? new AppError('INVALID_INPUT', { [`rows.${i}.barcode`]: 'invalid_barcode' }) : e })
        if (r.quantity > 0) { const cost = Math.round(r.cost * r.quantity); value += cost; await moveStock(tx, tenant_id, { warehouseId: wh.id, variantId: v.id, quantity: r.quantity, kind: 'receipt', source: 'import', sourceId: batch, value: cost, userId: actor.userId }) }
      }
      await post(tx, { tenantId: tenant_id, userId: actor.userId, source: 'opening_stock', sourceId: batch, text: 'بضاعة أول المدة' }, [['inventory', value], ['owner_equity', -value]])
      await auditTenant(tx, actor, { action: 'product.imported', entity: 'product', after: { count: b.rows.length } })
      return { created: b.rows.length }
    })
  }

  @Post('variants/:id/barcode') @HttpCode(200) @Tenant('products.edit', 'Give a product without a barcode an in-store one')
  makeBarcode(@Param('id', valid(id)) variantId: string, @Actor() actor: TenantActor): Promise<{ code: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await tx.selectFrom('product_variants').select('id').where('id', '=', variantId).executeTakeFirst())) throw new AppError('NOT_FOUND')
      const has = await tx.selectFrom('product_barcodes').select('code').where('variant_id', '=', variantId).executeTakeFirst()
      if (has) return has
      return tx.insertInto('product_barcodes').values({ tenant_id: actor.tenantId, variant_id: variantId, code: internalBarcode(await nextNumber(tx, 'barcode')), symbology: 'ean13', is_internal: true }).returning('code').executeTakeFirstOrThrow()
    })
  }
  @Post('products/:id/barcodes') @HttpCode(200) @Tenant('products.edit', 'Give every option of a product that has no barcode an in-store one')
  makeBarcodes(@Param('id', valid(id)) productId: string, @Actor() actor: TenantActor): Promise<{ made: number }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const bare = await tx.selectFrom('product_variants as v').select('v.id').where('v.product_id', '=', productId).where('v.deleted_at', 'is', null).where(sql<boolean>`not exists (select 1 from product_barcodes b where b.variant_id = v.id)`).orderBy('v.created_at').execute()
      for (const v of bare) await tx.insertInto('product_barcodes').values({ tenant_id: actor.tenantId, variant_id: v.id, code: internalBarcode(await nextNumber(tx, 'barcode')), symbology: 'ean13', is_internal: true }).execute()
      return { made: bare.length }
    })
  }
  @Get('barcodes/:code') @Tenant('products.view', 'Find a scanned code in this shop, then in the open product databases')
  async lookup(@Param('code') input: string, @Actor() actor: TenantActor): Promise<BarcodeResult> {
    const read = readBarcode(decodeURIComponent(input))
    if (!read) throw new AppError('INVALID_INPUT', { barcode: 'invalid_barcode' })
    const own = await this.db.withTenant(actor.tenantId, async (tx) => {
      const row = await tx.selectFrom('product_barcodes as b').innerJoin('product_variants as v', 'v.id', 'b.variant_id').select('v.product_id').where('b.code', '=', read.code).executeTakeFirst()
      return row ? (await loadProducts(tx, [row.product_id], actor.permissions.has('products.view_cost')))[0]! : null
    })
    return { product: own, suggestion: own || read.symbology === 'code128' ? null : await openProductData(read.code) }
  }

  @Post('products/:id/images') @Tenant('products.edit', 'Upload a photo (JPEG, PNG, WebP or AVIF, up to 8 MB)')
  async upload(@Param('id', valid(id)) productId: string, @Req() req: FastifyRequest, @Actor() actor: TenantActor): Promise<Image> {
    const file = await (req as FastifyRequest & { file(): Promise<{ toBuffer(): Promise<Buffer> } | undefined> }).file()
    if (!file) throw new AppError('INVALID_INPUT', { image: 'required' })
    const input = await file.toBuffer().catch(() => { throw new AppError('INVALID_INPUT', { image: 'image_too_large' }) })
    let full: Buffer, small: Buffer, info: { width: number; height: number }
    try { // Decoding and re-encoding proves it is an image and drops location data and anything hidden inside.
      const image = sharp(input, { limitInputPixels: 50_000_000 }).rotate(), meta = await sharp(input).metadata()
      if (!['jpeg', 'png', 'webp', 'heif'].includes(meta.format)) throw new Error('format')
      const big = await image.clone().resize(1400, 1400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true })
      full = big.data; info = big.info; small = await image.clone().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 74 }).toBuffer()
    } catch { throw new AppError('INVALID_INPUT', { image: 'invalid_image' }) }
    const imageId = randomUUID(), key = mediaKey(actor.tenantId, `${imageId}.webp`)
    await this.db.withTenant(actor.tenantId, async (tx) => { if (!(await tx.selectFrom('products').select('id').where('id', '=', productId).executeTakeFirst())) throw new AppError('NOT_FOUND') })
    await this.storage.put(key, full, 'image/webp'); await this.storage.put(mediaKey(actor.tenantId, `${imageId}-s.webp`), small, 'image/webp')
    await this.db.withTenant(actor.tenantId, async (tx) => {
      const { n } = await tx.selectFrom('product_images').select((e) => e.fn.countAll<number>().as('n')).where('product_id', '=', productId).executeTakeFirstOrThrow()
      await tx.insertInto('product_images').values({ id: imageId, tenant_id: actor.tenantId, product_id: productId, object_key: key, bytes: full.length + small.length, width: info.width, height: info.height, sort: n }).execute()
    })
    return { id: imageId, url: imageUrl(actor.tenantId, imageId), thumb: imageUrl(actor.tenantId, imageId, true) }
  }
  @Delete('images/:id') @HttpCode(204) @Tenant('products.edit', 'Remove a photo')
  removeImage(@Param('id', valid(id)) imageId: string, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => { await tx.updateTable('product_images').set({ deleted_at: new Date() }).where('id', '=', imageId).execute() })
  }
  /** Photo addresses contain a random id and hold nothing private, so browsers and CDNs may keep them. */
  @Get('media/:tenant/:file') @Public('A product photo')
  async media(@Param('tenant', valid(id)) tenantId: string, @Param('file') file: string, @Res() reply: FastifyReply): Promise<void> {
    const m = /^([0-9a-f-]{36})(-s)?\.webp$/.exec(file)
    const known = m && await this.db.withTenant(tenantId, (tx) => tx.selectFrom('product_images').select('id').where('id', '=', m[1]!).where('deleted_at', 'is', null).executeTakeFirst())
    const body = known && await this.storage.get(mediaKey(tenantId, file))
    if (!body) throw new AppError('NOT_FOUND')
    await reply.header('content-type', 'image/webp').header('cache-control', 'public, max-age=31536000, immutable').header('content-security-policy', "default-src 'none'").send(body)
  }
}
export async function listCategories(tx: Tx): Promise<Category[]> {
  const rows = await tx.selectFrom('categories as c').select(['id', 'name_ar', 'name_en', 'sort', 'is_visible', sql<number>`(select count(*) from products p where p.category_id = c.id and p.deleted_at is null)`.as('n')]).where('deleted_at', 'is', null).orderBy('sort').orderBy('name_ar').execute()
  return rows.map((c) => ({ id: c.id, nameAr: c.name_ar, nameEn: c.name_en, sort: c.sort, isVisible: c.is_visible, products: c.n }))
}
/** Open Food Facts and Open Beauty Facts. A slow or failed answer just means no suggestion. */
export async function openProductData(code: string, get: typeof fetch = fetch): Promise<BarcodeResult['suggestion']> {
  for (const [source, host] of [['Open Food Facts', 'world.openfoodfacts.org'], ['Open Beauty Facts', 'world.openbeautyfacts.org']] as const) {
    try {
      const r = await get(`https://${host}/api/v2/product/${code}.json?fields=product_name,product_name_ar,brands`, { headers: { 'user-agent': 'Sanad/1.0 (POS barcode lookup)' }, signal: AbortSignal.timeout(2_500), redirect: 'error' })
      const p = r.ok ? ((await r.json()) as { product?: { product_name?: unknown; product_name_ar?: unknown; brands?: unknown } }).product : undefined
      const name = [p?.product_name_ar, p?.product_name].find((n): n is string => typeof n === 'string' && n.trim() !== '')
      if (name) return { name: name.trim().slice(0, 160), brand: typeof p?.brands === 'string' ? p.brands.slice(0, 80) : '', source }
    } catch { /* try the next one */ }
  }
  return null
}
