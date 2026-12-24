import { Body, Controller, Delete, Get, Param, Post, Query, Res } from '@nestjs/common';
import { D, PAYMENT_METHOD, formatMoney } from '@rufuf/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { Db, Prisma, Tx } from './db';
import { Api, audit, bad, C, can, Ctx, notFound, page, zId, zText } from './http';
import { getSettings, warehouseFor } from './stock';
import { openSession } from './sales';
import { toXlsx } from './excel';
import { reportPdf } from './pdf';

const isDate = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
export function localToday(tz: string) { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()); }
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

export async function buildReport(tx: Tx, c: Ctx, q: any) {
  const { settings: st } = await getSettings(tx); const tz = st.timezone;
  const to = isDate(q.to) ? q.to : localToday(tz), from = isDate(q.from) ? q.from : addDays(to, -29);
  if (from > to) throw bad('RANGE', 'تاريخ البداية بعد النهاية', 'Start date is after end date');
  const days = (Date.parse(to) - Date.parse(from)) / 864e5 + 1;
  const cat = q.category || null, br = q.branch || null, us = q.cashier || null;
  const profit = can(c, 'reports.profit');

  // تالف ومفقود وفروقات الجرد تدخل في الربح. الإدخال والإخراج اليدوي ADJUSTMENT لا يدخل، فهو نقل كمية لا خسارة
  // كل المؤشرات تُبنى من أسطر الفواتير الصافية، فتبقى متطابقة مهما كانت الفلاتر
  const metrics = async (a: string, b: string) => {
    const range = (col: string) => Prisma.raw(`${col} >= ('${a}'::timestamp AT TIME ZONE '${tz.replace(/'/g, '')}' AT TIME ZONE 'UTC') AND ${col} < (('${b}'::timestamp + interval '1 day') AT TIME ZONE '${tz.replace(/'/g, '')}' AT TIME ZONE 'UTC')`);
    const f = Prisma.sql`(${br}::text IS NULL OR s."branchId" = ${br}) AND (${us}::text IS NULL OR s."cashierId" = ${us})`;
    const inCat = Prisma.sql`(${cat}::text IS NULL OR p."categoryId" IN (WITH RECURSIVE t AS (SELECT id FROM "Category" WHERE id = ${cat} UNION ALL SELECT k.id FROM "Category" k JOIN t ON k."parentId" = t.id) SELECT id FROM t))`;
    const base = Prisma.sql`FROM "SaleItem" i JOIN "Sale" s ON s.id = i."saleId" JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId" WHERE s.status = 'COMPLETED' AND ${range('s."soldAt"')} AND ${f} AND ${inCat}`;
    const rbase = Prisma.sql`FROM "ReturnItem" ri JOIN "Return" r ON r.id = ri."returnId" JOIN "Sale" s ON s.id = r."saleId" JOIN "SaleItem" i ON i.id = ri."saleItemId" JOIN "ProductVariant" v ON v.id = ri."variantId" JOIN "Product" p ON p.id = v."productId" WHERE ${range('r."createdAt"')} AND ${f} AND ${inCat}`;
    const [s] = await tx.$queryRaw<any[]>`SELECT coalesce(sum(i.qty * i."unitPrice"), 0)::text AS gross, coalesce(sum(i."netTotal"), 0)::text AS net, coalesce(sum(i."netTotal") FILTER (WHERE s.channel = 'POS'), 0)::text AS pos, coalesce(sum(i."netTotal") FILTER (WHERE s.channel = 'ONLINE'), 0)::text AS online, coalesce(sum(i.qty * i."unitCost"), 0)::text AS cogs, count(DISTINCT s.id)::int AS invoices, coalesce(sum(i.qty), 0)::float AS units ${base}`;
    const [r] = await tx.$queryRaw<any[]>`SELECT coalesce(sum(ri.amount), 0)::text AS amount, coalesce(sum(ri.qty * i."unitCost"), 0)::text AS cost, count(DISTINCT r.id)::int AS count ${rbase}`;
    const [e] = cat || us ? [{ total: '0' }] : await tx.$queryRaw<any[]>`SELECT coalesce(sum(amount), 0)::text AS total FROM "Expense" s WHERE ${range('s."spentAt"')} AND (${br}::text IS NULL OR s."branchId" = ${br})`;
    const [w] = cat || us ? [{ total: '0' }] : await tx.$queryRaw<any[]>`SELECT coalesce(-sum(m.qty * m."unitCost"), 0)::text AS total FROM "StockMovement" m JOIN "Warehouse" x ON x.id = m."warehouseId" WHERE m.type IN ('DAMAGE', 'LOSS', 'COUNT') AND ${range('m."createdAt"')} AND (${br}::text IS NULL OR x."branchId" = ${br})`;
    const revenue = D(s.net).minus(r.amount), cogs = D(s.cogs).minus(r.cost), gp = revenue.minus(cogs), net = gp.minus(e.total).minus(w.total);
    const n = (x: any) => D(x).toNumber();
    return { m: { gross: n(s.gross), discounts: n(D(s.gross).minus(s.net)), sales: n(s.net), pos: n(s.pos), online: n(s.online), returns: n(r.amount), returnsCount: r.count, revenue: n(revenue), invoices: s.invoices, units: s.units, average: s.invoices ? n(D(s.net).div(s.invoices).toDecimalPlaces(st.decimals)) : 0, expenses: n(e.total), ...(profit ? { cogs: n(cogs), grossProfit: n(gp), stockLoss: n(w.total), netProfit: n(net), margin: revenue.gt(0) ? n(gp.div(revenue).mul(100).toDecimalPlaces(1)) : 0 } : {}) }, base, rbase, range, f };
  };

  const cur = await metrics(from, to), prev = await metrics(addDays(from, -days), addDays(from, -1));
  const trunc = days > 92 ? 'month' : 'day', fmt = days > 92 ? 'YYYY-MM' : 'YYYY-MM-DD';
  const lt = Prisma.raw(`to_char(date_trunc('${trunc}', s."soldAt" AT TIME ZONE 'UTC' AT TIME ZONE '${tz.replace(/'/g, '')}'), '${fmt}')`);
  const raw = await tx.$queryRaw<any[]>`SELECT ${lt} AS day, coalesce(sum(i."netTotal") FILTER (WHERE s.channel = 'POS'), 0)::float AS pos, coalesce(sum(i."netTotal") FILTER (WHERE s.channel = 'ONLINE'), 0)::float AS online, sum(i."netTotal" - i.qty * i."unitCost")::float AS profit ${cur.base} GROUP BY 1 ORDER BY 1`;
  const byDay = new Map(raw.map((r) => [r.day, r])); const series: any[] = [];
  if (trunc === 'day') for (let i = 0; i < days; i++) { const d = addDays(from, i), r = byDay.get(d); series.push({ day: d, pos: r?.pos ?? 0, online: r?.online ?? 0, ...(profit ? { profit: r?.profit ?? 0 } : {}) }); } else series.push(...raw.map((r) => (profit ? r : { day: r.day, pos: r.pos, online: r.online })));
  const prodSel = Prisma.sql`SELECT p.id, p."nameAr" AS name, sum(i.qty)::float AS qty, sum(i."netTotal")::float AS revenue, sum(i."netTotal" - i.qty * i."unitCost")::float AS profit ${cur.base} GROUP BY p.id`;
  const strip = (rows: any[]) => (profit ? rows : rows.map(({ profit: _p, ...r }) => r));
  const top = strip(await tx.$queryRaw<any[]>`${prodSel} ORDER BY qty DESC, revenue DESC LIMIT 10`);
  const bottom = await tx.$queryRaw<any[]>`SELECT p.id, p."nameAr" AS name, coalesce(t.qty, 0)::float AS qty, coalesce(t.revenue, 0)::float AS revenue FROM "Product" p LEFT JOIN (${prodSel}) t ON t.id = p.id WHERE p.status = 'ACTIVE' AND (${cat}::text IS NULL OR p."categoryId" = ${cat}) ORDER BY coalesce(t.qty, 0), p."createdAt" LIMIT 10`;
  const employees = strip(await tx.$queryRaw<any[]>`SELECT u.id, coalesce(u.name, 'المتجر الإلكتروني') AS name, count(DISTINCT s.id)::int AS invoices, sum(i."netTotal")::float AS revenue, sum(i.qty * i."unitPrice" - i."netTotal")::float AS discounts, sum(i."netTotal" - i.qty * i."unitCost")::float AS profit FROM "SaleItem" i JOIN "Sale" s ON s.id = i."saleId" LEFT JOIN "User" u ON u.id = s."cashierId" JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId" WHERE i.id IN (SELECT i.id ${cur.base}) GROUP BY u.id, u.name ORDER BY revenue DESC`);
  const branches = strip(await tx.$queryRaw<any[]>`SELECT b.id, b.name, count(DISTINCT s.id)::int AS invoices, sum(i."netTotal")::float AS revenue, sum(i."netTotal" - i.qty * i."unitCost")::float AS profit FROM "SaleItem" i JOIN "Sale" s ON s.id = i."saleId" JOIN "Branch" b ON b.id = s."branchId" WHERE i.id IN (SELECT i.id ${cur.base}) GROUP BY b.id ORDER BY revenue DESC`);
  const categories = strip(await tx.$queryRaw<any[]>`SELECT k.id, coalesce(k."nameAr", 'بلا قسم') AS name, sum(i.qty)::float AS qty, sum(i."netTotal")::float AS revenue, sum(i."netTotal" - i.qty * i."unitCost")::float AS profit FROM "SaleItem" i JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId" LEFT JOIN "Category" k ON k.id = p."categoryId" WHERE i.id IN (SELECT i.id ${cur.base}) GROUP BY k.id ORDER BY revenue DESC`);
  const payments = await tx.$queryRaw<any[]>`SELECT m.method, sum(CASE WHEN m.direction = 'IN' THEN m.amount ELSE -m.amount END)::float AS amount, count(*)::int AS count FROM "Payment" m LEFT JOIN "Sale" s ON s.id = m."saleId" WHERE m."supplierId" IS NULL AND m."expenseId" IS NULL AND ${cur.range('m."createdAt"')} AND (${br}::text IS NULL OR s."branchId" = ${br}) AND (${us}::text IS NULL OR m."userId" = ${us}) GROUP BY m.method ORDER BY amount DESC`;
  const expenses = await tx.$queryRaw<any[]>`SELECT category AS name, sum(amount)::float AS amount FROM "Expense" s WHERE ${cur.range('s."spentAt"')} AND (${br}::text IS NULL OR s."branchId" = ${br}) GROUP BY category ORDER BY amount DESC`;
  const [bal] = await tx.$queryRaw<any[]>`SELECT (SELECT coalesce(sum(balance), 0) FROM "Customer" WHERE balance > 0)::float AS receivable, (SELECT coalesce(sum(balance), 0) FROM "Supplier" WHERE balance > 0)::float AS payable, (SELECT coalesce(sum(greatest(i."onHand", 0) * v."costPrice"), 0) FROM "Inventory" i JOIN "ProductVariant" v ON v.id = i."variantId")::float AS stock`;
  return { from, to, days, tz, metrics: cur.m, previous: { from: addDays(from, -days), to: addDays(from, -1), ...prev.m }, series, top, bottom, employees, branches, categories, payments, expenses, balances: { receivable: bal.receivable, payable: bal.payable, ...(profit ? { stock: bal.stock } : {}) } };
}

@Controller()
export class ReportsController {
  constructor(private db: Db) {}
  @Api('reports.view', 'التقرير المالي مع المقارنة بالفترة السابقة. from, to (YYYY-MM-DD), branch, cashier, category') @Get('reports')
  report(@C() c: Ctx, @Query() q: any) { return this.db.tenant(c.orgId, (tx) => buildReport(tx, c, q)); }

  @Api('auth', 'لوحة اليوم') @Get('dashboard')
  dashboard(@C() c: Ctx) {
    return this.db.tenant(c.orgId, async (tx) => {
      const { settings: st } = await getSettings(tx); const today = localToday(st.timezone);
      const out: any = {};
      if (can(c, 'reports.view')) {
        const period = async (from: string) => (await buildReport(tx, c, { from, to: today })).metrics;
        const wk = await buildReport(tx, c, { from: addDays(today, -13), to: today });
        out.today = await period(today); out.yesterday = (await buildReport(tx, c, { from: today, to: today })).previous; out.week = await period(addDays(today, -6)); out.month = await period(today.slice(0, 8) + '01'); out.year = await period(today.slice(0, 5) + '01-01');
        out.series = wk.series; out.top = wk.top.slice(0, 5); out.balances = wk.balances;
      }
      if (can(c, 'orders.view')) { const g = await tx.order.groupBy({ by: ['status'], _count: true }); out.orders = Object.fromEntries(g.map((x) => [x.status, x._count])); }
      if (can(c, 'inventory.view')) out.lowStock = await tx.$queryRaw`SELECT v.id AS "variantId", p.id, p."nameAr" || CASE WHEN v.color || v.size <> '' THEN ' (' || concat_ws(' / ', nullif(v.color, ''), nullif(v.size, '')) || ')' ELSE '' END AS name, coalesce(sum(i."onHand" - i.reserved), 0)::float AS available, p."minStock"::float AS min, p.unit FROM "Product" p JOIN "ProductVariant" v ON v."productId" = p.id AND v."isActive" LEFT JOIN "Inventory" i ON i."variantId" = v.id WHERE p.status = 'ACTIVE' GROUP BY p.id, v.id HAVING coalesce(sum(i."onHand" - i.reserved), 0) <= p."minStock" ORDER BY available LIMIT 8`;
      return out;
    });
  }

  @Api('reports.export', 'تصدير التقرير. format=xlsx|pdf مع نفس فلاتر /reports') @Get('reports/export')
  async export(@C() c: Ctx, @Query() q: any, @Res() res: Response) {
    const { r, store } = await this.db.tenant(c.orgId, async (tx) => ({ r: await buildReport(tx, c, q), store: await getSettings(tx) }));
    const m: any = r.metrics, p: any = r.previous, L: [string, string][] = [['gross', 'إجمالي المبيعات قبل الخصم'], ['discounts', 'الخصومات'], ['sales', 'صافي المبيعات'], ['pos', 'مبيعات المحل'], ['online', 'مبيعات المتجر الإلكتروني'], ['returns', 'المرتجعات'], ['revenue', 'الإيراد بعد المرتجعات'], ['cogs', 'تكلفة البضاعة المباعة'], ['grossProfit', 'مجمل الربح'], ['expenses', 'المصروفات'], ['stockLoss', 'تالف ومفقود وفروقات جرد'], ['netProfit', 'صافي الربح']];
    const sum = L.filter(([k]) => m[k] !== undefined).map(([k, l]) => [l, m[k], p[k]] as [string, number, number]);
    const has = m.netProfit !== undefined; const name = `report-${r.from}-${r.to}`;
    const P = (x: any) => (has ? [x.profit] : []), H = has ? ['الربح'] : [];
    const sheets = [
      { name: 'الملخص', head: ['البند', 'الفترة', 'الفترة السابقة'], rows: [...sum, ['عدد الفواتير', m.invoices, p.invoices], ['متوسط الفاتورة', m.average, p.average], ['ديون الزبائن', r.balances.receivable, ''], ['مستحقات الموردين', r.balances.payable, '']] as any[] },
      { name: 'يومي', head: ['التاريخ', 'المحل', 'المتجر الإلكتروني', ...H], rows: r.series.map((x) => [x.day, x.pos, x.online, ...P(x)]) },
      { name: 'المنتجات', head: ['المنتج', 'الكمية', 'المبيعات', ...H], rows: r.top.map((x: any) => [x.name, x.qty, x.revenue, ...P(x)]) },
      { name: 'الأقسام', head: ['القسم', 'الكمية', 'المبيعات', ...H], rows: r.categories.map((x: any) => [x.name, x.qty, x.revenue, ...P(x)]) },
      { name: 'الموظفون', head: ['الموظف', 'الفواتير', 'المبيعات', 'الخصومات', ...H], rows: r.employees.map((x: any) => [x.name, x.invoices, x.revenue, x.discounts, ...P(x)]) },
      { name: 'الفروع', head: ['الفرع', 'الفواتير', 'المبيعات', ...H], rows: r.branches.map((x: any) => [x.name, x.invoices, x.revenue, ...P(x)]) },
      { name: 'طرق الدفع', head: ['الطريقة', 'العمليات', 'المبلغ'], rows: r.payments.map((x) => [PAYMENT_METHOD[x.method]?.[0] ?? x.method, x.count, x.amount]) },
      { name: 'المصروفات', head: ['التصنيف', 'المبلغ'], rows: r.expenses.map((x) => [x.name, x.amount]) },
    ];
    if (q.format === 'pdf') return res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}.pdf"` }).send(await reportPdf(store, r.from, r.to, sheets.filter((s) => s.rows.length && s.name !== 'يومي'), (v) => formatMoney(v, store.settings)));
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` }).send(await toXlsx(sheets));
  }

  @Api(['expenses.manage'], 'المصروفات') @Get('expenses')
  expenses(@C() c: Ctx, @Query() q: any) { return this.db.tenant(c.orgId, async (tx) => { const us = new Map((await tx.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name])); return { total: await tx.expense.count(), items: (await tx.expense.findMany({ orderBy: { spentAt: 'desc' }, ...page(q) })).map((e) => ({ ...e, user: us.get(e.userId) })) }; }); }
  @Api('expenses.manage', 'تسجيل مصروف', z.object({ category: z.string().trim().min(1).max(80), amount: z.coerce.number().positive(), method: z.enum(['CASH', 'CARD', 'ELECTRONIC']).default('CASH'), note: zText(300), branchId: zId.nullish(), fromDrawer: z.boolean().default(false), spentAt: z.coerce.date().nullish() })) @Post('expenses')
  addExpense(@C() c: Ctx, @Body() d: any) {
    return this.db.tenant(c.orgId, async (tx) => {
      const branchId = d.branchId ? (await tx.branch.findUniqueOrThrow({ where: { id: d.branchId } })).id : (await warehouseFor(tx, c)).branchId;
      const session = d.fromDrawer ? await openSession(tx, c) : null; if (d.fromDrawer && !session) throw bad('NO_SESSION', 'لا توجد وردية مفتوحة للصرف من الدرج', 'No open shift to pay from');
      const e = await tx.expense.create({ data: { branchId, category: d.category, amount: d.amount, method: d.method, note: d.note, spentAt: d.spentAt ?? new Date(), userId: c.userId, sessionId: session?.id } });
      await tx.payment.create({ data: { direction: 'OUT', method: d.method, amount: d.amount, expenseId: e.id, sessionId: session?.id, userId: c.userId, reference: d.category } });
      await audit(tx, c, 'expense.create', 'expense', e.id, { category: d.category, amount: d.amount }); return e;
    });
  }
  @Api('expenses.manage', 'حذف مصروف') @Delete('expenses/:id')
  delExpense(@C() c: Ctx, @Param('id') id: string) {
    return this.db.tenant(c.orgId, async (tx) => {
      const e = await tx.expense.findUnique({ where: { id } }); if (!e) throw notFound();
      if (e.sessionId && (await tx.cashierSession.findUnique({ where: { id: e.sessionId } }))?.status === 'CLOSED') throw bad('SHIFT_CLOSED', 'المصروف مرتبط بوردية مغلقة ولا يمكن حذفه', 'This expense belongs to a closed shift');
      await tx.payment.deleteMany({ where: { expenseId: id } }); await tx.expense.delete({ where: { id } }); await audit(tx, c, 'expense.delete', 'expense', id, { category: e.category, amount: e.amount }); return { ok: true };
    });
  }
}
