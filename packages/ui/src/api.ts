import type { ApiError, ErrorCode } from '@platform/validation'

export class Failure extends Error {
  constructor(readonly code: ErrorCode | 'NETWORK', readonly fields: Record<string, string> = {}) { super(code) }
}
let csrf = ''
export const setCsrf = (value: string) => { csrf = value }

export async function upload<T>(path: string, file: File): Promise<T> {
  const form = new FormData(); form.append('file', file)
  return api<T>('POST', path, form)
}

export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/v1${path}`, { method, headers: { ...(body !== undefined && !(body instanceof FormData) && { 'content-type': 'application/json' }), ...(method !== 'GET' && { 'x-csrf-token': csrf }) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body), cache: 'no-store' })
  } catch { throw new Failure('NETWORK') }
  const text = await response.text()
  let data: unknown
  try { data = text ? JSON.parse(text) : undefined } catch { throw new Failure('INTERNAL') }
  if (!response.ok) { const { error } = (data ?? {}) as Partial<ApiError>; throw new Failure(error?.code ?? 'INTERNAL', error?.fields) }
  return data as T
}
