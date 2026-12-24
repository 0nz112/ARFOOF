import type { Metadata } from 'next';
import { shopGet } from '@/lib/shop-server';
import { ListView } from './list';
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string>> };
export const metadata: Metadata = { title: 'المنتجات' };
export default async function Page({ params, searchParams }: P) { const { slug } = await params, q = await searchParams; const s = new URLSearchParams(Object.entries(q).filter(([k, v]) => typeof v === 'string' && v && ['q', 'category', 'brand', 'min', 'max', 'offers', 'instock', 'sort', 'page'].includes(k))); return <ListView q={Object.fromEntries(s)} d={await shopGet(`${encodeURIComponent(slug)}/products?${s}`)} />; }
