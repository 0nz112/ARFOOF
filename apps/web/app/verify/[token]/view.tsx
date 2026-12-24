'use client';
import { BadgeCheck, CircleX } from 'lucide-react';
import { useDate, useMoney, useUi } from '@/lib/ui';
import { img } from '@/lib/api';
export function VerifyView({ d }: { d: any }) {
  const { t } = useUi(), date = useDate(), m = useMoney(d?.store ?? {});
  if (!d) return <main className="grid min-h-dvh place-items-center p-6 text-center"><div><CircleX className="mx-auto size-12 text-danger" /><h1 className="mt-3 text-xl font-semibold">{t('لا توجد فاتورة بهذا الرمز', 'No invoice matches this code')}</h1></div></main>;
  const v = d.status === 'VOIDED';
  return <main className="grid min-h-dvh place-items-center p-4"><div className="w-full max-w-sm rounded-xl border border-line bg-surface p-6 text-center">{d.store.logoId && <img src={img(d.store.logoId, 160)} alt="" className="mx-auto mb-3 h-14" />}<h1 className="text-xl font-semibold">{d.store.name}</h1><p className={`mt-4 flex items-center justify-center gap-2 font-semibold ${v ? 'text-danger' : 'text-ok'}`}>{v ? <CircleX className="size-5" /> : <BadgeCheck className="size-5" />}{v ? t('هذه الفاتورة ملغاة', 'This invoice is void') : t('فاتورة صحيحة', 'Valid invoice')}</p><p className="num mt-1 text-muted">{d.number}، {date(d.soldAt)}</p>
    <ul className="my-5 divide-y divide-line border-y border-line text-start">{d.items.map((i: any, k: number) => <li key={k} className="flex justify-between gap-3 py-2"><span>{i.name} × {i.qty}</span><span className="num">{m(i.netTotal)}</span></li>)}</ul><span className="price-tag text-2xl num">{m(d.total)}</span>{d.refunded > 0 && <p className="mt-3 text-muted">{t('أُرجع منها', 'Refunded')} <span className="num">{m(d.refunded)}</span></p>}</div></main>;
}
