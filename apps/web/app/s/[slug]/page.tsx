import { shopGet } from '@/lib/shop-server';
import { HomeView } from './home';
export default async function Page({ params }: { params: Promise<{ slug: string }> }) { const { slug } = await params; return <HomeView d={await shopGet(encodeURIComponent(slug) + '/home')} />; }
