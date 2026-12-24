import { securePage } from '@platform/ui/server'
import { NextResponse, type NextRequest } from 'next/server'

const known = new Map<string, { slug: string | null; until: number }>()
/** Finds the shop for a web address: <code>.<our domain> directly, any other name only if the API has it as verified. */
async function shopFor(host: string): Promise<string | null> {
  const ours = process.env.PLATFORM_BASE_DOMAIN
  if (ours && host.endsWith(`.${ours}`)) { const label = host.slice(0, -ours.length - 1); if (/^[a-z0-9-]{3,40}$/.test(label) && !['www', 'store', 'shop'].includes(label)) return label }
  const hit = known.get(host); if (hit && hit.until > Date.now()) return hit.slug
  let slug: string | null = null
  try { const r = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/v1/store/by-host/${encodeURIComponent(host)}`, { signal: AbortSignal.timeout(3000) }); if (r.ok) slug = ((await r.json()) as { slug: string }).slug } catch { /* treated as unknown for now */ }
  if (known.size > 5000) known.clear()
  known.set(host, { slug, until: Date.now() + 60_000 }); return slug
}
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl, go = (path: string, base: string) => { const to = request.nextUrl.clone(); to.pathname = path; return securePage(request, false, { to, headers: { 'x-shop-base': base } }) }
  const preview = /^\/preview\/([a-z-]+(?:\.[a-z]+)?)(\/.*)?$/.exec(pathname); if (preview) return go(`/s/~${preview[1]}${preview[2] ?? ''}`, `/preview/${preview[1]}`)
  const direct = /^\/s\/([a-z0-9-]+)(\/.*)?$/.exec(pathname); if (direct) return go(pathname, `/s/${direct[1]}`)
  const slug = await shopFor((request.headers.get('host') ?? '').split(':')[0]!.toLowerCase())
  return slug ? go(`/s/${slug}${pathname === '/' ? '' : pathname}`, '') : go('/', '')
}
export const config = { matcher: ['/((?!api/|_next/static|_next/image|icon|icons/|sw.js).*)'] }
