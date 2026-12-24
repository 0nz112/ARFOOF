import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { D, normalizeIraqiPhone } from '@rufuf/shared';
import { z } from 'zod';
import { Db, Prisma } from './db';
import { Api, audit, bad, C, Ctx, notFound, page, zId, zMoney, zName, zText } from './http';
import { openSession } from './sales';

const zCustomer = z.object({ name: zName, phone: z.string().trim().min(4).max(30), email: zText(120), governorate: zText(60), city: zText(100), address: zText(300), notes: zText(2000), isWholesale: z.boolean().default(false), creditLimit: zMoney.nullish() });
const zCoupon = z.object({ code: z.string().trim().toUpperCase().regex(/^[\p{L}\p{N}_-]{3,30}$/u), type: z.enum(['FIXED', 'PERCENT']), value: z.coerce.number().positive(), minTotal: zMoney.default(0), maxDiscount: zMoney.nullish(), customerId: zId.nullish(), usageLimit: z.coerce.number().int().positive().nullish(), startsAt: z.coerce.date().nullish(), endsAt: z.coerce.date().nullish(), isActive: z.boolean().default(true) });

@Controller()
export class CrmController {
  constructor(private db: Db) {}
  @Api(['customers.manage', 'pos.use'], 'الزبائن. q, due=1') @Get('customers')
  list(@C() c: Ctx, @Query() q: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const where: Prisma.CustomerWhereInput = { ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: normalizeIraqiPhone(q.q) ?? q.q } }] } : {}), ...(q.due ? { balance: { gt: 0 } } : {}) };
      return { total: await tx.customer.count({ where }), items: await tx.customer.findMany({ where, orderBy: q.sort === 'spent' ? { totalSpent: 'desc' } : { id: 'desc' }, ...page(q) }) };
    });
  }
  private data(d: z.infer<typeof zCustomer>) { return { ...d, creditLimit: d.creditLimit ?? null, phone: normalizeIraqiPhone(d.phone) ?? d.phone }; }
  @Api(['customers.manage', 'pos.use'], 'إضافة زبون', zCustomer) @Post('customers')
  add(@C() c: Ctx, @Body() d: any) { return this.db.tenant(c.orgId, (tx) => tx.customer.create({ data: { ...this.data(d), ...(c.perms.has('customers.manage') ? {} : { isWholesale: false, creditLimit: null }) } })); }
  @Api('customers.manage', 'تعديل زبون', zCustomer) @Put('customers/:id')
  set(@C() c: Ctx, @Param('id') id: string, @Body() d: any) { return this.db.tenant(c.orgId, async (tx) => { const r = await tx.customer.update({ where: { id }, data: this.data(d) }); await audit(tx, c, 'customer.update', 'customer', id, { name: r.name, creditLimit: r.creditLimit, isWholesale: r.isWholesale }); return r; }); }
  @Api('customers.manage', 'ملف الزبون: مشترياته وطلباته ودفعاته ونقاطه') @Get('customers/:id')
  one(@C() c: Ctx, @Param('id') id: string) {
    return this.db.tenant(c.orgId, async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id } }); if (!customer) throw notFound('الزبون غير موجود', 'Customer not found');
      return { customer, sales: await tx.sale.findMany({ where: { customerId: id }, orderBy: { soldAt: 'desc' }, take: 50, select: { id: true, number: true, channel: true, status: true, total: true, due: true, refunded: true, soldAt: true } }), orders: await tx.order.findMany({ where: { customerId: id }, orderBy: { id: 'desc' }, take: 50, select: { id: true, number: true, status: true, total: true, createdAt: true } }), payments: await tx.payment.findMany({ where: { customerId: id }, orderBy: { id: 'desc' }, take: 50 }), loyalty: await tx.loyaltyTransaction.findMany({ where: { customerId: id }, orderBy: { id: 'desc' }, take: 50 }) };
    });
  }
  @Api(['customers.manage'], 'قبض دين من زبون، يوزع على أقدم الفواتير', z.object({ amount: z.coerce.number().positive(), method: z.enum(['CASH', 'CARD', 'ELECTRONIC']).default('CASH'), reference: zText(100) })) @Post('customers/:id/payments')
  pay(@C() c: Ctx, @Param('id') id: string, @Body() d: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${id} FOR UPDATE`;
      const cu = await tx.customer.findUnique({ where: { id } }); if (!cu) throw notFound();
      if (D(d.amount).gt(D(cu.balance))) throw bad('OVERPAY', `المبلغ أكبر من دين الزبون (${cu.balance})`, `Amount is more than the customer owes (${cu.balance})`);
      const session = await openSession(tx, c); let left = D(d.amount);
      for (const s of await tx.sale.findMany({ where: { customerId: id, due: { gt: 0 }, status: 'COMPLETED' }, orderBy: { soldAt: 'asc' } })) {
        if (left.lte(0)) break; const take = left.lt(D(s.due)) ? left : D(s.due);
        await tx.sale.update({ where: { id: s.id }, data: { due: { decrement: take.toString() } } }); left = left.minus(take);
      }
      const p = await tx.payment.create({ data: { method: d.method, amount: d.amount, customerId: id, sessionId: session?.id, userId: c.userId, reference: d.reference || 'تسديد دين' } });
      const r = await tx.customer.update({ where: { id }, data: { balance: { decrement: d.amount } } });
      await audit(tx, c, 'customer.payment', 'customer', id, { name: cu.name, amount: d.amount });
      return { payment: p, balance: r.balance };
    });
  }

  @Api('coupons.manage', 'الكوبونات') @Get('coupons')
  coupons(@C() c: Ctx) { return this.db.tenant(c.orgId, async (tx) => { const items = await tx.coupon.findMany({ orderBy: { id: 'desc' } }); const cs = new Map((await tx.customer.findMany({ where: { id: { in: items.map((i) => i.customerId!).filter(Boolean) } } })).map((x) => [x.id, x.name])); return items.map((i) => ({ ...i, customer: cs.get(i.customerId ?? '') ?? null })); }); }
  private cp(d: any) { if (d.type === 'PERCENT' && d.value > 100) throw bad('PERCENT', 'النسبة لا تتجاوز 100', 'Percentage cannot exceed 100'); return { ...d, maxDiscount: d.maxDiscount ?? null, customerId: d.customerId || null, usageLimit: d.usageLimit ?? null, startsAt: d.startsAt ?? null, endsAt: d.endsAt ?? null }; }
  @Api('coupons.manage', 'إضافة كوبون', zCoupon) @Post('coupons')
  addCoupon(@C() c: Ctx, @Body() d: any) { return this.db.tenant(c.orgId, (tx) => tx.coupon.create({ data: this.cp(d) })); }
  @Api('coupons.manage', 'تعديل كوبون', zCoupon) @Put('coupons/:id')
  setCoupon(@C() c: Ctx, @Param('id') id: string, @Body() d: any) { return this.db.tenant(c.orgId, (tx) => tx.coupon.update({ where: { id }, data: this.cp(d) })); }
  @Api('coupons.manage', 'حذف كوبون لم يُستخدم، أو إيقافه') @Delete('coupons/:id')
  delCoupon(@C() c: Ctx, @Param('id') id: string) { return this.db.tenant(c.orgId, async (tx) => { const x = await tx.coupon.findUnique({ where: { id } }); if (!x) throw notFound(); return x.usedCount ? tx.coupon.update({ where: { id }, data: { isActive: false } }) : tx.coupon.delete({ where: { id } }); }); }
}
