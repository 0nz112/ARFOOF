import { api, Failure, fetchMe } from '@platform/ui'
import type { createSale, PosStart, Sale, TenantMe, z } from '@platform/validation'
import { clear, createStore, get, set, update } from 'idb-keyval'

export type SaleBody = z.input<typeof createSale>
export interface Waiting { body: SaleBody; at: string; total: number; problem: string | null }
/** What the till may keep: the price list, who is signed in, and unsent sales. Everything is erased at sign-out. */
const store = createStore('sanad-pos', 'kv')
export const LIMIT = { sales: 100, hours: 12 }

export const person = { save: (me: TenantMe) => set('me', { me, at: Date.now() }, store), load: async () => { const s = await get<{ me: TenantMe; at: number }>('me', store); return s && Date.now() - s.at < LIMIT.hours * 3_600_000 ? s.me : undefined } }
export const goods = { save: (userId: string, data: PosStart) => set('start', { userId, data, at: Date.now() }, store), load: async (userId: string) => { const s = await get<{ userId: string; data: PosStart; at: number }>('start', store); return s?.userId === userId && Date.now() - s.at < LIMIT.hours * 3_600_000 ? s.data : undefined } }
export const waiting = async (): Promise<Waiting[]> => (await get<Waiting[]>('queue', store)) ?? []
export const enqueue = (w: Waiting) => update<Waiting[]>('queue', (q = []) => [...q, w], store)
const settle = (key: string, problem: string | null) => update<Waiting[]>('queue', (q = []) => q.flatMap((w) => (w.body.idempotencyKey !== key ? [w] : problem ? [{ ...w, problem }] : [])), store)
export const discard = (key: string) => settle(key, null)
export const retry = (key: string) => update<Waiting[]>('queue', (q = []) => q.map((w) => (w.body.idempotencyKey === key ? { ...w, problem: null } : w)), store)
export const forget = async () => { await clear(store); navigator.serviceWorker?.controller?.postMessage('signed-out') }

let running = false
/**
 * Sends waiting sales, oldest first. Each keeps its own key, so one that did arrive before the connection dropped is
 * not recorded twice. A sale the server refuses stays on the till with the reason until a person deals with it.
 */
export async function sync(): Promise<number> {
  if (running) return 0
  running = true; let sent = 0
  try {
    const ready = (await waiting()).filter((x) => !x.problem)
    // After a restart without internet the till has no fresh security token. Get one first, or every sale is refused.
    if (ready.length) await fetchMe().catch(() => { throw new Failure('NETWORK') })
    for (const w of ready) {
      try { await api<Sale>('POST', '/pos/sales', w.body); await settle(w.body.idempotencyKey, null); sent++ } catch (e) {
        if (!(e instanceof Failure) || ['NETWORK', 'UNAVAILABLE', 'INTERNAL', 'SIGN_IN_REQUIRED', 'BAD_CSRF', 'TOO_MANY_ATTEMPTS'].includes(e.code)) break
        await settle(w.body.idempotencyKey, e.code)
      }
    }
  } catch { /* still offline; the next round tries again */ } finally { running = false }
  return sent
}
