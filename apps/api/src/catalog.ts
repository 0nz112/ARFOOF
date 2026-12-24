import { Body, Controller, Delete, Get, Injectable, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { cleanCode, codeCandidates, D, detectFormat, effectivePrice, internalBarcode } from '@rufuf/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { Db, emit, nextNumber, pad, Prisma, Tx } from './db';
import { Api, AppError, audit, bad, C, can, Ctx, need, notFound, page, zId, zMoney, zName, zText } from './http';
import { moveStock, variantLabel, warehouseFor } from './stock';
import { parseTable, toCsv, toXlsx } from './excel';

const zPrice = zMoney.nullish();
const zVariant = z.object({
  id: zId.optional(), sku: z.string().trim().max(60).default(''), color: zText(60), colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).or(z.literal('')).default(''), size: zText(60),
  costPrice: zPrice, price: zMoney, wholesalePrice: zPrice, salePrice: zPrice, isActive: z.boolean().default(true),
  barcodes: z.array(z.string().max(80)).max(20).default([]), generateBarcode: z.boolean().default(false), openingQty: zMoney.default(0),
});
export const zProduct = z.object({
  nameAr: zName, nameEn: zText(200), slug: z.string().trim().max(200).default(''), shortDesc: zText(500), description: zText(10000),
  categoryId: zId.nullish(), brandId: zId.nullish(), brandName: z.string().trim().max(100).optional(), supplierId: zId.nullish(),
  status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']).default('ACTIVE'), isOnline: z.boolean().default(false), isFeatured: z.boolean().default(false),
  unit: z.string().trim().min(1).max(30).default('قطعة'), minStock: zMoney.default(0), trackExpiry: z.boolean().default(false), openingExpiry: z.coerce.date().nullish(),
  weightGrams: zPrice, dimensions: zText(100), seoTitle: zText(200), seoDescription: zText(400),
  images: z.array(zId).max(12).default([]), variants: z.array(zVariant).min(1).max(100), warehouseId: zId.nullish(),
});
export type ProductInput = z.infer<typeof zProduct>;
const zCategory = z.object({ nameAr: zName, nameEn: zText(200), parentId: zId.nullish(), sort: z.coerce.number().int().default(0), imageId: zId.nullish() });

export const slugify = (s: string) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'item';

export const productInclude = {
  category: true, brand: true, images: { orderBy: { sort: 'asc' } },
  variants: { orderBy: [{ sort: 'asc' }, { id: 'asc' }], include: { barcodes: { orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }] }, inventory: true } },
} satisfies Prisma.ProductInclude;
type Full = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

@Injectable()
export class CatalogService {
  shape(p: Full, showCost: boolean) {
    const variants = p.variants.map((v) => {
      const onHand = v.inventory.reduce((s, i) => s.plus(D(i.onHand)), D(0)), reserved = v.inventory.reduce((s, i) => s.plus(D(i.reserved)), D(0));
      return {
        id: v.id, sku: v.sku, color: v.color, colorHex: v.colorHex, size: v.size, label: variantLabel(v), price: v.price, salePrice: v.salePrice, wholesalePrice: v.wholesalePrice,
        ...(showCost ? { costPrice: v.costPrice } : {}), effectivePrice: effectivePrice(v), isActive: v.isActive, barcodes: v.barcodes.map((b) => ({ code: b.code, format: b.format, isInternal: b.isInternal })),
        onHand, reserved, available: onHand.minus(reserved), stock: v.inventory.map((i) => ({ warehouseId: i.warehouseId, onHand: i.onHand, reserved: i.reserved })),
      };
    });
    const { variants: _v, images, ...rest } = p;
    return { ...rest, images: images.map((i) => i.assetId), variants, available: variants.reduce((s, v) => s.plus(v.available), D(0)) };
  }

  async searchIds(tx: Tx, q: string): Promise<string[]> {
    const codes = codeCandidates(q);
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM "Product" p, (SELECT ar_norm(${q}) AS q) n
      WHERE ar_norm(p."nameAr" || ' ' || p."nameEn" || ' ' || p."shortDesc") LIKE '%' || n.q || '%'
         OR (length(n.q) >= 3 AND word_similarity(n.q, ar_norm(p."nameAr" || ' ' || p."nameEn")) > 0.45)
         OR (SELECT bool_and(ar_norm(p."nameAr" || ' ' || p."nameEn" || ' ' || p."shortDesc") LIKE '%' || w || '%') FROM regexp_split_to_table(n.q, '\\s+') w)
         OR EXISTS (SELECT 1 FROM "Brand" b WHERE b.id = p."brandId" AND ar_norm(b.name) LIKE '%' || n.q || '%')
         OR EXISTS (SELECT 1 FROM "ProductVariant" v LEFT JOIN "Barcode" b ON b."variantId" = v.id WHERE v."productId" = p.id AND (v.sku ILIKE '%' || ${q} || '%' OR b.code = ANY(${codes}) OR b.code LIKE ${codes[0]} || '%'))
      ORDER BY (ar_norm(p."nameAr") LIKE n.q || '%') DESC, word_similarity(n.q, ar_norm(p."nameAr" || ' ' || p."nameEn")) DESC, p."soldCount" DESC LIMIT 300`;
    return rows.map((r) => r.id);
  }
  async categoryTreeIds(tx: Tx, id: string): Promise<string[]> {
    const all = await tx.category.findMany({ select: { id: true, parentId: true } });
    const out = [id]; for (let i = 0; i < out.length; i++) out.push(...all.filter((c) => c.parentId === out[i]).map((c) => c.id));
    return out;
  }

  /** يحوّل القيم المرسلة إلى مراجع تخص هذا المتجر فقط */
  private async refs(tx: Tx, d: ProductInput) {
    const ok = async (id: string | null | undefined, m: any) => { if (id && !(await m.findUnique({ where: { id } }))) throw notFound(); return id || null; };
    let brandId = await ok(d.brandId, tx.brand);
    if (!brandId && d.brandName) brandId = (await tx.brand.findFirst({ where: { name: d.brandName } }))?.id ?? (await tx.brand.create({ data: { name: d.brandName } })).id;
    if (d.images.length && (await tx.fileAsset.count({ where: { id: { in: d.images } } })) !== new Set(d.images).size) throw notFound('صورة غير موجودة', 'Image not found');
    return { categoryId: await ok(d.categoryId, tx.category), brandId, supplierId: await ok(d.supplierId, tx.supplier) };
  }
  private async uniqueSlug(tx: Tx, base: string, self?: string) {
    for (let i = 0; ; i++) { const s = i ? `${base}-${i + 1}` : base; const f = await tx.product.findFirst({ where: { slug: s } }); if (!f || f.id === self) return s; }
  }
  async setBarcodes(tx: Tx, variantId: string, raw: string[], generate: boolean) {
    const codes = [...new Set(raw.map(cleanCode).filter(Boolean))];
    for (const code of codes) {
      const used = await tx.barcode.findFirst({ where: { code: { in: codeCandidates(code) }, variantId: { not: variantId } }, include: { variant: { include: { product: true } } } });
      if (used) throw new AppError('BARCODE_TAKEN', 409, `الباركود ${code} مسجل على المنتج «${used.variant.product.nameAr}»`, `Barcode ${code} already belongs to “${used.variant.product.nameEn || used.variant.product.nameAr}”`, { code, productId: used.variant.productId });
    }
    const existing = await tx.barcode.findMany({ where: { variantId } });
    if (generate && !codes.length) { let c: string; do c = internalBarcode(await nextNumber(tx, 'barcode')); while (await tx.barcode.findFirst({ where: { code: c } })); codes.push(c); }
    await tx.barcode.deleteMany({ where: { variantId, code: { notIn: codes } } });
    for (const [i, code] of codes.entries()) {
      const isInternal = /^20\d{8}$/.test(code), old = existing.find((e) => e.code === code);
      if (old) await tx.barcode.update({ where: { id: old.id }, data: { isPrimary: i === 0 } });
      else await tx.barcode.create({ data: { variantId, code, format: detectFormat(code), isInternal, isPrimary: i === 0 } });
    }
  }

  async save(tx: Tx, c: Ctx, d: ProductInput, id?: string, isDemo = false) {
    const r = await this.refs(tx, d);
    const old = id ? await tx.product.findUnique({ where: { id }, include: { variants: true } }) : null;
    if (id && !old) throw notFound('المنتج غير موجود', 'Product not found');
    const slug = await this.uniqueSlug(tx, slugify(d.slug || old?.slug || d.nameEn || d.nameAr), id);
    const data = { nameAr: d.nameAr, nameEn: d.nameEn, slug, shortDesc: d.shortDesc, description: d.description, ...r, status: d.status, isOnline: d.isOnline, isFeatured: d.isFeatured, unit: d.unit, minStock: d.minStock, trackExpiry: d.trackExpiry, weightGrams: d.weightGrams ?? null, dimensions: d.dimensions, seoTitle: d.seoTitle, seoDescription: d.seoDescription };
    const p = id ? await tx.product.update({ where: { id }, data }) : await tx.product.create({ data: { ...data, isDemo } });
    await tx.productImage.deleteMany({ where: { productId: p.id } });
    if (d.images.length) await tx.productImage.createMany({ data: d.images.map((assetId, sort) => ({ productId: p.id, assetId, sort })) });

    const keep: string[] = [], opening: { variantId: string; qty: number; cost: number }[] = [], changes: object[] = [];
    let base = '';
    for (const [sort, v] of d.variants.entries()) {
      if (v.salePrice && v.salePrice >= v.price) throw bad('SALE_PRICE', 'سعر التخفيض يجب أن يكون أقل من سعر البيع', 'Discounted price must be lower than the regular price');
      const prev = v.id ? old?.variants.find((x) => x.id === v.id) : undefined;
      if (v.id && !prev) throw notFound();
      const prices = { price: String(v.price), wholesalePrice: v.wholesalePrice ? String(v.wholesalePrice) : null, salePrice: v.salePrice ? String(v.salePrice) : null };
      const same = (a: any, b: any) => D(a).eq(D(b));
      if (prev && !(same(prev.price, v.price) && same(prev.salePrice, v.salePrice) && same(prev.wholesalePrice, v.wholesalePrice))) { need(c, 'products.price'); changes.push({ sku: prev.sku, from: { price: prev.price, sale: prev.salePrice, wholesale: prev.wholesalePrice }, to: prices }); }
      const costPrice = can(c, 'products.cost') && v.costPrice != null ? String(v.costPrice) : undefined;
      if (prev && costPrice && !same(prev.costPrice, costPrice)) changes.push({ sku: prev.sku, cost: { from: prev.costPrice, to: costPrice } });
      let sku = v.sku || prev?.sku || '';
      if (!sku) { base ||= 'P' + pad(await nextNumber(tx, 'sku')); sku = d.variants.length > 1 ? `${base}-${sort + 1}` : base; }
      const vd = { sku, color: v.color, colorHex: v.colorHex, size: v.size, isActive: v.isActive, sort, ...prices, ...(costPrice ? { costPrice } : {}) };
      const saved = prev ? await tx.productVariant.update({ where: { id: prev.id }, data: vd }) : await tx.productVariant.create({ data: { ...vd, productId: p.id } });
      keep.push(saved.id);
      await this.setBarcodes(tx, saved.id, v.barcodes, v.generateBarcode);
      if (!prev && v.openingQty > 0) opening.push({ variantId: saved.id, qty: v.openingQty, cost: Number(costPrice ?? 0) });
    }
    for (const gone of old?.variants.filter((v) => !keep.includes(v.id)) ?? []) {
      // نسخة لها حركات تبقى معطلة كي لا ينكسر السجل
      if (await tx.stockMovement.count({ where: { variantId: gone.id } })) await tx.productVariant.update({ where: { id: gone.id }, data: { isActive: false } });
      else await tx.productVariant.delete({ where: { id: gone.id } });
    }
    if (opening.length) {
      const w = await warehouseFor(tx, c, d.warehouseId);
      await moveStock(tx, c, opening.map((o) => ({ warehouseId: w.id, variantId: o.variantId, type: 'OPENING', qty: o.qty, unitCost: o.cost, reason: 'رصيد افتتاحي عند إضافة المنتج', refType: 'product', refId: p.id, expiresAt: d.openingExpiry ?? null })));
    }
    if (!isDemo) await audit(tx, c, id ? 'product.update' : 'product.create', 'product', p.id, { name: d.nameAr, changes });
    await emit(tx, c.orgId, 'catalog', { productId: p.id, variantIds: keep });
    return this.get(tx, c, p.id);
  }
  async get(tx: Tx, c: Ctx, id: string) {
    const p = await tx.product.findUnique({ where: { id }, include: productInclude });
    if (!p) throw notFound('المنتج غير موجود', 'Product not found');
    return this.shape(p, can(c, 'products.cost'));
  }
}

const COLS: [string, string][] = [['nameAr', 'الاسم'], ['nameEn', 'الاسم بالإنجليزية'], ['barcode', 'الباركود'], ['sku', 'SKU'], ['category', 'القسم'], ['brand', 'العلامة التجارية'], ['color', 'اللون'], ['size', 'الحجم'], ['cost', 'سعر الشراء'], ['price', 'سعر البيع'], ['wholesale', 'سعر الجملة'], ['sale', 'سعر التخفيض'], ['qty', 'الكمية'], ['minStock', 'الحد الأدنى'], ['online', 'في المتجر الإلكتروني'], ['shortDesc', 'وصف مختصر']];

@Controller()
export class CatalogController {
  constructor(private db: Db, private svc: CatalogService) {}

  @Api('products.view', 'قائمة المنتجات. q, category, brand, status, online, stock=low|out, page, size') @Get('products')
  list(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const where: Prisma.ProductWhereInput = { status: q.status ? q.status : { not: 'ARCHIVED' } };
      let order: string[] | null = null;
      if (q.q) { order = await this.svc.searchIds(tx, String(q.q)); where.id = { in: order }; }
      if (q.category) where.categoryId = { in: await this.svc.categoryTreeIds(tx, String(q.category)) };
      if (q.brand) where.brandId = String(q.brand);
      if (q.online) where.isOnline = q.online === '1';
      if (q.stock) {
        const ids = await tx.$queryRaw<{ id: string }[]>`SELECT p.id FROM "Product" p JOIN "ProductVariant" v ON v."productId" = p.id AND v."isActive" LEFT JOIN "Inventory" i ON i."variantId" = v.id GROUP BY p.id
          HAVING CASE WHEN ${q.stock === 'out'} THEN coalesce(sum(i."onHand" - i.reserved), 0) <= 0 ELSE coalesce(sum(i."onHand" - i.reserved), 0) <= p."minStock" END`;
        const set = new Set(ids.map((x) => x.id));
        where.id = { in: order ? order.filter((x) => set.has(x)) : [...set] };
      }
      const pg = page(q);
      const total = await tx.product.count({ where });
      const rank = order ? new Map(order.map((x, i) => [x, i])) : null;
      let ids: string[] | null = null;
      if (rank) ids = (await tx.product.findMany({ where, select: { id: true } })).map((x) => x.id).sort((a, b) => rank.get(a)! - rank.get(b)!).slice(pg.skip, pg.skip + pg.take);
      const rows = await tx.product.findMany({ where: ids ? { id: { in: ids } } : where, include: productInclude, ...(ids ? {} : { ...pg, orderBy: { createdAt: 'desc' } }) });
      if (rank) rows.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
      return { total, items: rows.map((p) => this.svc.shape(p, can(c, 'products.cost'))) };
    });
  }

  @Api('products.view', 'البحث عن نسخة منتج بالباركود') @Get('products/lookup')
  lookup(@C() c: Ctx, @Query('code') code = '') {
    return this.db.tenant(c.orgId, async (tx) => {
      const b = await tx.barcode.findFirst({ where: { code: { in: codeCandidates(code) } }, include: { variant: true } })
        ?? await tx.productVariant.findFirst({ where: { sku: code.trim() } }).then((v) => (v ? { variantId: v.id, variant: v } : null));
      if (!b) throw new AppError('BARCODE_UNKNOWN', 404, 'هذا الباركود غير مسجل', 'This barcode is not registered', { code: cleanCode(code) });
      return { variantId: b.variantId, product: await this.svc.get(tx, c, b.variant.productId) };
    });
  }

  @Api('reports.export', 'تصدير المنتجات. format=xlsx|csv') @Get('products/export')
  async export(@C() c: Ctx, @Query('format') format = 'xlsx', @Res() res: Response) {
    const rows = await this.db.tenant(c.orgId, async (tx) => {
      const ps = await tx.product.findMany({ where: { status: { not: 'ARCHIVED' } }, include: productInclude, orderBy: { createdAt: 'asc' } });
      return ps.flatMap((p) => p.variants.filter((v) => v.isActive).map((v) => [p.nameAr, p.nameEn, v.barcodes.map((b) => b.code).join(' | '), v.sku, p.category?.nameAr ?? '', p.brand?.name ?? '', v.color, v.size,
        can(c, 'products.cost') ? v.costPrice.toNumber() : '', v.price.toNumber(), v.wholesalePrice?.toNumber() ?? '', v.salePrice?.toNumber() ?? '', v.inventory.reduce((s, i) => s + i.onHand.toNumber(), 0), p.minStock.toNumber(), p.isOnline ? 'نعم' : 'لا', p.shortDesc]));
    });
    const head = COLS.map((x) => x[1]);
    if (format === 'csv') return res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="products.csv"' }).send(toCsv(head, rows));
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="products.xlsx"' }).send(await toXlsx([{ name: 'المنتجات', head, rows }]));
  }

  @Api('products.create', 'استيراد منتجات من Excel أو CSV (multipart: file). dryRun=1 للفحص فقط') @Post('products/import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  async import(@C() c: Ctx, @UploadedFile() file: Express.Multer.File | undefined, @Query('dryRun') dry?: string) {
    if (!file) throw bad('NO_FILE', 'اختر ملفاً', 'Choose a file');
    const table = await parseTable(file.buffer, file.originalname);
    const head = (table[0] ?? []).map((h) => String(h ?? '').trim());
    const col = Object.fromEntries(COLS.map(([k, ar]) => [k, head.findIndex((h) => h === ar || h.toLowerCase() === k.toLowerCase())]));
    if (col.nameAr < 0 || col.price < 0) throw bad('IMPORT_HEAD', 'الملف يحتاج على الأقل عمودي «الاسم» و«سعر البيع»', 'The file needs at least the “الاسم” and “سعر البيع” columns');
    const errors: { row: number; ar: string; en: string }[] = []; let created = 0, updated = 0;
    const DRY = Symbol('dry');
    try {
      await this.db.tenant(c.orgId, async (tx) => {
        const w = await warehouseFor(tx, c);
        for (let i = 1; i < table.length; i++) {
          const get = (k: string) => (col[k] >= 0 ? String(table[i][col[k]] ?? '').trim() : '');
          const num = (k: string) => { const s = get(k).replace(/[,٬\s]/g, '').replace(/[٠-٩]/g, (x) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(x))); return s === '' ? null : Number(s); };
          if (!table[i].some((x) => x != null && String(x).trim())) continue;
          const nums = { cost: num('cost'), price: num('price'), wholesale: num('wholesale'), sale: num('sale'), qty: num('qty'), minStock: num('minStock') };
          if (!get('nameAr')) { errors.push({ row: i + 1, ar: 'الاسم فارغ', en: 'Name is empty' }); continue; }
          if (nums.price == null || Object.values(nums).some((n) => n != null && !(n >= 0))) { errors.push({ row: i + 1, ar: 'قيمة رقمية غير صالحة', en: 'Invalid number' }); continue; }
          const codes = get('barcode').split(/[|,;]/).map(cleanCode).filter(Boolean);
          const found = codes.length ? await tx.barcode.findFirst({ where: { code: { in: codes.flatMap(codeCandidates) } } }) : null;
          const v = found ? await tx.productVariant.findUnique({ where: { id: found.variantId } }) : get('sku') ? await tx.productVariant.findFirst({ where: { sku: get('sku') } }) : null;
          const online = /^(نعم|1|yes|true)$/i.test(get('online'));
          await tx.$executeRawUnsafe('SAVEPOINT r');
          try {
            if (v) {
              need(c, 'products.edit'); need(c, 'products.price');
              await tx.productVariant.update({ where: { id: v.id }, data: { price: String(nums.price), ...(nums.wholesale != null ? { wholesalePrice: String(nums.wholesale) } : {}), salePrice: nums.sale ? String(nums.sale) : null, ...(nums.cost != null && can(c, 'products.cost') ? { costPrice: String(nums.cost) } : {}) } });
              await tx.product.update({ where: { id: v.productId }, data: { nameAr: get('nameAr'), ...(get('nameEn') ? { nameEn: get('nameEn') } : {}), ...(col.online >= 0 ? { isOnline: online } : {}), ...(nums.minStock != null ? { minStock: nums.minStock } : {}) } });
              if (nums.qty != null && can(c, 'inventory.manage')) {
                const cur = await tx.inventory.findMany({ where: { variantId: v.id } });
                const diff = D(nums.qty).minus(cur.reduce((s, x) => s.plus(D(x.onHand)), D(0)));
                if (!diff.isZero()) await moveStock(tx, c, [{ warehouseId: w.id, variantId: v.id, type: 'ADJUSTMENT', qty: diff.toString(), unitCost: v.costPrice.toString(), reason: 'استيراد من ملف' }]);
              }
              updated++;
            } else {
              const cat = get('category') ? (await tx.category.findFirst({ where: { nameAr: get('category') } })) ?? (await tx.category.create({ data: { nameAr: get('category'), slug: await catSlug(tx, get('category')) } })) : null;
              await this.svc.save(tx, c, zProduct.parse({ nameAr: get('nameAr'), nameEn: get('nameEn'), shortDesc: get('shortDesc'), categoryId: cat?.id, brandName: get('brand') || undefined, isOnline: online, minStock: nums.minStock ?? 0,
                variants: [{ sku: get('sku'), color: get('color'), size: get('size'), costPrice: nums.cost, price: nums.price, wholesalePrice: nums.wholesale, salePrice: nums.sale || null, barcodes: codes, generateBarcode: !codes.length, openingQty: nums.qty ?? 0 }] }));
              created++;
            }
            await tx.$executeRawUnsafe('RELEASE SAVEPOINT r');
          } catch (e: any) {
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT r');
            if (e instanceof AppError && e.code === 'FORBIDDEN') throw e;
            errors.push({ row: i + 1, ar: e.ar ?? 'تعذر استيراد السطر', en: e.en ?? 'Could not import row' });
          }
        }
        if (dry) throw DRY;
        await audit(tx, c, 'product.import', 'product', '', { created, updated, errors: errors.length, file: file.originalname });
        await emit(tx, c.orgId, 'catalog', {});
      });
    } catch (e) { if (e !== DRY) throw e; }
    return { created, updated, errors, dryRun: !!dry };
  }

  @Api('products.view', 'منتج واحد') @Get('products/:id')
  one(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, (tx) => this.svc.get(tx, c, id)); }

  @Api('products.create', 'إضافة منتج، ويظهر في المتجر فوراً إذا كان isOnline', zProduct) @Post('products')
  create(@C() c: Ctx, @Body() d: ProductInput) { return this.db.tenant(c.orgId, (tx) => this.svc.save(tx, c, d)); }

  @Api(['products.edit', 'products.price'], 'تعديل منتج', zProduct) @Put('products/:id')
  update(@C() c: Ctx, @Param('id') id: string, @Body() d: ProductInput) { return this.db.tenant(c.orgId, (tx) => this.svc.save(tx, c, d, id)); }

  @Api('products.delete', 'حذف منتج، أو أرشفته إن كانت له حركات سابقة') @Delete('products/:id')
  remove(@C() c: Ctx, @Param('id') id: string) {
    return this.db.tenant(c.orgId, async (tx) => {
      const p = await tx.product.findUnique({ where: { id }, include: { variants: true } });
      if (!p) throw notFound();
      const ids = p.variants.map((v) => v.id);
      const used = await tx.stockMovement.count({ where: { variantId: { in: ids } } });
      if (used) await tx.product.update({ where: { id }, data: { status: 'ARCHIVED', isOnline: false } }); else await tx.product.delete({ where: { id } });
      await audit(tx, c, used ? 'product.archive' : 'product.delete', 'product', id, { name: p.nameAr });
      await emit(tx, c.orgId, 'catalog', { productId: id });
      return { archived: !!used };
    });
  }

  @Api(['products.edit', 'products.price'], 'تعديل جماعي للأسعار أو الحالة أو النشر أو القسم', z.object({
    ids: z.array(zId).min(1).max(500),
    price: z.object({ field: z.enum(['price', 'salePrice', 'wholesalePrice']), mode: z.enum(['set', 'percent', 'amount']), value: z.coerce.number().min(-1e12).max(1e12), roundTo: zMoney.default(0) }).optional(),
    clearSale: z.boolean().optional(), isOnline: z.boolean().optional(), status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']).optional(), categoryId: zId.optional(),
  })) @Post('products/bulk')
  bulk(@C() c: Ctx, @Body() d: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const vs = await tx.productVariant.findMany({ where: { productId: { in: d.ids } } });
      if (d.price || d.clearSale) need(c, 'products.price');
      if (d.isOnline !== undefined || d.status || d.categoryId) need(c, 'products.edit');
      if (d.price) for (const v of vs) {
        const base = d.price.field === 'price' ? D(v.price) : D(v[d.price.field as 'salePrice'] ?? v.price);
        let n = d.price.mode === 'set' ? D(d.price.value) : d.price.mode === 'percent' ? base.mul(D(100).plus(d.price.value)).div(100) : base.plus(d.price.value);
        if (d.price.roundTo > 0) n = n.div(d.price.roundTo).toDecimalPlaces(0).mul(d.price.roundTo);
        n = n.toDecimalPlaces(2);
        if (n.lt(0)) throw bad('NEGATIVE_PRICE', 'السعر الناتج سالب', 'Resulting price is negative');
        if (d.price.field === 'salePrice' && n.gte(D(v.price))) throw bad('SALE_PRICE', 'سعر التخفيض يجب أن يكون أقل من سعر البيع', 'Discounted price must be lower than the regular price');
        await tx.productVariant.update({ where: { id: v.id }, data: { [d.price.field]: n.toString() } });
      }
      if (d.clearSale) await tx.productVariant.updateMany({ where: { productId: { in: d.ids } }, data: { salePrice: null } });
      if (d.categoryId && !(await tx.category.findUnique({ where: { id: d.categoryId } }))) throw notFound();
      const pd = { ...(d.isOnline !== undefined ? { isOnline: d.isOnline } : {}), ...(d.status ? { status: d.status } : {}), ...(d.categoryId ? { categoryId: d.categoryId } : {}) };
      await tx.product.updateMany({ where: { id: { in: d.ids } }, data: { ...pd, updatedAt: new Date() } });
      await audit(tx, c, 'product.bulk', 'product', '', { count: d.ids.length, ...d, ids: undefined });
      await emit(tx, c.orgId, 'catalog', {});
      return { products: d.ids.length, variants: vs.length };
    });
  }

  @Api(['products.edit', 'products.create'], 'توليد باركود داخلي Code 128 لنسخة بلا باركود') @Post('variants/:id/barcode')
  genBarcode(@C() c: Ctx, @Param('id') id: string) {
    return this.db.tenant(c.orgId, async (tx) => {
      const v = await tx.productVariant.findUnique({ where: { id }, include: { barcodes: true } });
      if (!v) throw notFound();
      if (!v.barcodes.length) await this.svc.setBarcodes(tx, id, [], true);
      await emit(tx, c.orgId, 'catalog', { variantIds: [id] });
      return tx.barcode.findFirst({ where: { variantId: id }, orderBy: { isPrimary: 'desc' } });
    });
  }

  @Api('auth', 'الأقسام') @Get('categories')
  cats(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => tx.category.findMany({ orderBy: [{ sort: 'asc' }, { nameAr: 'asc' }], include: { _count: { select: { products: true } } } })); }
  @Api(['products.edit', 'products.create'], 'إضافة قسم', zCategory) @Post('categories')
  addCat(@C() c: Ctx, @Body() d: z.infer<typeof zCategory>) {
    return this.db.tenant(c.orgId, async (tx) => {
      if (d.parentId && !(await tx.category.findUnique({ where: { id: d.parentId } }))) throw notFound();
      const r = await tx.category.create({ data: { ...d, parentId: d.parentId || null, imageId: d.imageId || null, slug: await catSlug(tx, d.nameEn || d.nameAr) } });
      await emit(tx, c.orgId, 'catalog', {}); return r;
    });
  }
  @Api('products.edit', 'تعديل قسم', zCategory) @Put('categories/:id')
  setCat(@C() c: Ctx, @Param('id') id: string, @Body() d: z.infer<typeof zCategory>) {
    return this.db.tenant(c.orgId, async (tx) => {
      if (d.parentId) { if (!(await tx.category.findUnique({ where: { id: d.parentId } }))) throw notFound(); if ((await this.svc.categoryTreeIds(tx, id)).includes(d.parentId)) throw bad('CATEGORY_LOOP', 'لا يمكن وضع القسم داخل نفسه', 'A category cannot be inside itself'); }
      const r = await tx.category.update({ where: { id }, data: { ...d, parentId: d.parentId || null, imageId: d.imageId || null } });
      await emit(tx, c.orgId, 'catalog', {}); return r;
    });
  }
  @Api('products.delete', 'حذف قسم') @Delete('categories/:id')
  delCat(@C() c: Ctx, @Param('id') id: string) {
    return this.db.tenant(c.orgId, async (tx) => {
      if (await tx.category.count({ where: { parentId: id } })) throw bad('HAS_CHILDREN', 'انقل الأقسام الفرعية أو احذفها أولاً', 'Move or delete its subcategories first');
      await tx.category.delete({ where: { id } }); await emit(tx, c.orgId, 'catalog', {}); return { ok: true };
    });
  }
  @Api('auth', 'العلامات التجارية') @Get('brands')
  brands(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => tx.brand.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { products: true } } } })); }
  @Api(['products.edit', 'products.create'], 'إضافة علامة تجارية', z.object({ name: zName })) @Post('brands')
  addBrand(@C() c: Ctx, @Body() d: { name: string }) { return this.db.tenant(c.orgId, (tx) => tx.brand.create({ data: d })); }
  @Api('products.delete', 'حذف علامة تجارية') @Delete('brands/:id')
  delBrand(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, (tx) => tx.brand.delete({ where: { id } })); }
}
export async function catSlug(tx: Tx, name: string) { const b = slugify(name); for (let i = 0; ; i++) { const s = i ? `${b}-${i + 1}` : b; if (!(await tx.category.findFirst({ where: { slug: s } }))) return s; } }
