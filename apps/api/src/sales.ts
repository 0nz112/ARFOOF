import { Body, Controller, Delete, Get, Injectable, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { PaymentMethod } from '@prisma/client';
import { computeTotals, D, effectivePrice, returnAmount } from '@rufuf/shared';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { Db, emit, nextNumber, pad, Prisma, Tx } from './db';
import { Api, AppError, audit, bad, C, can, Ctx, forbidden, need, notFound, page, zDiscount, zId, zMoney, zQty, zText } from './http';
import { getSettings, itemName, moveStock, notify, variantLabel, warehouseFor } from './stock';
import { invoicePdf } from './pdf';
import { Storage } from './storage';

const zPay = z.object({ method: z.enum(['CASH', 'CARD', 'ELECTRONIC']), amount: zMoney, reference: zText(100) });
export const zSale = z.object({
  idempotencyKey: z.string().min(8).max(80), warehouseId: zId.nullish(), customerId: zId.nullish(),
  items: z.array(z.object({ variantId: zId, qty: zQty, unitPrice: zMoney.nullish(), discount: zDiscount })).min(1).max(300),
  discount: zDiscount, couponCode: z.string().trim().max(40).nullish(), redeemPoints: z.coerce.number().int().min(0).default(0),
  payments: z.array(zPay).max(10).default([]), onCredit: z.boolean().default(false), note: zText(500),
});
const zOffline = zSale.extend({ soldAt: z.coerce.date(), sessionId: zId.nullish() });
export const zReturn = z.object({
  idempotencyKey: z.string().min(8).max(80).optional(), saleId: zId, items: z.array(z.object({ saleItemId: zId, qty: zQty })).min(1).max(300),
  reason: zText(300), refundMethod: z.enum(['CASH', 'CARD', 'ELECTRONIC']).default('CASH'), restock: z.boolean().default(true), exchange: zSale.optional(),
});
type SaleInput = z.infer<typeof zSale>;

export async function openSession(tx: Tx, c: Ctx) { return tx.cashierSession.findFirst({ where: { userId: c.userId, status: 'OPEN' } }); }

export async function couponAmount(tx: Tx, code: string, base: Prisma.Decimal | string | number, customerId?: string | null, decimals = 0) {
  const cp = await tx.coupon.findFirst({ where: { code: { equals: code.trim(), mode: 'insensitive' } } });
  const now = new Date();
  if (!cp || !cp.isActive || (cp.startsAt && cp.startsAt > now) || (cp.endsAt && cp.endsAt < now) || (cp.usageLimit != null && cp.usedCount >= cp.usageLimit)) throw bad('COUPON_INVALID', 'الكوبون غير صالح أو انتهت مدته', 'This coupon is invalid or has expired');
  if (cp.customerId && cp.customerId !== customerId) throw bad('COUPON_CUSTOMER', 'هذا الكوبون مخصص لزبون آخر', 'This coupon belongs to another customer');
  if (D(base).lt(D(cp.minTotal))) throw bad('COUPON_MIN', `الكوبون يحتاج إلى مشتريات بقيمة ${cp.minTotal} على الأقل`, `This coupon needs a minimum of ${cp.minTotal}`);
  let a = cp.type === 'PERCENT' ? D(base).mul(D(cp.value)).div(100).toDecimalPlaces(decimals) : D(cp.value);
  if (cp.maxDiscount && a.gt(D(cp.maxDiscount))) a = D(cp.maxDiscount);
  return { coupon: cp, amount: a.gt(D(base)) ? D(base) : a };
}
export async function useCoupon(tx: Tx, id: string) {
  const n = await tx.$executeRaw`UPDATE "Coupon" SET "usedCount" = "usedCount" + 1 WHERE id = ${id} AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")`;
  if (!n) throw bad('COUPON_INVALID', 'انتهى عدد استخدامات الكوبون', 'This coupon has reached its usage limit');
}
export async function earnPoints(tx: Tx, customerId: string, saleId: string, total: Prisma.Decimal | string) {
  const { settings: s } = await getSettings(tx);
  if (!s.loyaltyEnabled || D(s.loyaltySpendPerPoint).lte(0)) return 0;
  const pts = D(total).div(D(s.loyaltySpendPerPoint)).floor().toNumber();
  if (pts > 0) { await tx.customer.update({ where: { id: customerId }, data: { points: { increment: pts } } }); await tx.loyaltyTransaction.create({ data: { customerId, saleId, points: pts, reason: 'شراء' } }); }
  return pts;
}

@Injectable()
export class SalesService {
  constructor(private db: Db) {}

  /** يعيد نفس الفاتورة إن وصل المفتاح نفسه مرتين، حتى عند السباق بين طلبين */
  async once<T>(orgId: string, key: string, run: (tx: Tx) => Promise<T>) {
    const find = () => this.db.tenant(orgId, (tx) => tx.sale.findFirst({ where: { idempotencyKey: key } }));
    const hit = await find(); if (hit) return { duplicate: true as const, saleId: hit.id };
    try { return { duplicate: false as const, result: await this.db.tenant(orgId, run) }; }
    catch (e: any) { if (e?.code === 'P2002') { const s = await find(); if (s) return { duplicate: true as const, saleId: s.id }; } throw e; }
  }

  async create(tx: Tx, c: Ctx, d: SaleInput, o: { offline?: { soldAt: Date; sessionId?: string | null }; exchangeOfId?: string } = {}) {
    const { settings: st } = await getSettings(tx);
    let session = await openSession(tx, c);
    if (o.offline?.sessionId) session = (await tx.cashierSession.findFirst({ where: { id: o.offline.sessionId, userId: c.userId } })) ?? session;
    if (!session) throw new AppError('NO_SESSION', 409, 'افتح الوردية قبل البيع', 'Open a shift before selling');
    const w = await warehouseFor(tx, c, d.warehouseId);
    const customer = d.customerId ? await tx.customer.findUnique({ where: { id: d.customerId } }) : null;
    if (d.customerId && !customer) throw notFound('الزبون غير موجود', 'Customer not found');

    const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: d.items.map((i) => i.variantId) } }, include: { product: true } })).map((v) => [v.id, v]));
    const conflicts: string[] = [];
    const lines = d.items.map((i) => {
      const v = vs.get(i.variantId);
      if (!v || ((!v.isActive || v.product.status !== 'ACTIVE') && !o.offline)) throw notFound('منتج في السلة لم يعد متاحاً', 'A product in the cart is no longer available');
      const price = effectivePrice(v, customer?.isWholesale);
      let unitPrice = price;
      if (i.unitPrice != null && !D(i.unitPrice).eq(price)) {
        if (o.offline) conflicts.push(`سعر ${v.product.nameAr}: بيع بـ ${i.unitPrice} والسعر الحالي ${price}`);
        else if (!can(c, 'pos.price_override')) throw new AppError('PRICE_CHANGED', 409, `تغير سعر «${v.product.nameAr}»، تم تحديث السلة`, `The price of “${v.product.nameEn || v.product.nameAr}” changed. The cart was refreshed`, { variantId: v.id, price: price.toNumber() });
        unitPrice = D(i.unitPrice);
      }
      return { v, qty: D(i.qty), unitPrice, list: price, discount: i.discount };
    });

    const hasDiscount = !!d.discount && D(d.discount.value).gt(0) || d.items.some((i) => i.discount && D(i.discount.value).gt(0));
    if (hasDiscount) need(c, 'pos.discount');
    const priced = lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, discount: l.discount }));
    const pre = computeTotals(priced, { discount: d.discount, decimals: st.decimals });
    const manual = pre.itemDiscount.plus(pre.discount);
    if (hasDiscount && !can(c, 'pos.discount_unlimited') && manual.gt(pre.subtotal.mul(st.maxDiscountPercent).div(100))) throw new AppError('DISCOUNT_LIMIT', 403, `الخصم أعلى من الحد المسموح لك (${st.maxDiscountPercent}%)`, `The discount exceeds your limit (${st.maxDiscountPercent}%)`);

    const goods = pre.subtotal.minus(manual);
    const coupon = d.couponCode ? await couponAmount(tx, d.couponCode, goods.toString(), customer?.id, st.decimals) : null;
    let points = 0;
    if (d.redeemPoints) {
      if (!st.loyaltyEnabled || !customer) throw bad('NO_LOYALTY', 'اختر زبوناً لديه نقاط', 'Choose a customer with points');
      const payable = goods.minus(coupon?.amount ?? 0);
      points = Math.min(d.redeemPoints, D(st.loyaltyPointValue).gt(0) ? payable.div(D(st.loyaltyPointValue)).ceil().toNumber() : 0);
      if (customer.points < points) throw bad('NO_POINTS', 'رصيد النقاط لا يكفي', 'Not enough points');
    }
    const t = computeTotals(priced, { discount: d.discount, couponDiscount: coupon?.amount, pointsDiscount: D(st.loyaltyPointValue).mul(points), roundTo: st.cashRounding, decimals: st.decimals });

    const tendered = d.payments.filter((p) => p.amount > 0);
    const cash = tendered.filter((p) => p.method === 'CASH').reduce((s, p) => s.plus(p.amount), D(0));
    const other = tendered.filter((p) => p.method !== 'CASH').reduce((s, p) => s.plus(p.amount), D(0));
    if (other.gt(t.total)) throw bad('OVERPAID', 'مبلغ البطاقة أو الدفع الإلكتروني أكبر من الفاتورة', 'Card or electronic amount is more than the invoice');
    const received = cash.plus(other), change = D(Prisma.Decimal.max(0, received.minus(t.total).toString())), due = D(Prisma.Decimal.max(0, t.total.minus(received).toString()));
    if (due.gt(0)) {
      if (!d.onCredit) throw bad('PAYMENT_INCOMPLETE', 'المبلغ المستلم أقل من المجموع', 'Received amount is less than the total');
      if (!customer) throw bad('CREDIT_CUSTOMER', 'البيع الآجل يحتاج إلى اختيار زبون', 'Credit sales need a customer');
      need(c, 'pos.credit');
      if (customer.creditLimit && D(customer.balance).plus(due).gt(D(customer.creditLimit))) { if (o.offline) conflicts.push('تجاوز سقف الدين'); else throw bad('CREDIT_LIMIT', 'هذا البيع يتجاوز سقف دين الزبون', 'This sale exceeds the customer credit limit'); }
    }

    const cost = lines.reduce((s, l) => s.plus(l.qty.mul(D(l.v.costPrice))), D(0));
    const sale = await tx.sale.create({
      data: {
        number: 'S-' + pad(await nextNumber(tx, 'sale')), branchId: w.branchId, warehouseId: w.id, sessionId: session.id, cashierId: c.userId, customerId: customer?.id, exchangeOfId: o.exchangeOfId,
        subtotal: t.subtotal.toString(), itemDiscount: t.itemDiscount.toString(), discountType: d.discount?.type, discountValue: String(d.discount?.value ?? 0), discount: t.discount.toString(),
        couponId: coupon?.coupon.id, couponDiscount: t.couponDiscount.toString(), pointsRedeemed: points, pointsDiscount: t.pointsDiscount.toString(), rounding: t.rounding.toString(), total: t.total.toString(), costTotal: cost.toString(),
        received: received.toString(), change: change.toString(), due: due.toString(), note: d.note, idempotencyKey: d.idempotencyKey, verifyToken: randomBytes(12).toString('base64url'),
        isOffline: !!o.offline, soldAt: o.offline ? new Date(Math.min(o.offline.soldAt.getTime(), Date.now())) : new Date(),
        items: { create: lines.map((l, i) => ({ variantId: l.v.id, name: itemName(l.v.product, l.v), sku: l.v.sku, qty: l.qty.toString(), unitPrice: l.unitPrice.toString(), discount: t.lines[i].discount.toString(), total: t.lines[i].total.toString(), netTotal: t.lines[i].net.toString(), unitCost: l.v.costPrice })) },
        payments: { create: tendered.map((p) => ({ method: p.method, amount: D(p.method === 'CASH' ? D(p.amount).minus(change.mul(p.amount).div(cash)).toString() : p.amount).toDecimalPlaces(2).toString(), reference: p.reference, sessionId: session.id, customerId: customer?.id, userId: c.userId })).filter((p) => D(p.amount).gt(0)) },
      },
    });

    const balances = await moveStock(tx, c, lines.map((l) => ({ warehouseId: w.id, variantId: l.v.id, type: 'SALE', qty: l.qty.neg().toString(), unitCost: l.v.costPrice.toString(), refType: 'sale', refId: sale.id, reason: sale.number })), { allowNegative: !!o.offline });
    if (o.offline) for (const b of balances) if (b.balance < 0) conflicts.push(`${vs.get(b.variantId)!.product.nameAr}: الرصيد أصبح ${b.balance}`);
    for (const l of lines) await tx.product.update({ where: { id: l.v.productId }, data: { soldCount: { increment: l.qty.toString() }, updatedAt: l.v.product.updatedAt } });
    if (coupon) await useCoupon(tx, coupon.coupon.id);
    if (customer) {
      await tx.customer.update({ where: { id: customer.id }, data: { balance: { increment: due.toString() }, totalSpent: { increment: t.total.toString() }, ...(points ? { points: { decrement: points } } : {}) } });
      if (points) await tx.loyaltyTransaction.create({ data: { customerId: customer.id, saleId: sale.id, points: -points, reason: 'استبدال نقاط' } });
      await earnPoints(tx, customer.id, sale.id, t.total.toString());
    }
    if (lines.some((l) => !l.unitPrice.eq(l.list)) && !o.offline) await audit(tx, c, 'sale.price_override', 'sale', sale.id, { number: sale.number, items: lines.filter((l) => !l.unitPrice.eq(l.list)).map((l) => ({ sku: l.v.sku, list: l.list, sold: l.unitPrice })) });
    if (manual.gt(0)) await audit(tx, c, 'sale.discount', 'sale', sale.id, { number: sale.number, discount: manual });
    if (conflicts.length) {
      await tx.sale.update({ where: { id: sale.id }, data: { hasConflict: true } });
      await audit(tx, c, 'sync.conflict', 'sale', sale.id, { number: sale.number, conflicts });
      await notify(tx, c.orgId, { type: 'sync_conflict', title: `فاتورة بلا اتصال تحتاج إلى مراجعة: ${sale.number}`, body: conflicts.join('، ').slice(0, 500), link: `/admin/sales?id=${sale.id}`, permission: 'inventory.manage' });
    }
    await emit(tx, c.orgId, 'sale', { saleId: sale.id });
    return this.detail(tx, sale.id);
  }

  async detail(tx: Tx, id: string) {
    const s = await tx.sale.findUnique({ where: { id }, include: { items: { orderBy: { id: 'asc' } }, payments: { orderBy: { id: 'asc' } }, customer: true, returns: { include: { items: true } }, order: { select: { number: true, address: true, governorate: true, city: true } } } });
    if (!s) throw notFound('الفاتورة غير موجودة', 'Invoice not found');
    const cashier = s.cashierId ? await tx.user.findUnique({ where: { id: s.cashierId }, select: { name: true } }) : null;
    const branch = await tx.branch.findUnique({ where: { id: s.branchId } });
    return { ...s, cashier: cashier?.name ?? '', branch: branch?.name ?? '', branchPhone: branch?.phone ?? '', branchAddress: branch?.address ?? '' };
  }

  async makeReturn(tx: Tx, c: Ctx, d: Omit<z.infer<typeof zReturn>, 'exchange'>) {
    await tx.$queryRaw`SELECT id FROM "Sale" WHERE id = ${d.saleId} FOR UPDATE`;
    const s = await tx.sale.findUnique({ where: { id: d.saleId }, include: { items: true, customer: true } });
    if (!s) throw notFound('الفاتورة غير موجودة', 'Invoice not found');
    if (s.status !== 'COMPLETED') throw bad('SALE_VOIDED', 'الفاتورة ملغاة', 'This invoice is voided');
    const { settings: st } = await getSettings(tx);
    const session = await openSession(tx, c);
    let total = D(0), cost = D(0);
    const rows = d.items.map((r) => {
      const it = s.items.find((x) => x.id === r.saleItemId); if (!it) throw notFound();
      if (D(it.returnedQty).plus(r.qty).gt(D(it.qty))) throw bad('RETURN_QTY', `الكمية المرتجعة من «${it.name}» أكبر من المباعة`, `Returned quantity of “${it.name}” is more than was sold`);
      const amount = returnAmount(it.netTotal, it.qty, it.returnedQty, r.qty, st.decimals);
      total = total.plus(amount); cost = cost.plus(D(it.unitCost).mul(r.qty));
      return { it, qty: r.qty, amount };
    });
    if (new Set(d.items.map((i) => i.saleItemId)).size !== d.items.length) throw bad('DUPLICATE_LINE', 'السطر مكرر', 'Duplicate line');
    const fromDue = D(s.due).lt(total) ? D(s.due) : total, refund = total.minus(fromDue);
    const ret = await tx.return.create({ data: { number: 'R-' + pad(await nextNumber(tx, 'return')), saleId: s.id, sessionId: session?.id, userId: c.userId, reason: d.reason, refundMethod: refund.gt(0) ? d.refundMethod : 'CREDIT', total: total.toString(), costTotal: cost.toString(), restocked: d.restock, items: { create: rows.map((r) => ({ saleItemId: r.it.id, variantId: r.it.variantId, name: r.it.name, qty: r.qty, amount: r.amount.toString() })) } }, include: { items: true } });
    for (const r of rows) await tx.saleItem.update({ where: { id: r.it.id }, data: { returnedQty: { increment: r.qty } } });
    const mv = (type: 'RETURN' | 'DAMAGE', k: number, reason: string) => rows.map((r) => ({ warehouseId: s.warehouseId, variantId: r.it.variantId, type, qty: r.qty * k, unitCost: r.it.unitCost.toString(), refType: 'return', refId: ret.id, reason }));
    await moveStock(tx, c, mv('RETURN', 1, `${ret.number} ← ${s.number}`));
    if (!d.restock) await moveStock(tx, c, mv('DAMAGE', -1, `مرتجع غير صالح للبيع ${ret.number}`));
    if (refund.gt(0)) await tx.payment.create({ data: { direction: 'OUT', method: d.refundMethod, amount: refund.toString(), saleId: s.id, returnId: ret.id, customerId: s.customerId, sessionId: session?.id, userId: c.userId } });
    await tx.sale.update({ where: { id: s.id }, data: { due: { decrement: fromDue.toString() }, refunded: { increment: total.toString() } } });
    for (const r of rows) { const v = await tx.productVariant.findUnique({ where: { id: r.it.variantId } }); if (v) await tx.$executeRaw`UPDATE "Product" SET "soldCount" = greatest(0, "soldCount" - ${String(r.qty)}::numeric) WHERE id = ${v.productId}`; }
    if (s.customer) {
      const lost = st.loyaltyEnabled && D(st.loyaltySpendPerPoint).gt(0) ? Math.min(s.customer.points, total.div(D(st.loyaltySpendPerPoint)).floor().toNumber()) : 0;
      await tx.customer.update({ where: { id: s.customer.id }, data: { balance: { decrement: fromDue.toString() }, totalSpent: { decrement: total.toString() }, ...(lost ? { points: { decrement: lost } } : {}) } });
      if (lost) await tx.loyaltyTransaction.create({ data: { customerId: s.customer.id, saleId: s.id, points: -lost, reason: 'مرتجع' } });
    }
    await audit(tx, c, 'sale.return', 'sale', s.id, { number: s.number, return: ret.number, total, reason: d.reason });
    await emit(tx, c.orgId, 'sale', { saleId: s.id });
    return { ...ret, refund: refund.toNumber(), fromDue: fromDue.toNumber(), saleNumber: s.number, customer: s.customer?.name ?? '', cashier: c.userName };
  }
}

@Controller()
export class SalesController {
  constructor(private db: Db, private svc: SalesService, private storage: Storage) {}

  @Api('pos.use', 'منتجات الكاشير مع أرصدة مخزن الفرع (تُخزن محلياً للعمل دون إنترنت). ids لتحديث جزئي') @Get('pos/catalog')
  catalog(@C() c: Ctx, @Query('ids') ids?: string, @Query('warehouse') wh?: string) {
    return this.db.tenant(c.orgId, async (tx) => {
      const w = await warehouseFor(tx, c, wh);
      const only = ids ? ids.split(',').slice(0, 300) : null;
      const vs = await tx.productVariant.findMany({ where: { ...(only ? { id: { in: only } } : { isActive: true, product: { status: 'ACTIVE' } }) }, include: { product: { include: { images: { orderBy: { sort: 'asc' }, take: 1 } } }, barcodes: true, inventory: { where: { warehouseId: w.id } } }, orderBy: [{ product: { soldCount: 'desc' } }, { sort: 'asc' }] });
      return {
        warehouse: { id: w.id, name: w.name }, partial: !!only, at: new Date(),
        items: vs.filter((v) => v.isActive && v.product.status === 'ACTIVE').map((v) => ({ id: v.id, productId: v.productId, name: v.product.nameAr, nameEn: v.product.nameEn, label: variantLabel(v), colorHex: v.colorHex, sku: v.sku, barcodes: v.barcodes.map((b) => b.code), categoryId: v.product.categoryId, unit: v.product.unit, image: v.product.images[0]?.assetId ?? null, price: effectivePrice(v), listPrice: v.price, wholesalePrice: v.wholesalePrice, onHand: v.inventory[0]?.onHand ?? 0, available: D(v.inventory[0]?.onHand).minus(D(v.inventory[0]?.reserved)) })),
        gone: only ? only.filter((id) => !vs.some((v) => v.id === id && v.isActive && v.product.status === 'ACTIVE')) : [],
      };
    });
  }

  @Api('pos.use', 'إتمام بيع: الفاتورة والدفع وخصم المخزون في معاملة واحدة. idempotencyKey يمنع التكرار', zSale) @Post('sales')
  async create(@C() c: Ctx, @Body() d: SaleInput) {
    const r = await this.svc.once(c.orgId, d.idempotencyKey, (tx) => this.svc.create(tx, c, d));
    return r.duplicate ? { ...(await this.db.tenant(c.orgId, (tx) => this.svc.detail(tx, r.saleId))), duplicate: true } : r.result;
  }

  @Api('pos.use', 'مزامنة مبيعات سُجلت دون اتصال. كل فاتورة في معاملة مستقلة ونتيجة مستقلة', z.object({ sales: z.array(zOffline).min(1).max(50) })) @Post('sales/sync')
  async sync(@C() c: Ctx, @Body() d: { sales: z.infer<typeof zOffline>[] }) {
    const results: any[] = [];
    for (const s of d.sales) {
      try {
        const r = await this.svc.once(c.orgId, s.idempotencyKey, (tx) => this.svc.create(tx, c, s, { offline: { soldAt: s.soldAt, sessionId: s.sessionId } }));
        const sale = r.duplicate ? await this.db.tenant(c.orgId, (tx) => tx.sale.findUniqueOrThrow({ where: { id: r.saleId } })) : r.result;
        results.push({ key: s.idempotencyKey, status: r.duplicate ? 'duplicate' : 'ok', number: sale.number, saleId: sale.id, conflict: sale.hasConflict });
      } catch (e: any) { results.push({ key: s.idempotencyKey, status: 'error', code: e.code ?? 'INTERNAL', message: { ar: e.ar ?? 'تعذرت المزامنة', en: e.en ?? 'Sync failed' } }); }
    }
    return { results };
  }

  @Api(['sales.view', 'pos.use'], 'الفواتير. من لا يملك sales.view يرى فواتيره فقط') @Get('sales')
  list(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const term = String(q.q ?? '').trim();
      const where: Prisma.SaleWhereInput = {
        ...(can(c, 'sales.view') ? (q.cashier ? { cashierId: q.cashier } : {}) : term ? {} : { cashierId: c.userId }),
        ...(q.channel ? { channel: q.channel } : {}), ...(q.status ? { status: q.status } : {}), ...(q.conflict ? { hasConflict: true } : {}), ...(q.due ? { due: { gt: 0 } } : {}), ...(q.customer ? { customerId: q.customer } : {}),
        ...(term ? { OR: [{ number: { contains: term, mode: 'insensitive' } }, { customer: { OR: [{ name: { contains: term } }, { phone: { contains: term } }] } }, { verifyToken: term }] } : {}),
        ...(q.from || q.to ? { soldAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(new Date(q.to).getTime() + 864e5) } : {}) } } : {}),
      };
      const [total, rows] = [await tx.sale.count({ where }), await tx.sale.findMany({ where, orderBy: { soldAt: 'desc' }, include: { customer: { select: { name: true, phone: true } }, payments: true, _count: { select: { items: true } } }, ...page(q) })];
      const us = new Map((await tx.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return { total, items: rows.map(({ costTotal, ...r }) => ({ ...r, cashier: us.get(r.cashierId ?? '') ?? '', ...(can(c, 'reports.profit') ? { profit: r.total.minus(r.deliveryFee).minus(costTotal) } : {}) })) };
    });
  }
  private async readable(tx: Tx, c: Ctx, id: string) {
    const s = await this.svc.detail(tx, id);
    if (!can(c, 'reports.profit')) { (s as any).costTotal = undefined; s.items.forEach((i: any) => (i.unitCost = undefined)); }
    return s;
  }
  @Api(['sales.view', 'pos.use'], 'فاتورة واحدة') @Get('sales/:id')
  one(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, (tx) => this.readable(tx, c, id)); }

  @Api(['sales.view', 'pos.use'], 'الفاتورة بصيغة PDF بحجم A4') @Get('sales/:id/pdf')
  async pdf(@C() c: Ctx, @Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const { s, store } = await this.db.tenant(c.orgId, async (tx) => ({ s: await this.svc.detail(tx, id), store: await getSettings(tx) }));
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${s.number}.pdf"` }).send(await invoicePdf(s, store, store.settings.logoId ? await this.storage.read(store.settings.logoId, 400) : null, process.env.PUBLIC_URL || `${req.protocol}://${req.headers.host}`));
  }

  @Api('sales.void', 'إلغاء فاتورة وإعادة بضاعتها ومبلغها', z.object({ reason: z.string().trim().min(2).max(300) })) @Post('sales/:id/void')
  void(@C() c: Ctx, @Param('id') id: string, @Body() d: { reason: string }) {
    return this.db.tenant(c.orgId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Sale" WHERE id = ${id} FOR UPDATE`;
      const s = await tx.sale.findUnique({ where: { id }, include: { items: true, payments: true, customer: true } });
      if (!s) throw notFound();
      if (s.status === 'VOIDED') throw bad('SALE_VOIDED', 'الفاتورة ملغاة مسبقاً', 'This invoice is already voided');
      if (s.orderId) throw bad('ORDER_SALE', 'هذه فاتورة طلب إلكتروني، غيّر حالة الطلب إلى مرتجع', 'This invoice belongs to an online order. Mark the order as returned');
      if (D(s.refunded).gt(0)) throw bad('HAS_RETURNS', 'على الفاتورة مرتجعات، أكمل إرجاع باقي الأصناف بدلاً من الإلغاء', 'This invoice has returns. Return the remaining items instead');
      const session = await openSession(tx, c);
      await tx.sale.update({ where: { id }, data: { status: 'VOIDED', voidedAt: new Date(), voidedById: c.userId, voidReason: d.reason, due: 0 } });
      await moveStock(tx, c, s.items.map((i) => ({ warehouseId: s.warehouseId, variantId: i.variantId, type: 'SALE_VOID', qty: i.qty.toString(), unitCost: i.unitCost.toString(), refType: 'sale', refId: id, reason: `إلغاء ${s.number}: ${d.reason}` })));
      for (const p of s.payments.filter((p) => p.direction === 'IN')) await tx.payment.create({ data: { direction: 'OUT', method: p.method, amount: p.amount, saleId: id, customerId: s.customerId, sessionId: session?.id, userId: c.userId, reference: 'إلغاء' } });
      if (s.couponId) await tx.coupon.update({ where: { id: s.couponId }, data: { usedCount: { decrement: 1 } } });
      if (s.customer) {
        const pts = (await tx.loyaltyTransaction.findMany({ where: { saleId: id } })).reduce((a, x) => a + x.points, 0), delta = Math.max(-pts, -s.customer.points);
        await tx.customer.update({ where: { id: s.customer.id }, data: { balance: { decrement: s.due }, totalSpent: { decrement: s.total }, points: { increment: delta } } });
        if (delta) await tx.loyaltyTransaction.create({ data: { customerId: s.customer.id, saleId: id, points: delta, reason: 'إلغاء فاتورة' } });
      }
      await audit(tx, c, 'sale.void', 'sale', id, { number: s.number, total: s.total, reason: d.reason });
      await emit(tx, c.orgId, 'sale', { saleId: id });
      return this.svc.detail(tx, id);
    });
  }

  @Api('sales.return', 'مرتجع، أو استبدال عند إرسال exchange (المرتجع والبيع الجديد في معاملة واحدة)', zReturn) @Post('returns')
  async ret(@C() c: Ctx, @Body() d: z.infer<typeof zReturn>) {
    const { exchange, ...r } = d;
    if (!exchange) return this.db.tenant(c.orgId, async (tx) => ({ return: await this.svc.makeReturn(tx, c, r), sale: null }));
    if (!c.perms.has('pos.use')) throw forbidden();
    const x = await this.svc.once(c.orgId, exchange.idempotencyKey, async (tx) => ({ return: await this.svc.makeReturn(tx, c, r), sale: await this.svc.create(tx, c, exchange, { exchangeOfId: r.saleId }) }));
    return x.duplicate ? { return: null, sale: await this.db.tenant(c.orgId, (tx) => this.svc.detail(tx, x.saleId)), duplicate: true } : x.result;
  }
  @Api(['sales.view', 'sales.return'], 'سجل المرتجعات') @Get('returns')
  returns(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => ({ total: await tx.return.count(), items: await tx.return.findMany({ orderBy: { id: 'desc' }, include: { items: true, sale: { select: { number: true, customer: { select: { name: true } } } } }, ...page(q) }) }));
  }

  @Api('pos.use', 'فحص كوبون على سلة الكاشير', z.object({ code: z.string().trim().min(1).max(40), base: zMoney, customerId: zId.nullish() })) @Post('pos/coupon')
  coupon(@C() c: Ctx, @Body() d: { code: string; base: number; customerId?: string | null }) { return this.db.tenant(c.orgId, async (tx) => { const { settings } = await getSettings(tx); const r = await couponAmount(tx, d.code, d.base, d.customerId, settings.decimals); return { code: r.coupon.code, amount: r.amount }; }); }

  @Api('pos.use', 'السلات المعلقة في الفرع') @Get('held')
  held(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => tx.heldCart.findMany({ where: c.branchId ? { branchId: c.branchId } : {}, orderBy: { id: 'desc' } })); }
  @Api('pos.use', 'تعليق سلة لاستعادتها من أي جهاز', z.object({ label: z.string().trim().max(100).default(''), cart: z.record(z.string(), z.any()), total: zMoney })) @Post('held')
  hold(@C() c: Ctx, @Body() d: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      if (JSON.stringify(d.cart).length > 200_000) throw bad('TOO_LARGE', 'السلة كبيرة جداً', 'Cart is too large');
      const w = await warehouseFor(tx, c); const r = await tx.heldCart.create({ data: { branchId: w.branchId, userId: c.userId, label: d.label || `سلة ${c.userName}`, cart: d.cart, total: d.total } });
      await emit(tx, c.orgId, 'held', {}, ['pos.use']); return r;
    });
  }
  @Api('pos.use', 'استعادة سلة معلقة وحذفها من القائمة') @Delete('held/:id')
  resume(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, async (tx) => { const r = await tx.heldCart.delete({ where: { id } }); await emit(tx, c.orgId, 'held', {}, ['pos.use']); return r; }); }

  @Api('pos.use', 'الوردية الحالية') @Get('shift')
  shift(@C() c: Ctx) { return this.db.tenant(c.orgId, async (tx) => { const s = await openSession(tx, c); return s ? shiftSummary(tx, s.id) : null; }); }
  @Api('pos.use', 'فتح وردية', z.object({ openingBalance: zMoney })) @Post('shift/open')
  open(@C() c: Ctx, @Body() d: { openingBalance: number }) {
    return this.db.tenant(c.orgId, async (tx) => {
      if (await openSession(tx, c)) throw bad('SHIFT_OPEN', 'لديك وردية مفتوحة', 'You already have an open shift');
      const w = await warehouseFor(tx, c);
      const s = await tx.cashierSession.create({ data: { userId: c.userId, branchId: w.branchId, openingBalance: d.openingBalance } });
      await audit(tx, c, 'shift.open', 'shift', s.id, d); return shiftSummary(tx, s.id);
    });
  }
  @Api('pos.use', 'إغلاق الوردية مع الرصيد الفعلي وحساب الفرق', z.object({ closingBalance: zMoney, note: zText(300) })) @Post('shift/close')
  close(@C() c: Ctx, @Body() d: { closingBalance: number; note: string }) {
    return this.db.tenant(c.orgId, async (tx) => {
      const s = await openSession(tx, c); if (!s) throw bad('NO_SESSION', 'لا توجد وردية مفتوحة', 'No open shift');
      await tx.$queryRaw`SELECT id FROM "CashierSession" WHERE id = ${s.id} FOR UPDATE`;
      const sum = await shiftSummary(tx, s.id);
      const diff = D(d.closingBalance).minus(D(sum.expectedCash));
      await tx.cashierSession.update({ where: { id: s.id }, data: { status: 'CLOSED', closedAt: new Date(), closingBalance: d.closingBalance, expectedCash: D(sum.expectedCash).toString(), difference: diff.toString(), note: d.note } });
      await audit(tx, c, 'shift.close', 'shift', s.id, { expected: sum.expectedCash, actual: d.closingBalance, difference: diff });
      if (!diff.isZero()) await notify(tx, c.orgId, { type: 'cash_diff', title: `فرق نقدي في وردية ${c.userName}: ${diff}`, body: d.note, link: '/admin/shifts', permission: 'reports.view' });
      return shiftSummary(tx, s.id);
    });
  }
  @Api('reports.view', 'سجل الورديات') @Get('shifts')
  shifts(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const rows = await tx.cashierSession.findMany({ orderBy: { openedAt: 'desc' }, ...page(q) });
      const out = []; for (const r of rows) out.push(await shiftSummary(tx, r.id));
      return { total: await tx.cashierSession.count(), items: out };
    });
  }

  @Api('public', 'التحقق من صحة فاتورة عبر رمز QR') @Get('verify/:token')
  async verify(@Param('token') token: string) {
    const s = await this.db.client.sale.findUnique({ where: { verifyToken: token }, include: { items: { select: { name: true, qty: true, netTotal: true } } } });
    if (!s) throw notFound('لا توجد فاتورة بهذا الرمز', 'No invoice matches this code');
    const store = await this.db.client.store.findFirst({ where: { orgId: s.orgId, isPrimary: true }, include: { settings: true } });
    return { number: s.number, status: s.status, total: s.total, refunded: s.refunded, soldAt: s.soldAt, items: s.items, store: { name: store?.name, logoId: store?.settings?.logoId, primaryColor: store?.settings?.primaryColor, currencyLabelAr: store?.settings?.currencyLabelAr, currencyLabelEn: store?.settings?.currencyLabelEn, decimals: store?.settings?.decimals } };
  }
}

export async function shiftSummary(tx: Tx, id: string) {
  const s = await tx.cashierSession.findUniqueOrThrow({ where: { id } });
  const u = await tx.user.findUnique({ where: { id: s.userId }, select: { name: true } });
  const g = await tx.payment.groupBy({ by: ['method', 'direction'], where: { sessionId: id }, _sum: { amount: true } });
  const sum = (m: PaymentMethod, dir: 'IN' | 'OUT') => D(g.find((x) => x.method === m && x.direction === dir)?._sum.amount);
  const sales = await tx.sale.aggregate({ where: { sessionId: id, status: 'COMPLETED' }, _count: true, _sum: { total: true, due: true } });
  const expected = D(s.openingBalance).plus(sum('CASH', 'IN')).minus(sum('CASH', 'OUT'));
  return { ...s, user: u?.name ?? '', invoices: sales._count, salesTotal: D(sales._sum.total), credit: D(sales._sum.due), cashIn: sum('CASH', 'IN'), cashOut: sum('CASH', 'OUT'), card: sum('CARD', 'IN').minus(sum('CARD', 'OUT')), electronic: sum('ELECTRONIC', 'IN').minus(sum('ELECTRONIC', 'OUT')), expectedCash: s.status === 'CLOSED' ? D(s.expectedCash) : expected };
}
