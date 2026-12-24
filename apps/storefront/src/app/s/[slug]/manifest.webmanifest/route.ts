import { loadShop } from '../../../../shop.ts'

/** Each shop installs as its own app: its own name, colours, icon, start page and scope. */
export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const s = await loadShop((await params).slug), c = s.theme.colors, start = `${s.base}/`, letter = encodeURIComponent(s.info.name.trim().charAt(0)), icon = (size: number) => ({ src: `/icons/${size}-${c.accent.slice(1)}-${c.onAccent.slice(1)}-${letter}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' })
  return Response.json({ id: start, name: s.info.name, short_name: s.info.name.slice(0, 12), lang: 'ar', dir: 'rtl', start_url: start, scope: start, display: 'standalone', background_color: c.ground, theme_color: c.ground, icons: [icon(192), icon(512)] }, { headers: { 'content-type': 'application/manifest+json' } })
}
