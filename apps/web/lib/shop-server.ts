import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
export const shopGet = cache(async (path: string) => { const r = await fetch(`${process.env.INTERNAL_API}/shop/${path}`, { cache: 'no-store' }); if (r.status === 404) notFound(); if (!r.ok) throw new Error('shop ' + r.status); return r.json(); });
/** على النطاق الخاص تكون روابط المتجر من الجذر، وإلا فهي تحت /s/slug */
export const shopBase = async (slug: string) => ((await headers()).get('x-store-base') === 'root' ? '' : `/s/${slug}`);
export const siteUrl = async () => { const h = await headers(); return process.env.PUBLIC_URL || `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`; };
