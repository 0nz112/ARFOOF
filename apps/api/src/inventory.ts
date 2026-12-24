import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { D } from '@rufuf/shared';
import { z } from 'zod';
import { Db, nextNumber, pad, Prisma } from './db';
import { Api, audit, bad, C, can, Ctx, notFound, page, zId, zMoney, zText } from './http';
import { itemName, moveStock, warehouseFor } from './stock';

const zAdjust = z.object({
  warehouseId: zId.nullish(), type: z.enum(['ADJUSTMENT', 'DAMAGE', 'LOSS', 'OPENING']), reason: z.string().trim().min(2).max(300),
  items: z.array(z.object({ variantId: zId, qty: z.coerce.number().min(-1e9).max(1e9), mode: z.enum(['delta', 'set']).default('delta'), expiresAt: z.coerce.date().nullish(), batchNo: zText(60) })).min(1).max(1000),
});
const zTransfer = z.object({ fromId: zId, toId: zId, note: zText(300), items: z.array(z.object({ variantId: zId, qty: z.coerce.number().positive() })).min(1).max(500) });

@Controller('inventory')
export class InventoryController {
  constructor(private db: Db) {}

  @Api('inventory.view', 'أرصدة المخزون: فعلي ومحجوز ومتاح. warehouse, q, filter=low|out|expiring') @Get()
  list(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const pg = page(q), wh = q.warehouse || null, s = q.q ? `%${q.q}%` : null, f = q.filter || '';
      const rows = await tx.$queryRaw<any[]>`
        SELECT v.id AS "variantId", p.id AS "productId", p."nameAr", p."nameEn", v.color, v.size, v.sku, p.unit, p."minStock"::float, v."costPrice"::float AS cost, v.price::float,
          (SELECT code FROM "Barcode" b WHERE b."variantId" = v.id ORDER BY "isPrimary" DESC LIMIT 1) AS barcode,
          (SELECT "assetId" FROM "ProductImage" im WHERE im."productId" = p.id ORDER BY sort LIMIT 1) AS image,
          coalesce(sum(i."onHand"), 0)::float AS "onHand", coalesce(sum(i.reserved), 0)::float AS reserved, coalesce(sum(i."onHand" - i.reserved), 0)::float AS available, count(*) OVER()::int AS total
        FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId" LEFT JOIN "Inventory" i ON i."variantId" = v.id AND (${wh}::text IS NULL OR i."warehouseId" = ${wh})
        WHERE p.status <> 'ARCHIVED' AND v."isActive" AND (${s}::text IS NULL OR ar_norm(p."nameAr" || ' ' || p."nameEn") LIKE '%' || ar_norm(${q.q ?? ''}) || '%' OR v.sku ILIKE ${s} OR EXISTS (SELECT 1 FROM "Barcode" b WHERE b."variantId" = v.id AND b.code LIKE ${s}))
        GROUP BY v.id, p.id HAVING CASE ${f} WHEN 'out' THEN coalesce(sum(i."onHand" - i.reserved), 0) <= 0 WHEN 'low' THEN coalesce(sum(i."onHand" - i.reserved), 0) <= p."minStock" ELSE true END
        ORDER BY p."nameAr", v.sort LIMIT ${pg.take} OFFSET ${pg.skip}`;
      const total = rows[0]?.total ?? 0;
      return { total, items: rows.map(({ total: _t, cost, ...r }) => (can(c, 'products.cost') ? { ...r, cost, value: D(cost).mul(Math.max(0, r.onHand)) } : r)) };
    });
  }

  @Api('inventory.view', 'ملخص: القيمة والتنبيهات والصلاحية') @Get('summary')
  summary(@C() c: Ctx) {
    return this.db.tenant(c.orgId, async (tx) => {
      const [v] = await tx.$queryRaw<any[]>`SELECT coalesce(sum(greatest(i."onHand", 0) * v."costPrice"), 0)::float AS cost, coalesce(sum(greatest(i."onHand", 0) * v.price), 0)::float AS retail, coalesce(sum(i."onHand"), 0)::float AS units, coalesce(sum(i.reserved), 0)::float AS reserved, count(*) FILTER (WHERE i."onHand" < 0)::int AS negative FROM "Inventory" i JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId" WHERE p.status <> 'ARCHIVED'`;
      const [l] = await tx.$queryRaw<any[]>`SELECT count(*) FILTER (WHERE a <= 0)::int AS out, count(*) FILTER (WHERE a > 0 AND a <= m)::int AS low FROM (SELECT coalesce(sum(i."onHand" - i.reserved), 0) AS a, max(p."minStock") AS m FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId" LEFT JOIN "Inventory" i ON i."variantId" = v.id WHERE p.status = 'ACTIVE' AND v."isActive" GROUP BY v.id) t`;
      const expiring = await tx.$queryRaw<any[]>`SELECT b.id, b."batchNo", b."expiresAt", b.qty::float, p."nameAr", p.id AS "productId", v.color, v.size, v.sku FROM "StockBatch" b JOIN "ProductVariant" v ON v.id = b."variantId" JOIN "Product" p ON p.id = v."productId" WHERE b.qty > 0 AND b."expiresAt" <= now() + interval '45 days' ORDER BY b."expiresAt" LIMIT 100`;
      return { units: v.units, reserved: v.reserved, negative: v.negative, retailValue: v.retail, ...(can(c, 'products.cost') ? { costValue: v.cost } : {}), low: l.low, out: l.out, expiring };
    });
  }

  @Api('inventory.view', 'سجل حركات المخزون. variant, type, warehouse, from, to') @Get('movements')
  movements(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const where: Prisma.StockMovementWhereInput = { ...(q.variant ? { variantId: q.variant } : {}), ...(q.type ? { type: q.type } : {}), ...(q.warehouse ? { warehouseId: q.warehouse } : {}), ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(new Date(q.to).getTime() + 864e5) } : {}) } } : {}) };
      const total = await tx.stockMovement.count({ where });
      const rows = await tx.stockMovement.findMany({ where, orderBy: { id: 'desc' }, ...page(q) });
      const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: rows.map((r) => r.variantId) } }, include: { product: true } })).map((v) => [v.id, v]));
      const us = new Map((await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId!).filter(Boolean) } } })).map((u) => [u.id, u.name]));
      const ws = new Map((await tx.warehouse.findMany()).map((w) => [w.id, w.name]));
      return { total, items: rows.map(({ unitCost, ...r }) => { const v = vs.get(r.variantId); return { ...r, ...(can(c, 'products.cost') ? { unitCost } : {}), name: v ? itemName(v.product, v) : '', sku: v?.sku ?? '', user: r.userId ? us.get(r.userId) ?? '' : '', warehouse: ws.get(r.warehouseId) ?? '' }; }) };
    });
  }

  @Api('inventory.manage', 'إدخال أو إخراج أو تسوية أو تالف أو مفقود، لصنف أو لمجموعة', zAdjust) @Post('adjust')
  adjust(@C() c: Ctx, @Body() d: z.infer<typeof zAdjust>) {
    return this.db.tenant(c.orgId, async (tx) => {
      const w = await warehouseFor(tx, c, d.warehouseId);
      const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: d.items.map((i) => i.variantId) } } })).map((v) => [v.id, v]));
      const inv = new Map((await tx.inventory.findMany({ where: { warehouseId: w.id, variantId: { in: [...vs.keys()] } } })).map((i) => [i.variantId, i]));
      const moves = d.items.map((i) => {
        const v = vs.get(i.variantId); if (!v) throw notFound('المنتج غير موجود', 'Product not found');
        let qty = i.mode === 'set' ? D(i.qty).minus(D(inv.get(i.variantId)?.onHand)) : D(i.qty);
        if (d.type === 'DAMAGE' || d.type === 'LOSS') qty = qty.abs().neg();
        return { warehouseId: w.id, variantId: i.variantId, type: d.type, qty: qty.toString(), unitCost: v.costPrice.toString(), reason: d.reason, refType: 'adjustment', expiresAt: i.expiresAt, batchNo: i.batchNo };
      }).filter((m) => m.qty !== '0');
      const r = await moveStock(tx, c, moves);
      await audit(tx, c, 'stock.adjust', 'inventory', w.id, { type: d.type, reason: d.reason, items: moves.map((m) => ({ sku: vs.get(m.variantId)!.sku, qty: m.qty })) });
      return { changed: r.length, balances: r };
    });
  }

  @Api('inventory.manage', 'نقل بين المخازن والفروع', zTransfer) @Post('transfers')
  transfer(@C() c: Ctx, @Body() d: z.infer<typeof zTransfer>) {
    return this.db.tenant(c.orgId, async (tx) => {
      if (d.fromId === d.toId) throw bad('SAME_WAREHOUSE', 'اختر مخزنين مختلفين', 'Choose two different warehouses');
      const from = await warehouseFor(tx, c, d.fromId), to = await warehouseFor(tx, c, d.toId);
      const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: d.items.map((i) => i.variantId) } } })).map((v) => [v.id, v]));
      if (vs.size !== new Set(d.items.map((i) => i.variantId)).size) throw notFound('المنتج غير موجود', 'Product not found');
      const t = await tx.stockTransfer.create({ data: { number: 'TR-' + pad(await nextNumber(tx, 'transfer')), fromId: from.id, toId: to.id, note: d.note, userId: c.userId, items: { create: d.items } } });
      const mk = (w: string, type: 'TRANSFER_OUT' | 'TRANSFER_IN', s: number) => d.items.map((i) => ({ warehouseId: w, variantId: i.variantId, type, qty: i.qty * s, unitCost: vs.get(i.variantId)!.costPrice.toString(), reason: `${from.name} ← ${to.name}`, refType: 'transfer', refId: t.id }));
      await moveStock(tx, c, [...mk(from.id, 'TRANSFER_OUT', -1), ...mk(to.id, 'TRANSFER_IN', 1)]);
      await audit(tx, c, 'stock.transfer', 'transfer', t.id, { number: t.number, from: from.name, to: to.name });
      return t;
    });
  }
  @Api('inventory.view', 'سجل التحويلات') @Get('transfers')
  transfers(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const ws = new Map((await tx.warehouse.findMany()).map((w) => [w.id, w.name]));
      const rows = await tx.stockTransfer.findMany({ orderBy: { id: 'desc' }, include: { items: true }, ...page(q) });
      return { total: await tx.stockTransfer.count(), items: rows.map((r) => ({ ...r, from: ws.get(r.fromId), to: ws.get(r.toId) })) };
    });
  }

  @Api('inventory.view', 'جلسات الجرد') @Get('counts')
  counts(@C() c: Ctx, @Query() q: any) { return this.db.tenant(c.orgId, async (tx) => ({ total: await tx.stockCount.count(), items: await tx.stockCount.findMany({ orderBy: { id: 'desc' }, include: { _count: { select: { items: true } } }, ...page(q) }) })); }
  @Api('inventory.manage', 'بدء جرد', z.object({ warehouseId: zId.nullish(), note: zText(300) })) @Post('counts')
  startCount(@C() c: Ctx, @Body() d: any) { return this.db.tenant(c.orgId, async (tx) => tx.stockCount.create({ data: { warehouseId: (await warehouseFor(tx, c, d.warehouseId)).id, note: d.note, userId: c.userId } })); }
  @Api('inventory.view', 'تفاصيل جرد') @Get('counts/:id')
  getCount(@C() c: Ctx, @Param('id') id: string) {
    return this.db.tenant(c.orgId, async (tx) => {
      const k = await tx.stockCount.findUnique({ where: { id }, include: { items: { orderBy: { id: 'desc' } } } }); if (!k) throw notFound();
      const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: k.items.map((i) => i.variantId) } }, include: { product: true } })).map((v) => [v.id, v]));
      return { ...k, items: k.items.map((i) => { const v = vs.get(i.variantId)!; return { ...i, name: itemName(v.product, v), sku: v.sku }; }) };
    });
  }
  @Api('inventory.manage', 'تسجيل كمية معدودة. mode=add مع كل قراءة باركود، set للإدخال اليدوي', z.object({ variantId: zId, qty: zMoney, mode: z.enum(['add', 'set']).default('add') })) @Post('counts/:id/items')
  countItem(@C() c: Ctx, @Param('id') id: string, @Body() d: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const k = await tx.stockCount.findUnique({ where: { id } }); if (!k) throw notFound();
      if (k.status !== 'OPEN') throw bad('COUNT_CLOSED', 'هذا الجرد مغلق', 'This count is closed');
      if (!(await tx.productVariant.findUnique({ where: { id: d.variantId } }))) throw notFound('المنتج غير موجود', 'Product not found');
      const inv = await tx.inventory.findUnique({ where: { warehouseId_variantId: { warehouseId: k.warehouseId, variantId: d.variantId } } });
      return tx.stockCountItem.upsert({ where: { countId_variantId: { countId: id, variantId: d.variantId } }, create: { countId: id, variantId: d.variantId, counted: d.qty, expected: inv?.onHand ?? 0 }, update: { counted: d.mode === 'add' ? { increment: d.qty } : d.qty } });
    });
  }
  @Api('inventory.manage', 'اعتماد الجرد (تسوية الفروقات) أو إلغاؤه', z.object({ action: z.enum(['apply', 'cancel']) })) @Post('counts/:id/close')
  closeCount(@C() c: Ctx, @Param('id') id: string, @Body() d: { action: 'apply' | 'cancel' }) {
    return this.db.tenant(c.orgId, async (tx) => {
      const { count } = await tx.stockCount.updateMany({ where: { id, status: 'OPEN' }, data: { status: d.action === 'apply' ? 'APPLIED' : 'CANCELLED', appliedAt: new Date() } });
      if (!count) throw bad('COUNT_CLOSED', 'هذا الجرد مغلق', 'This count is closed');
      const k = await tx.stockCount.findUniqueOrThrow({ where: { id }, include: { items: true } });
      if (d.action === 'cancel') return { changed: 0 };
      const cost = new Map((await tx.productVariant.findMany({ where: { id: { in: k.items.map((i) => i.variantId) } } })).map((v) => [v.id, v.costPrice]));
      // الفرق يُحسب من لحظة أول عدّ، فالمبيعات أثناء الجرد لا تفسده
      const moves = k.items.map((i) => ({ warehouseId: k.warehouseId, variantId: i.variantId, type: 'COUNT' as const, qty: D(i.counted).minus(D(i.expected)).toString(), unitCost: cost.get(i.variantId)!.toString(), reason: k.note || 'جرد', refType: 'count', refId: id })).filter((m) => m.qty !== '0');
      await moveStock(tx, c, moves, { allowNegative: true });
      await audit(tx, c, 'stock.count', 'count', id, { changed: moves.length });
      return { changed: moves.length };
    });
  }
}
