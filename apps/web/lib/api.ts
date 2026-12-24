export class ApiError extends Error {
  constructor(public status: number, public code: string, public ar: string, public en: string, public details?: any) { super(ar); }
}
/** خطأ شبكة: لا رد من الخادم */
export class OfflineError extends Error { constructor() { super('offline'); } }

export async function api<T = any>(path: string, o: { method?: string; body?: unknown; timeout?: number } = {}): Promise<T> {
  const form = typeof FormData !== 'undefined' && o.body instanceof FormData;
  let r: Response;
  try {
    r = await fetch('/api' + path, { method: o.method ?? (o.body !== undefined ? 'POST' : 'GET'), credentials: 'same-origin', cache: 'no-store', headers: { 'x-rufuf': '1', ...(o.body !== undefined && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? (o.body as FormData) : o.body !== undefined ? JSON.stringify(o.body) : undefined, signal: AbortSignal.timeout(o.timeout ?? 30000) });
  } catch { throw new OfflineError(); }
  if (r.status === 502 || r.status === 503 || r.status === 504) throw new OfflineError();
  const d = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && typeof location !== 'undefined' && /^\/(admin|pos|platform)/.test(location.pathname)) location.href = '/login?next=' + encodeURIComponent(location.pathname);
    throw new ApiError(r.status, d?.code ?? 'HTTP', d?.message?.ar ?? 'تعذر تنفيذ الطلب', d?.message?.en ?? 'Request failed', d?.details);
  }
  return d as T;
}
export const post = <T = any>(p: string, body: unknown = {}) => api<T>(p, { method: 'POST', body });
export const put = <T = any>(p: string, body: unknown) => api<T>(p, { method: 'PUT', body });
export const del = <T = any>(p: string, body?: unknown) => api<T>(p, { method: 'DELETE', body });
export const img = (id: string | null | undefined, w: 160 | 400 | 800 = 400) => (id ? `/api/files/${id}?w=${w}` : '');
export const qs = (o: Record<string, any>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v)); const s = p.toString(); return s ? '?' + s : ''; };
export const uuid = () => (typeof globalThis.crypto?.randomUUID === 'function' ? crypto.randomUUID() : 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
