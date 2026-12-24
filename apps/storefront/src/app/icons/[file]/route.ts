import sharp from 'sharp'

/** Draws a shop's app icon: its first letter on its accent colour. */
export async function GET(_: Request, { params }: { params: Promise<{ file: string }> }) {
  const m = /^(192|512)-([0-9a-f]{6})-([0-9a-f]{6})-(.)\.png$/u.exec(decodeURIComponent((await params).file)); if (!m || !/[\p{L}\p{N}]/u.test(m[4]!)) return new Response(null, { status: 404 })
  const s = Number(m[1]), svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}"><rect width="100%" height="100%" fill="#${m[2]}"/><text x="50%" y="50%" dy=".32em" text-anchor="middle" font-family="IBM Plex Sans Arabic, Noto Sans Arabic, DejaVu Sans, sans-serif" font-weight="700" font-size="${s * 0.56}" fill="#${m[3]}">${m[4]}</text></svg>`
  return new Response(new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer()), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable' } })
}
