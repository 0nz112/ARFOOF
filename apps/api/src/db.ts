import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import Decimal from 'decimal.js';

export type Tx = Prisma.TransactionClient;
export { Prisma, Decimal };

// القيم المالية تحسب وتخزن عشرية دقيقة، وتتحول إلى رقم فقط عند إرسالها كـ JSON للعرض
for (const C of [Prisma.Decimal, Decimal] as any[]) C.prototype.toJSON = function () { return this.toNumber(); };

@Injectable()
export class Db implements OnModuleDestroy {
  /** يتصل بصلاحية المالك: للمصادقة والمهام العامة فقط. كود المتاجر يمر عبر tenant() */
  readonly client = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: Number(process.env.DB_POOL ?? 15) }) });

  /** كل عمل يخص متجراً يجري داخل معاملة بدور retail_app المقيد بـ RLS على orgId */
  async tenant<T>(orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!orgId) throw new Error('tenant context required');
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.client.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.org_id', ${orgId}, true), set_config('role', 'retail_app', true)`;
          return fn(tx);
        }, { timeout: 30000, maxWait: 15000 });
      } catch (e: any) {
        const deadlock = e?.code === 'P2034' || /40P01|40001|deadlock/i.test(String(e?.meta?.code ?? '') + String(e?.message ?? ''));
        if (!deadlock || attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1) + Math.random() * 40));
      }
    }
  }
  onModuleDestroy() { return this.client.$disconnect(); }
}

export async function nextNumber(tx: Tx, key: string): Promise<number> {
  const r = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter"("orgId", key, value) VALUES (current_setting('app.org_id'), ${key}, 1)
    ON CONFLICT ("orgId", key) DO UPDATE SET value = "Counter".value + 1 RETURNING value`;
  return r[0].value;
}
export const pad = (n: number, w = 6) => String(n).padStart(w, '0');

/** إشعار لحظي عبر PostgreSQL NOTIFY: يصل فقط بعد نجاح المعاملة، ويعمل مع أكثر من نسخة خادم */
export async function emit(tx: Tx, orgId: string, event: string, data: unknown = {}, perms: string[] = []) {
  await tx.$queryRaw`SELECT pg_notify('rufuf', ${JSON.stringify({ orgId, event, data, perms })})::text`;
}
