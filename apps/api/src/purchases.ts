import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { D } from '@rufuf/shared';
import { z } from 'zod';
import { Db, emit, nextNumber, pad, Prisma, Tx } from './db';
import { Api, audit, bad, C, Ctx, notFound, page, zId, zMoney, zName, zQty, zText } from './http';
import { itemName, moveStock, warehouseFor } from './stock';
import { openSession } from './sales';

const zSupplier = z.object({ name: zName, phone: zText(30), email: zText(120), address: zText(300), notes: zText(1000), isActive: z.boolean().default(true) });
const zPurchase = z.object({ supplierId: zId, warehouseId: zId.nullish(), invoiceRef: zText(80), discount: zMoney.default(0), extraCost: zMoney.default(0), note: zText(500), status: z.enum(['DRAFT', 'ORDERED']).default('ORDERED'), items: z.array(z.object({ variantId: zId, qty: zQty, unitCost: zMoney, expiresAt: z.coerce.date().nullish() })).min(1).max(500) });
const zPayment = z.object({ amount: z.coerce.number().positive(), method: z.enum(['CASH', 'CARD', 'ELECTRONIC']).default('CASH'), reference: zText(100), purchaseId: zId.nullish(), fromDrawer: z.boolean().default(false) });

@Controller()
export class PurchasesController {
  constructor(private db: Db) {}

  @Api(['purchases.manage', 'products.create', 'products.edit'], 'الموردون') @Get('suppliers')
  suppliers(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => { const where: Prisma.SupplierWhereInput = q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }] } : {}; return { total: await tx.supplier.count({ where }), items: await tx.supplier.findMany({ where, orderBy: { name: 'asc' }, ...page(q) }) }; });
  }
  @Api('purchases.manage', 'إضافة مورد', zSupplier) @Post('suppliers')
  addSupplier(@C() c: Ctx, @Body() d: any) { return this.db.tenant(c.orgId, (tx) => tx.supplier.create({ data: d })); }
  @Api('purchases.manage', 'تعديل مورد', zSupplier) @Put('suppliers/:id')
  setSupplier(@C() c: Ctx, @Param('id') id: string, @Body() d: any) { return this.db.tenant(c.orgId, (tx) => tx.supplier.update({ where: { id }, data: d })); }

  @Api('purchases.manage', 'كشف حساب المورد') @Get('suppliers/:id/statement')
  statement(@C() c: Ctx, @Param('id') id: string) {
    return this.db.tenant(c.orgId, async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id } }); if (!supplier) throw notFound();
      const ps = await tx.purchase.findMany({ where: { supplierId: id, receivedValue: { gt: 0 } } });
      const pays = await tx.payment.findMany({ where: { supplierId: id } });
      const rets = await tx.purchaseReturn.findMany({ where: { purchase: { supplierId: id } } });
      let bal = D(0);
      const rows = [
        ...ps.map((p) => ({ at: p.receivedAt ?? p.createdAt, type: 'purchase', ref: p.number + (p.invoiceRef ? ` / ${p.invoiceRef}` : ''), debit: D(p.receivedValue), credit: D(0) })),
        ...pays.map((p) => ({ at: p.createdAt, type: 'payment', ref: p.reference, debit: D(0), credit: D(p.amount).mul(p.direction === 'OUT' ? 1 : -1) })),
        ...rets.map((r) => ({ at: r.createdAt, type: 'return', ref: r.number, debit: D(0), credit: D(r.total) })),
      ].sort((a, b) => a.at.getTime() - b.at.getTime()).map((r) => { bal = bal.plus(r.debit).minus(r.credit); return { ...r, balance: bal }; });
      return { supplier, rows, purchases: await tx.purchase.findMany({ where: { supplierId: id }, orderBy: { id: 'desc' }, take: 50 }) };
    });
  }

  @Api('purchases.manage', 'دفعة لمورد', zPayment) @Post('suppliers/:id/payments')
  pay(@C() c: Ctx, @Param('id') id: string, @Body() d: z.infer<typeof zPayment>) {
    return this.db.tenant(c.orgId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${id} FOR UPDATE`;
      const s = await tx.supplier.findUnique({ where: { id } }); if (!s) throw notFound();
      if (D(d.amount).gt(D(s.balance))) throw bad('OVERPAY', `المبلغ أكبر من المستحق للمورد (${s.balance})`, `Amount is more than what is owed (${s.balance})`);
      const session = d.fromDrawer ? await openSession(tx, c) : null;
      if (d.fromDrawer && !session) throw bad('NO_SESSION', 'لا توجد وردية مفتوحة للصرف من الدرج', 'No open shift to pay from');
      if (d.purchaseId) {
        const { count } = await tx.purchase.updateMany({ where: { id: d.purchaseId, supplierId: id }, data: { paid: { increment: d.amount } } }); if (!count) throw notFound();
      }
      const p = await tx.payment.create({ data: { direction: 'OUT', method: d.method, amount: d.amount, supplierId: id, purchaseId: d.purchaseId, reference: d.reference, sessionId: session?.id, userId: c.userId } });
      await tx.supplier.update({ where: { id }, data: { balance: { decrement: d.amount } } });
      await audit(tx, c, 'supplier.payment', 'supplier', id, { name: s.name, amount: d.amount });
      return p;
    });
  }

  @Api('purchases.manage', 'فواتير وأوامر الشراء') @Get('purchases')
  list(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => { const where: Prisma.PurchaseWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.supplier ? { supplierId: q.supplier } : {}), ...(q.q ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { invoiceRef: { contains: q.q } }, { supplier: { name: { contains: q.q } } }] } : {}) }; return { total: await tx.purchase.count({ where }), items: await tx.purchase.findMany({ where, include: { supplier: { select: { name: true } }, _count: { select: { items: true } } }, orderBy: { id: 'desc' }, ...page(q) }) }; });
  }
  private async full(tx: Tx, id: string) { const p = await tx.purchase.findUnique({ where: { id }, include: { items: { orderBy: { id: 'asc' } }, supplier: true, returns: true } }); if (!p) throw notFound(); return p; }
  @Api('purchases.manage', 'أمر شراء واحد') @Get('purchases/:id')
  one(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, (tx) => this.full(tx, id)); }

  private async build(tx: Tx, c: Ctx, d: z.infer<typeof zPurchase>) {
    if (!(await tx.supplier.findUnique({ where: { id: d.supplierId } }))) throw notFound('المورد غير موجود', 'Supplier not found');
    const w = await warehouseFor(tx, c, d.warehouseId);
    const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: d.items.map((i) => i.variantId) } }, include: { product: true } })).map((v) => [v.id, v]));
    const subtotal = d.items.reduce((s, i) => s.plus(D(i.qty).mul(i.unitCost)), D(0));
    if (D(d.discount).gt(subtotal)) throw bad('DISCOUNT', 'الخصم أكبر من قيمة الفاتورة', 'Discount is more than the invoice');
    const total = subtotal.minus(d.discount).plus(d.extraCost), k = subtotal.isZero() ? D(1) : total.div(subtotal);
    const items = d.items.map((i) => { const v = vs.get(i.variantId); if (!v) throw notFound('المنتج غير موجود', 'Product not found'); return { variantId: v.id, name: itemName(v.product, v), qty: i.qty, unitCost: i.unitCost, landedCost: D(i.unitCost).mul(k).toDecimalPlaces(4).toString(), expiresAt: i.expiresAt ?? null }; });
    return { head: { supplierId: d.supplierId, warehouseId: w.id, invoiceRef: d.invoiceRef, discount: d.discount, extraCost: d.extraCost, note: d.note, status: d.status, subtotal: subtotal.toString(), total: total.toString() }, items };
  }
  @Api('purchases.manage', 'إنشاء أمر شراء. الخصم والمصاريف الإضافية توزع على كلفة الأصناف', zPurchase) @Post('purchases')
  create(@C() c: Ctx, @Body() d: z.infer<typeof zPurchase>) { return this.db.tenant(c.orgId, async (tx) => { const b = await this.build(tx, c, d); const p = await tx.purchase.create({ data: { ...b.head, number: 'PO-' + pad(await nextNumber(tx, 'purchase')), userId: c.userId, items: { create: b.items } } }); return this.full(tx, p.id); }); }
  @Api('purchases.manage', 'تعديل أمر شراء لم يُستلم منه شيء', zPurchase) @Put('purchases/:id')
  update(@C() c: Ctx, @Param('id') id: string, @Body() d: z.infer<typeof zPurchase>) {
    return this.db.tenant(c.orgId, async (tx) => { const p = await this.full(tx, id); if (!['DRAFT', 'ORDERED'].includes(p.status)) throw bad('PURCHASE_LOCKED', 'لا يمكن تعديل أمر استُلم منه بضاعة', 'Cannot edit after receiving goods'); const b = await this.build(tx, c, d); await tx.purchaseItem.deleteMany({ where: { purchaseId: id } }); await tx.purchase.update({ where: { id }, data: { ...b.head, items: { create: b.items } } }); return this.full(tx, id); });
  }
  @Api('purchases.manage', 'إلغاء أمر شراء') @Post('purchases/:id/cancel')
  cancel(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, async (tx) => { const { count } = await tx.purchase.updateMany({ where: { id, status: { in: ['DRAFT', 'ORDERED'] } }, data: { status: 'CANCELLED' } }); if (!count) throw bad('PURCHASE_LOCKED', 'لا يمكن إلغاء هذا الأمر', 'This order cannot be cancelled'); return this.full(tx, id); }); }

  @Api('purchases.manage', 'استلام بضاعة كلياً أو جزئياً: يزيد المخزون ويحدّث الكلفة بالمتوسط المرجح', z.object({ items: z.array(z.object({ itemId: zId, qty: zQty, expiresAt: z.coerce.date().nullish(), batchNo: zText(60) })).min(1) })) @Post('purchases/:id/receive')
  receive(@C() c: Ctx, @Param('id') id: string, @Body() d: { items: { itemId: string; qty: number; expiresAt?: Date | null; batchNo: string }[] }) {
    return this.db.tenant(c.orgId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Purchase" WHERE id = ${id} FOR UPDATE`;
      const p = await this.full(tx, id);
      if (!['DRAFT', 'ORDERED', 'PARTIAL'].includes(p.status)) throw bad('PURCHASE_LOCKED', 'لا يمكن الاستلام على هذا الأمر', 'This order cannot receive goods');
      const rows = d.items.map((r) => { const it = p.items.find((x) => x.id === r.itemId); if (!it) throw notFound(); if (D(it.receivedQty).plus(r.qty).gt(D(it.qty))) throw bad('OVER_RECEIVE', `الكمية المستلمة من «${it.name}» أكبر من المطلوبة`, `Received quantity of “${it.name}” is more than ordered`); return { it, ...r }; }).sort((a, b) => (a.it.variantId < b.it.variantId ? -1 : 1));
      let value = D(0);
      for (const r of rows) {
        // المتوسط المرجح للكلفة على مستوى كل المخازن
        await tx.$queryRaw`SELECT id FROM "ProductVariant" WHERE id = ${r.it.variantId} FOR UPDATE`;
        const v = await tx.productVariant.findUniqueOrThrow({ where: { id: r.it.variantId }, include: { inventory: true } });
        const have = Prisma.Decimal.max(0, v.inventory.reduce((s, i) => s.plus(i.onHand), new Prisma.Decimal(0)));
        const cost = D(have).mul(D(v.costPrice)).plus(D(r.qty).mul(D(r.it.landedCost))).div(D(have).plus(r.qty)).toDecimalPlaces(4);
        await tx.productVariant.update({ where: { id: v.id }, data: { costPrice: cost.toString() } });
        await tx.purchaseItem.update({ where: { id: r.it.id }, data: { receivedQty: { increment: r.qty } } });
        value = value.plus(D(r.qty).mul(D(r.it.landedCost)));
      }
      await moveStock(tx, c, rows.map((r) => ({ warehouseId: p.warehouseId, variantId: r.it.variantId, type: 'PURCHASE', qty: r.qty, unitCost: r.it.landedCost.toString(), refType: 'purchase', refId: id, reason: p.number, expiresAt: r.expiresAt ?? r.it.expiresAt, batchNo: r.batchNo })));
      const now = await this.full(tx, id), complete = now.items.every((i) => D(i.receivedQty).gte(D(i.qty)));
      const inc = complete ? D(p.total).minus(D(p.receivedValue)) : value.toDecimalPlaces(2);
      await tx.purchase.update({ where: { id }, data: { status: complete ? 'RECEIVED' : 'PARTIAL', receivedAt: new Date(), receivedValue: { increment: inc.toString() } } });
      await tx.supplier.update({ where: { id: p.supplierId }, data: { balance: { increment: inc.toString() } } });
      await audit(tx, c, 'purchase.receive', 'purchase', id, { number: p.number, value: inc });
      await emit(tx, c.orgId, 'catalog', { variantIds: rows.map((r) => r.it.variantId) });
      return this.full(tx, id);
    });
  }
  @Api('purchases.manage', 'مرتجع مشتريات: ينقص المخزون ودين المورد', z.object({ reason: zText(300), items: z.array(z.object({ itemId: zId, qty: zQty })).min(1) })) @Post('purchases/:id/return')
  ret(@C() c: Ctx, @Param('id') id: string, @Body() d: { reason: string; items: { itemId: string; qty: number }[] }) {
    return this.db.tenant(c.orgId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Purchase" WHERE id = ${id} FOR UPDATE`;
      const p = await this.full(tx, id); let total = D(0);
      const rows = d.items.map((r) => { const it = p.items.find((x) => x.id === r.itemId); if (!it) throw notFound(); if (D(it.returnedQty).plus(r.qty).gt(D(it.receivedQty))) throw bad('RETURN_QTY', `الكمية المرتجعة من «${it.name}» أكبر من المستلمة`, `Returned quantity of “${it.name}” is more than received`); total = total.plus(D(it.landedCost).mul(r.qty)); return { it, qty: r.qty }; });
      total = total.toDecimalPlaces(2);
      const r = await tx.purchaseReturn.create({ data: { number: 'PR-' + pad(await nextNumber(tx, 'purchaseReturn')), purchaseId: id, total: total.toString(), reason: d.reason, userId: c.userId, items: rows.map((x) => ({ name: x.it.name, variantId: x.it.variantId, qty: x.qty, cost: x.it.landedCost.toNumber() })) } });
      for (const x of rows) await tx.purchaseItem.update({ where: { id: x.it.id }, data: { returnedQty: { increment: x.qty } } });
      await moveStock(tx, c, rows.map((x) => ({ warehouseId: p.warehouseId, variantId: x.it.variantId, type: 'PURCHASE_RETURN', qty: -x.qty, unitCost: x.it.landedCost.toString(), refType: 'purchaseReturn', refId: r.id, reason: `${r.number} ← ${p.number}` })));
      await tx.supplier.update({ where: { id: p.supplierId }, data: { balance: { decrement: total.toString() } } });
      await audit(tx, c, 'purchase.return', 'purchase', id, { number: r.number, total });
      return this.full(tx, id);
    });
  }
}
