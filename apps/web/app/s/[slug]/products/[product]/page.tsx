import type { Metadata } from 'next';
import { ProductView } from '@/components/shop';
import { shopBase, shopGet, siteUrl } from '@/lib/shop-server';
import { Related } from './related';
type P = { params: Promise<{ slug: string; product: string }> };
const load = async (params: P['params']) => { const { slug, product } = await params; return { slug, p: await shopGet(`${encodeURIComponent(slug)}/products/${encodeURIComponent(decodeURIComponent(product))}`) }; };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { slug, p } = await load(params); return { title: p.seoTitle || p.nameAr, description: p.seoDescription || p.shortDesc || p.nameAr, alternates: { canonical: `${await shopBase(slug)}/products/${encodeURIComponent(p.slug)}` }, openGraph: { title: p.seoTitle || p.nameAr, images: p.images.map((i: string) => `/api/files/${i}`) } }; }
export default async function Page({ params }: P) {
  const { slug, p } = await load(params), s = await shopGet(encodeURIComponent(slug)), url = await siteUrl(); const ld = { '@context': 'https://schema.org', '@type': 'Product', name: p.nameAr, description: p.shortDesc, image: p.images.map((i: string) => `${url}/api/files/${i}`), ...(p.brand ? { brand: { '@type': 'Brand', name: p.brand } } : {}), offers: { '@type': 'Offer', price: p.price, priceCurrency: s.currency, availability: `https://schema.org/${p.inStock ? 'InStock' : 'OutOfStock'}` } };
  return <div className="mx-auto max-w-6xl px-4 py-8"><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} /><ProductView key={p.id} p={p} /><Related items={p.related} /></div>;
}
