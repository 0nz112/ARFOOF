import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ShopShell } from '@/components/shop';
import { shopBase, shopGet, siteUrl } from '@/lib/shop-server';
type P = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { slug } = await params, s = await shopGet(encodeURIComponent(slug)); const icon = s.logoId ? `/api/files/${s.logoId}?w=160` : '/icons/icon.svg'; return { metadataBase: new URL(await siteUrl()), title: { default: s.name, template: `%s | ${s.name}` }, description: s.tagline || s.about || s.name, icons: { icon }, manifest: null, openGraph: { siteName: s.name, type: 'website', images: s.logoId ? [`/api/files/${s.logoId}`] : [] } }; }
export default async function Layout({ params, children }: P & { children: ReactNode }) { const { slug } = await params; return <ShopShell store={await shopGet(encodeURIComponent(slug))} base={await shopBase(slug)}>{children}</ShopShell>; }
