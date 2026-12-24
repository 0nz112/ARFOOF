import { Body, Controller, Get, Injectable, Param, Post, Put, Query } from '@nestjs/common';
import type { OrderStatus } from '@prisma/client';
import { D, ORDER_FLOW, ORDER_STATUS } from '@rufuf/shared';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { Db, emit, nextNumber, pad, Prisma, Tx } from './db';
import { Api, audit, bad, C, can, Ctx, forbidden, notFound, page, zId, zMoney, zQty, zText } from './http';
import { closeReservations, afterStockChange, itemName, moveStock, reserve } from './stock';
import { earnPoints, openSession, SalesService } from './sales';

const ST = z.enum(['NEW', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURNED']);
const zEdit = z.object({ customerName: z.string().trim().min(2).max(200), phone: z.string().trim().min(5).max(30), governorate: zText(60), city: zText(100), address: zText(300), landmark: zText(200), note: zText(500), deliveryFee: zMoney, discount: zMoney, items: z.array(z.object({ variantId: zId, qty: zQty, unitPrice: zMoney.nullish() })).min(1).max(200) });
const EDITABLE: OrderStatus[] = ['NEW', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'READY'];

@Injectable()
export class OrdersService {
  constructor(private db: Db, private sales: SalesService) {}

  async get(tx: Tx, id: string) {
    const o = await tx.order.findUnique({ where: { id }, include: { items: { orderBy: { id: 'asc' } }, history: { orderBy: { id: 'asc' } }, sale: { select: { id: true, number: true } }, reservations: { where: { status: 'ACTIVE' } } } });
    if (!o) throw notFound('الطلب غير موجود', 'Order not found');
    const us = new Map((await tx.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const imgs = await tx.productVariant.findMany({ where: { id: { in: o.items.map((i) => i.variantId) } }, select: { id: true, product: { select: { images: { take: 1, orderBy: { sort: 'asc' } } } } } });
    const im = new Map(imgs.map((v) => [v.id, v.product.images[0]?.assetId ?? null]));
    return { ...o, items: o.items.map((i) => ({ ...i, image: im.get(i.variantId) ?? null })), assignedTo: us.get(o.assignedToId ?? '') ?? '', history: o.history.map((h) => ({ ...h, user: us.get(h.userId ?? '') ?? '' })) };
  }

  /** تغيير الحالة. الإيراد وخصم المخزون يُسجلان مرة واحدة فقط عند «تم التسليم» */
  async setStatus(tx: Tx, c: Pick<Ctx, 'orgId'> & Partial<Ctx>, id: string, to: OrderStatus, note = '') {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
    const o = await tx.order.findUnique({ where: { id }, include: { items: true } });
    if (!o) throw notFound('الطلب غير موجود', 'Order not found');
    if (o.status === to) return o;
    if (!ORDER_FLOW[o.status].includes(to)) throw bad('BAD_STATUS', `لا يمكن الانتقال من «${ORDER_STATUS[o.status][0]}» إلى «${ORDER_STATUS[to][0]}»`, `Cannot go from “${ORDER_STATUS[o.status][1]}” to “${ORDER_STATUS[to][1]}”`);
    if (to === 'CONFIRMED') await tx.stockReservation.updateMany({ where: { orderId: id, status: 'ACTIVE' }, data: { expiresAt: null } });
    if (to === 'CANCELLED') {
      const rel = await closeReservations(tx, id, 'RELEASED');
      if (o.couponId) await tx.coupon.updateMany({ where: { id: o.couponId, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
      await afterStockChange(tx, c.orgId, rel.map((r) => r.variantId), false);
    }
    if (to === 'DELIVERED') await this.recognize(tx, c, o);
    if (to === 'RETURNED') {
      const sale = await tx.sale.findUniqueOrThrow({ where: { orderId: id }, include: { items: true } });
      const left = sale.items.filter((i) => D(i.returnedQty).lt(D(i.qty)));
      if (left.length) await this.sales.makeReturn(tx, c as Ctx, { saleId: sale.id, items: left.map((i) => ({ saleItemId: i.id, qty: D(i.qty).minus(D(i.returnedQty)).toNumber() })), reason: note || `إرجاع الطلب ${o.number}`, refundMethod: 'CASH', restock: true });
    }
    const u = await tx.order.update({ where: { id }, data: { status: to, seenAt: o.seenAt ?? new Date() } });
    await tx.orderStatusHistory.create({ data: { orderId: id, status: to, note, userId: c.userId ?? null } });
    if (c.userId) await audit(tx, c as Ctx, 'order.status', 'order', id, { number: o.number, from: o.status, to, note });
    await emit(tx, c.orgId, 'order.updated', { orderId: id, status: to });
    return u;
  }

  private async recognize(tx: Tx, c: Pick<Ctx, 'orgId'> & Partial<Ctx>, o: Prisma.OrderGetPayload<{ include: { items: true } }>) {
    const wh = await tx.warehouse.findFirstOrThrow({ where: { sellsOnline: true } });
    const held = await closeReservations(tx, o.id, 'CONSUMED');
    const warehouseId = held[0]?.warehouseId ?? wh.id;
    const w = await tx.warehouse.findUniqueOrThrow({ where: { id: warehouseId } });
    const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: o.items.map((i) => i.variantId) } } })).map((v) => [v.id, v]));
    const goods = D(o.subtotal).minus(D(o.discount)); let left = goods;
    const session = c.userId ? await openSession(tx, c as Ctx) : null;
    const items = o.items.map((i, k) => {
      const net = k === o.items.length - 1 ? left : D(o.subtotal).isZero() ? D(0) : D(i.total).mul(goods).div(D(o.subtotal)).toDecimalPlaces(2); left = left.minus(net);
      return { variantId: i.variantId, name: i.name, sku: i.sku, qty: i.qty, unitPrice: i.unitPrice, total: i.total, netTotal: net.toString(), unitCost: vs.get(i.variantId)?.costPrice ?? 0 };
    });
    const sale = await tx.sale.create({ data: { number: 'S-' + pad(await nextNumber(tx, 'sale')), channel: 'ONLINE', branchId: w.branchId, warehouseId, sessionId: session?.id, cashierId: c.userId, customerId: o.customerId, orderId: o.id, subtotal: o.subtotal, discount: o.discount, couponId: o.couponId, deliveryFee: o.deliveryFee, total: o.total, received: o.total, costTotal: items.reduce((s, i) => s.plus(D(i.unitCost).mul(D(i.qty))), D(0)).toString(), idempotencyKey: `order:${o.id}`, verifyToken: randomBytes(12).toString('base64url'), note: o.number,
      items: { create: items }, payments: { create: D(o.total).gt(0) ? [{ method: 'CASH' as const, amount: o.total, orderId: o.id, customerId: o.customerId, sessionId: session?.id, userId: c.userId, reference: `COD ${o.number}` }] : [] } } });
    await moveStock(tx, c, items.map((i) => ({ warehouseId, variantId: i.variantId, type: 'ORDER', qty: i.qty.neg().toString(), unitCost: i.unitCost.toString(), refType: 'order', refId: o.id, reason: o.number })));
    for (const i of o.items) { const v = vs.get(i.variantId); if (v) await tx.product.update({ where: { id: v.productId }, data: { soldCount: { increment: i.qty } } }); }
    if (o.customerId) { await tx.customer.update({ where: { id: o.customerId }, data: { totalSpent: { increment: o.total } } }); await earnPoints(tx, o.customerId, sale.id, goods.toString()); }
    await emit(tx, c.orgId, 'sale', { saleId: sale.id });
  }

  /** مهمة دورية: طلبات لم تؤكد حتى انتهت مدة حجزها تُلغى وتعود كميتها للبيع */
  async expire() {
    const rows = await this.db.client.stockReservation.findMany({ where: { status: 'ACTIVE', expiresAt: { lt: new Date() } }, select: { orderId: true, orgId: true }, distinct: ['orderId'], take: 200 });
    for (const r of rows) await this.db.tenant(r.orgId, async (tx) => {
      const o = await tx.order.findUnique({ where: { id: r.orderId } });
      if (o && (o.status === 'NEW' || o.status === 'PENDING_CONFIRMATION')) await this.setStatus(tx, { orgId: r.orgId }, r.orderId, 'CANCELLED', 'انتهت مدة حجز الكمية دون تأكيد');
    });
    return rows.length;
  }
}

@Controller('orders')
export class OrdersController {
  constructor(private db: Db, private svc: OrdersService) {}
  private scope(c: Ctx): Prisma.OrderWhereInput { return can(c, 'orders.view') || can(c, 'orders.manage') ? {} : { assignedToId: c.userId }; }

  @Api(['orders.view', 'orders.manage', 'orders.deliver'], 'الطلبات الإلكترونية. status, q. موظف التوصيل يرى المسند إليه فقط') @Get()
  list(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const t = String(q.q ?? '').trim(), where: Prisma.OrderWhereInput = { ...this.scope(c), ...(q.status === 'open' ? { status: { notIn: ['DELIVERED', 'CANCELLED', 'RETURNED'] } } : q.status ? { status: q.status } : {}), ...(t ? { OR: [{ number: { contains: t, mode: 'insensitive' } }, { phone: { contains: t } }, { customerName: { contains: t } }] } : {}) };
      const g = await tx.order.groupBy({ by: ['status'], where: this.scope(c), _count: true });
      return { total: await tx.order.count({ where }), counts: Object.fromEntries(g.map((x) => [x.status, x._count])), items: await tx.order.findMany({ where, orderBy: { id: 'desc' }, include: { items: true }, ...page(q) }) };
    });
  }
  @Api(['orders.view', 'orders.manage'], 'عداد الطلبات الجديدة') @Get('new-count')
  count(@C() c: Ctx) { return this.db.tenant(c.orgId, async (tx) => ({ count: await tx.order.count({ where: { status: 'NEW' } }) })); }
  @Api('orders.manage', 'موظفو التوصيل') @Get('couriers')
  couriers(@C() c: Ctx) { return this.db.tenant(c.orgId, (tx) => tx.user.findMany({ where: { isActive: true, role: { permissions: { some: { permissionKey: 'orders.deliver' } } } }, select: { id: true, name: true, phone: true, role: { select: { key: true } } } })); }
  @Api(['orders.view', 'orders.manage', 'orders.deliver'], 'طلب واحد') @Get(':id')
  one(@C() c: Ctx, @Param('id') id: string) {
    return this.db.tenant(c.orgId, async (tx) => { if (!(await tx.order.findFirst({ where: { id, ...this.scope(c) } }))) throw notFound('الطلب غير موجود', 'Order not found'); return this.svc.get(tx, id); });
  }
  @Api(['orders.manage', 'orders.deliver'], 'تغيير حالة الطلب', z.object({ status: ST, note: zText(300) })) @Post(':id/status')
  status(@C() c: Ctx, @Param('id') id: string, @Body() d: { status: OrderStatus; note: string }) {
    return this.db.tenant(c.orgId, async (tx) => {
      if (!can(c, 'orders.manage')) {
        const o = await tx.order.findFirst({ where: { id, assignedToId: c.userId } });
        if (!o || !['OUT_FOR_DELIVERY', 'DELIVERED'].includes(d.status)) throw forbidden();
      }
      if (d.status === 'RETURNED' && !can(c, 'sales.return') && !can(c, 'orders.manage')) throw forbidden();
      await this.svc.setStatus(tx, c, id, d.status, d.note); return this.svc.get(tx, id);
    });
  }
  @Api('orders.manage', 'إسناد الطلب إلى موظف توصيل', z.object({ userId: zId.nullable() })) @Post(':id/assign')
  assign(@C() c: Ctx, @Param('id') id: string, @Body() d: { userId: string | null }) {
    return this.db.tenant(c.orgId, async (tx) => {
      if (d.userId && !(await tx.user.findUnique({ where: { id: d.userId } }))) throw notFound();
      await tx.order.update({ where: { id }, data: { assignedToId: d.userId } }); await emit(tx, c.orgId, 'order.updated', { orderId: id }); return this.svc.get(tx, id);
    });
  }
  @Api('orders.manage', 'تعديل الطلب قبل خروجه للتوصيل، مع إعادة ضبط الحجز', zEdit) @Put(':id')
  edit(@C() c: Ctx, @Param('id') id: string, @Body() d: z.infer<typeof zEdit>) {
    return this.db.tenant(c.orgId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      const o = await tx.order.findUnique({ where: { id }, include: { items: true, reservations: { where: { status: 'ACTIVE' } } } });
      if (!o) throw notFound();
      if (!EDITABLE.includes(o.status)) throw bad('ORDER_LOCKED', 'لا يمكن تعديل الطلب في هذه الحالة', 'This order can no longer be edited');
      const vs = new Map((await tx.productVariant.findMany({ where: { id: { in: d.items.map((i) => i.variantId) } }, include: { product: true } })).map((v) => [v.id, v]));
      const items = d.items.map((i) => {
        const v = vs.get(i.variantId); if (!v) throw notFound('المنتج غير موجود', 'Product not found');
        const old = o.items.find((x) => x.variantId === i.variantId);
        const list = D(old?.unitPrice ?? v.salePrice ?? v.price), price = i.unitPrice != null && !D(i.unitPrice).eq(list) ? (can(c, 'pos.price_override') ? D(i.unitPrice) : (() => { throw forbidden(); })()) : list;
        return { variantId: v.id, name: itemName(v.product, v), sku: v.sku, qty: i.qty, unitPrice: price.toString(), total: price.mul(i.qty).toString() };
      });
      const subtotal = items.reduce((s, i) => s.plus(i.total), D(0));
      if (D(d.discount).gt(subtotal)) throw bad('DISCOUNT', 'الخصم أكبر من قيمة المنتجات', 'Discount is more than the items total');
      const wh = o.reservations[0]?.warehouseId ?? (await tx.warehouse.findFirstOrThrow({ where: { sellsOnline: true } })).id, expiresAt = o.reservations[0]?.expiresAt ?? null;
      const before = await closeReservations(tx, id, 'RELEASED');
      await reserve(tx, wh, items);
      await tx.stockReservation.createMany({ data: items.map((i) => ({ orderId: id, warehouseId: wh, variantId: i.variantId, qty: i.qty, expiresAt })) });
      await tx.orderItem.deleteMany({ where: { orderId: id } });
      const { items: _i, ...head } = d;
      await tx.order.update({ where: { id }, data: { ...head, subtotal: subtotal.toString(), total: subtotal.minus(d.discount).plus(d.deliveryFee).toString(), items: { create: items } } });
      await audit(tx, c, 'order.edit', 'order', id, { number: o.number, from: o.total, to: subtotal.minus(d.discount).plus(d.deliveryFee) });
      await afterStockChange(tx, c.orgId, [...before.map((b) => b.variantId), ...items.map((i) => i.variantId)], false);
      await emit(tx, c.orgId, 'order.updated', { orderId: id });
      return this.svc.get(tx, id);
    });
  }
}
