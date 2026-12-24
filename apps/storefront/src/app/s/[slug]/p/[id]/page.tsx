import type { Metadata } from 'next'
import Link from 'next/link'
import { headers } from 'next/headers'
import { Buy, Visit } from '../../../../../client.tsx'
import { Photo } from '../../../../../parts.tsx'
import { getProduct, loadShop, slugOf } from '../../../../../shop.ts'

interface Props { params: Promise<{ slug: string; id: string }> }
export async function generateMetadata({ params }: Props): Promise<Metadata> { const s = await loadShop(await slugOf(params)), p = await getProduct(s.slug, (await params).id); return p ? { title: s.name(p), description: (s.locale === 'ar' ? p.descriptionAr : p.descriptionEn || p.descriptionAr).slice(0, 160), ...(!s.isDemo && p.images[0] && { openGraph: { images: [p.images[0]] } }) } : {} }
export default async function Page({ params }: Props) {
  const s = await loadShop(await slugOf(params)), p = await getProduct(s.slug, (await params).id)
  if (!p) return <div className="wrap py-20 text-center"><h1 className="text-3xl">{s.t('shop.gone_product')}</h1><Link href={`${s.base}/products`} className="btn mt-6">{s.t('shop.browse')}</Link></div>
  const title = s.name(p), text = s.locale === 'ar' ? p.descriptionAr : p.descriptionEn || p.descriptionAr, attributes = Object.entries(p.attributes)
  // For search engines. `<` is escaped so that no product text can end the script early.
  const data = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: title, description: text, offers: { '@type': 'Offer', price: p.price, priceCurrency: s.info.currency, availability: `https://schema.org/${p.inStock ? 'InStock' : 'OutOfStock'}` } }).replace(/</g, '\\u003c')
  return <div className="wrap">{!s.isDemo && <><Visit slug={s.slug} kind="product_view" subjectId={p.id} /><script type="application/ld+json" nonce={(await headers()).get('x-nonce') ?? undefined} dangerouslySetInnerHTML={{ __html: data }} /></>}<article className={`prod ${s.theme.productPage}`}><div className="gal">{p.images.length ? p.images.map((src, i) => <Photo key={src} src={src} name={title} first={i === 0} />) : <Photo src={null} name={title} />}</div>
    <div className="info"><h1>{title}</h1><Buy slug={s.slug} product={p} base={s.base} open={s.info.open} /><p className="mt-4 text-muted">{s.t('shop.cod')}</p>{text && <p className="mt-6 max-w-[62ch] whitespace-pre-wrap">{text}</p>}{p.warrantyMonths ? <p className="mt-4 font-semibold">{s.t('shop.warranty', { n: p.warrantyMonths })}</p> : null}{attributes.length > 0 && <dl className="mt-6 max-w-md">{attributes.map(([k, v]) => <div key={k} className="flex justify-between border-t border-line py-2"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>}</div></article></div>
}
