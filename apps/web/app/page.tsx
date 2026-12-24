import { redirect } from 'next/navigation';
export const dynamic = 'force-dynamic';
export default async function Root() {
  const r = await fetch(`${process.env.INTERNAL_API}/shop/resolve`, { cache: 'no-store' }).then((x) => x.json()).catch(() => ({ slug: null }));
  redirect(r.slug ? `/s/${r.slug}` : '/setup');
}
