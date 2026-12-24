import { LOOKS, type Look } from '@platform/commerce'
import type { Locale } from '@platform/localization'
import { NextResponse, type NextRequest } from 'next/server'

export type Theme = 'light' | 'dark'
export const readLocale = (value: string | undefined): Locale => (value === 'en' ? 'en' : 'ar')
export const readLook = (value: string | undefined): Look => (LOOKS as readonly string[]).includes(value ?? '') ? (value as Look) : 'pulse'
export const readTheme = (value: string | undefined): Theme => (value === 'dark' ? 'dark' : 'light')

/** Adds a strict Content Security Policy with a fresh nonce to every page. */
export function securePage(request: NextRequest, camera = false, rewrite?: { to: URL; headers: Record<string, string> }): NextResponse {
  const nonce = btoa(crypto.randomUUID())
  const dev = process.env.NODE_ENV === 'development'
  const policy = [`default-src 'self'`, `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? ` 'unsafe-eval'` : ''}`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob:`, `font-src 'self'`, `connect-src 'self'${dev ? ' ws:' : ''}`,
    `worker-src 'self'`, `manifest-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`].join('; ')
  const headers = new Headers(request.headers)
  headers.set('content-security-policy', policy); headers.set('x-nonce', nonce)
  for (const [name, value] of Object.entries(rewrite?.headers ?? {})) headers.set(name, value)
  const response = rewrite ? NextResponse.rewrite(rewrite.to, { request: { headers } }) : NextResponse.next({ request: { headers } })
  response.headers.set('content-security-policy', policy)
  response.headers.set('x-content-type-options', 'nosniff'); response.headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  response.headers.set('permissions-policy', `camera=(${camera ? 'self' : ''}), microphone=(), geolocation=()`); response.headers.set('x-frame-options', 'DENY')
  if (!dev) response.headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains')
  return response
}

const FORWARD = ['cookie', 'origin', 'content-type', 'x-csrf-token', 'user-agent', 'accept-language']
const RETURN = ['content-type', 'x-request-id', 'retry-after', 'cache-control']
/**
 * The visitor's address, for rate limits. Some hosts put changing internal addresses in X-Forwarded-For and the real one
 * in a header of their own that visitors cannot forge: name it in CLIENT_IP_HEADER (Railway: x-real-ip).
 */
export function visitorAddress(headers: Headers, trusted = process.env.CLIENT_IP_HEADER): string | null {
  return headers.get(trusted?.trim() || 'x-forwarded-for')
}
/** Passes browser calls to the API on the same origin, so session cookies stay first-party. `allows` limits which part of the API this app can reach. */
export function apiProxy(allows: (path: string) => boolean) {
  return async (request: NextRequest, { params }: { params: Promise<{ path: string[] }> }): Promise<Response> => {
    const segments = (await params).path
    const path = segments.map(encodeURIComponent).join('/')
    if (segments.some((s) => s === '..' || s === '.' || s === '') || !allows(path)) return Response.json({ error: { code: 'NOT_FOUND', requestId: '' } }, { status: 404 })
    const headers = new Headers()
    for (const name of FORWARD) { const value = request.headers.get(name); if (value) headers.set(name, value) }
    const address = visitorAddress(request.headers)
    if (address) headers.set('x-forwarded-for', address)
    try {
      const upstream = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/${path}${request.nextUrl.search}`, {
        method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer(), redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(20_000) })
      const out = new Headers()
      for (const name of RETURN) { const value = upstream.headers.get(name); if (value) out.set(name, value) }
      for (const cookie of upstream.headers.getSetCookie()) out.append('set-cookie', cookie)
      return new Response(upstream.status === 204 ? null : upstream.body, { status: upstream.status, headers: out })
    } catch { return Response.json({ error: { code: 'UNAVAILABLE', requestId: '' } }, { status: 503 }) }
  }
}
