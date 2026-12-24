'use client';
import Dexie, { type Table } from 'dexie';

export interface PosItem { id: string; productId: string; name: string; nameEn: string; label: string; colorHex: string; sku: string; barcodes: string[]; categoryId: string | null; unit: string; image: string | null; price: number; listPrice: number; wholesalePrice: number | null; onHand: number; available: number }
export interface QueuedSale { key: string; userId: string; orgId: string; payload: any; receipt: any; createdAt: number; state: 'pending' | 'error'; error?: string }
class PosDb extends Dexie {
  items!: Table<PosItem & { orgId: string }, string>; queue!: Table<QueuedSale, string>; kv!: Table<{ k: string; v: any }, string>;
  constructor() { super('rufuf-pos'); this.version(1).stores({ items: 'id, orgId, *barcodes, sku', queue: 'key, state, createdAt', kv: 'k' }); }
}
export const pdb = new PosDb();
export const kvGet = async <T>(k: string): Promise<T | undefined> => (await pdb.kv.get(k).catch(() => undefined))?.v;
export const kvSet = (k: string, v: any) => pdb.kv.put({ k, v }).catch(() => {});
export async function saveCatalog(orgId: string, items: PosItem[]) { await pdb.transaction('rw', pdb.items, async () => { await pdb.items.clear(); await pdb.items.bulkPut(items.map((i) => ({ ...i, orgId }))); }); }

/**
 * سياسة البيع دون اتصال: يُسمح ببيع نسبة من الكمية المتاحة عند آخر مزامنة (offlineMaxPercent)،
 * مطروحاً منها ما بيع على هذا الجهاز ولم يُزامن بعد. الباقي هامش للأجهزة الأخرى والمتجر الإلكتروني.
 */
export function offlineAllowance(available: number, percent: number, queuedQty: number) { return Math.max(0, Math.floor((Math.max(0, available) * percent) / 100) - queuedQty); }
export async function queuedQty(): Promise<Map<string, number>> { const m = new Map<string, number>(); for (const q of await pdb.queue.toArray()) for (const i of q.payload.items) m.set(i.variantId, (m.get(i.variantId) ?? 0) + Number(i.qty)); return m; }
