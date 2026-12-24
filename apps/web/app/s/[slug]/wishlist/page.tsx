'use client';
import { useEffect, useState } from 'react';
import { EmptyShop, Shelf, useShop } from '@/components/shop';
import { Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useUi } from '@/lib/ui';
export default function Wishlist() { const { store, fav } = useShop(), { t } = useUi(); const [items, setItems] = useState<any[] | null>(null); useEffect(() => { void Promise.all(fav.map((s) => api(`/shop/${store.slug}/products/${encodeURIComponent(s)}`).catch(() => null))).then((x) => setItems(x.filter(Boolean))); }, [fav, store.slug]); return <div className="mx-auto max-w-6xl px-4 py-8"><h1 className="mb-5 text-2xl font-semibold">{t('المفضلة', 'Wishlist')}</h1>{!items ? <Skeleton className="h-64" /> : items.length ? <Shelf items={items} /> : <EmptyShop title={t('لم تحفظ منتجات بعد', 'Nothing saved yet')} hint={t('اضغط على القلب بجانب أي منتج ليبقى هنا.', 'Tap the heart on any product to keep it here.')} />}</div>; }
