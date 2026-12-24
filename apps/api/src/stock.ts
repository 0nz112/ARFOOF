import type { MovementType } from '@prisma/client';
import { D } from '@rufuf/shared';
import { emit, Tx } from './db';
import { AppError, bad, Ctx } from './http';

type Who = Pick<Ctx, 'orgId'> & { userId?: string | null };
export interface Move { warehouseId: string; variantId: string; type: MovementType; qty: number | string; unitCost?: number | string; reason?: string; refType?: string; refId?: string; expiresAt?: Date | null; batchNo?: string }

/** الطريق الوحيد لتغيير الكميات. المشغل في قاعدة البيانات يحدّث الرصيد ويرفض النقص ما لم يُسمح به صراحة */
export async function moveStock(tx: Tx, c: Who, moves: Move[], o: { allowNegative?: boolean } = {}) {
  const sorted = [...moves].filter((m) => !D(m.qty).isZero()).sort((a, b) => (a.variantId + a.warehouseId < b.variantId + b.warehouseId ? -1 : 1)); // ترتيب ثابت يمنع التعارض المتبادل
  if (o.allowNegative) await tx.$queryRaw`SELECT set_config('app.allow_negative', 'on', true)`;
  const out: { variantId: string; balance: number }[] = [];
  for (const m of sorted) {
    const r = await tx.stockMovement.create({ data: { warehouseId: m.warehouseId, variantId: m.variantId, type: m.type, qty: String(m.qty), unitCost: String(m.unitCost ?? 0), reason: m.reason ?? '', refType: m.refType ?? '', refId: m.refId ?? '', userId: c.userId ?? null } });
    out.push({ variantId: m.variantId, balance: r.balanceAfter.toNumber() });
    if (D(m.qty).gt(0)) {
      if (m.expiresAt || m.batchNo) await tx.stockBatch.create({ data: { warehouseId: m.warehouseId, variantId: m.variantId, qty: String(m.qty), expiresAt: m.expiresAt ?? null, batchNo: m.batchNo ?? '' } });
    } else {
      // الأقرب انتهاءً يُصرف أولاً FEFO
      let left = D(m.qty).neg();
      for (const b of await tx.stockBatch.findMany({ where: { variantId: m.variantId, warehouseId: m.warehouseId, qty: { gt: 0 } }, orderBy: [{ expiresAt: 'asc' }] })) {
        if (left.lte(0)) break;
        const take = left.lt(D(b.qty)) ? left : D(b.qty);
        await tx.stockBatch.update({ where: { id: b.id }, data: { qty: { decrement: take.toString() } } });
        left = left.minus(take);
      }
    }
  }
  if (o.allowNegative) await tx.$queryRaw`SELECT set_config('app.allow_negative', '', true)`;
  await afterStockChange(tx, c.orgId, sorted.map((m) => m.variantId), sorted.some((m) => D(m.qty).lt(0)));
  return out;
}

export async function reserve(tx: Tx, warehouseId: string, items: { variantId: string; qty: number | string }[]) {
  for (const i of [...items].sort((a, b) => (a.variantId < b.variantId ? -1 : 1))) {
    const n = await tx.$executeRaw`UPDATE "Inventory" SET reserved = reserved + ${String(i.qty)}::numeric, "updatedAt" = now() WHERE "warehouseId" = ${warehouseId} AND "variantId" = ${i.variantId} AND "onHand" - reserved >= ${String(i.qty)}::numeric`;
    if (!n) throw new AppError('INSUFFICIENT_STOCK', 409, 'الكمية المتاحة لا تكفي', 'Not enough stock available', { variantId: i.variantId });
  }
}
/** يحرر حجوزات الطلب الفعالة مرة واحدة فقط ويعيد ما حُرر */
export async function closeReservations(tx: Tx, orderId: string, status: 'RELEASED' | 'CONSUMED') {
  const rows = await tx.stockReservation.findMany({ where: { orderId, status: 'ACTIVE' }, orderBy: { variantId: 'asc' } });
  const done: typeof rows = [];
  for (const r of rows) {
    const { count } = await tx.stockReservation.updateMany({ where: { id: r.id, status: 'ACTIVE' }, data: { status } });
    if (!count) continue;
    await tx.$executeRaw`UPDATE "Inventory" SET reserved = reserved - ${r.qty.toString()}::numeric, "updatedAt" = now() WHERE "warehouseId" = ${r.warehouseId} AND "variantId" = ${r.variantId}`;
    done.push(r);
  }
  return done;
}

export async function afterStockChange(tx: Tx, orgId: string, variantIds: string[], decreased: boolean) {
  const ids = [...new Set(variantIds)];
  if (!ids.length) return;
  if (decreased) {
    const low = await tx.$queryRaw<{ id: string; variantId: string; name: string; avail: number }[]>`
      SELECT p.id, v.id AS "variantId", p."nameAr" || CASE WHEN v.color || v.size <> '' THEN ' (' || concat_ws(' / ', nullif(v.color, ''), nullif(v.size, '')) || ')' ELSE '' END AS name, sum(i."onHand" - i.reserved)::float AS avail
      FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId" JOIN "Inventory" i ON i."variantId" = v.id
      WHERE v.id = ANY(${ids}) AND p."minStock" > 0 GROUP BY p.id, v.id HAVING sum(i."onHand" - i.reserved) <= p."minStock"`;
    for (const p of low) {
      const since = new Date(Date.now() - 12 * 3600_000);
      if (await tx.notification.findFirst({ where: { type: 'low_stock', link: `/admin/products/${p.id}`, title: `المخزون منخفض: ${p.name}`, createdAt: { gt: since } } })) continue;
      await notify(tx, orgId, { type: 'low_stock', title: `المخزون منخفض: ${p.name}`, body: `المتاح للبيع الآن ${p.avail}`, link: `/admin/products/${p.id}`, permission: 'inventory.view' });
    }
  }
  for (let i = 0; i < ids.length; i += 100) await emit(tx, orgId, 'stock', { variantIds: ids.slice(i, i + 100) });
}
export async function notify(tx: Tx, orgId: string, n: { type: string; title: string; body?: string; link?: string; permission?: string }) {
  await tx.notification.create({ data: { type: n.type, title: n.title, body: n.body ?? '', link: n.link ?? '', permission: n.permission ?? '' } });
  await emit(tx, orgId, 'notification', { type: n.type, title: n.title }, n.permission ? [n.permission] : []);
}

export async function warehouseFor(tx: Tx, c: Ctx, warehouseId?: string | null) {
  const w = warehouseId ? await tx.warehouse.findUnique({ where: { id: warehouseId } })
    : (c.branchId ? await tx.warehouse.findFirst({ where: { branchId: c.branchId, isActive: true }, orderBy: { isDefault: 'desc' } }) : null)
      ?? await tx.warehouse.findFirst({ where: { isActive: true }, orderBy: [{ isDefault: 'desc' }, { id: 'asc' }] });
  if (!w || !w.isActive) throw bad('NO_WAREHOUSE', 'لا يوجد مخزن فعال', 'No active warehouse');
  return w;
}
export async function getSettings(tx: Tx) {
  const s = await tx.store.findFirstOrThrow({ where: { isPrimary: true }, include: { settings: true } });
  return { store: s, settings: s.settings! };
}
export const variantLabel = (v: { color: string; size: string }) => [v.color, v.size].filter(Boolean).join(' / ');
export const itemName = (p: { nameAr: string }, v: { color: string; size: string }) => p.nameAr + (variantLabel(v) ? ` (${variantLabel(v)})` : '');
