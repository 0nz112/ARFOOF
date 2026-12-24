'use client';
import { Shelf } from '@/components/shop';
import { useUi } from '@/lib/ui';
export function Related({ items }: { items: any[] }) { const { t } = useUi(); return items.length ? <section className="mt-14"><h2 className="mb-3 text-xl font-semibold">{t('قد يعجبك أيضاً', 'You may also like')}</h2><Shelf items={items.slice(0, 5)} /></section> : null; }
