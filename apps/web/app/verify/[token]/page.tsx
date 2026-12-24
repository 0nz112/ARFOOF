import type { Metadata } from 'next';
import { VerifyView } from './view';
export const metadata: Metadata = { title: 'التحقق من فاتورة', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ token: string }> }) { const { token } = await params; const r = await fetch(`${process.env.INTERNAL_API}/verify/${encodeURIComponent(token)}`, { cache: 'no-store' }); return <VerifyView d={r.ok ? await r.json() : null} />; }
