'use client';
import { whatsappNumber } from '@rufuf/shared';
import { useQuery } from '@tanstack/react-query';
import { Mail, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { Need } from '@/components/shell';
import { Empty, PageHead, Pager, Panel, Skeleton } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useDate, useUi } from '@/lib/ui';

export default function Messages() {
  const { t } = useUi(), date = useDate(); const [page, setPage] = useState(1); const r = useQuery({ queryKey: ['messages', page], queryFn: () => api('/messages' + qs({ page })) });
  return <Need p="orders.view"><PageHead title={t('رسائل الزبائن', 'Customer messages')} /><Panel pad={false}>{!r.data ? <Skeleton className="m-4 h-32" /> : r.data.items.length ? <ul className="divide-y divide-line">{r.data.items.map((m: any) => <li key={m.id} className="grid gap-1 px-4 py-4"><div className="flex flex-wrap items-center justify-between gap-2"><b className="font-medium">{m.name}</b><span className="text-sm text-muted">{date(m.createdAt)}</span></div><p className="whitespace-pre-wrap">{m.message}</p><a href={`https://wa.me/${whatsappNumber(m.phone)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-brand"><MessageCircle className="size-4" /><span className="num" dir="ltr">{m.phone}</span></a></li>)}</ul> : <Empty icon={<Mail />} title={t('لا توجد رسائل', 'No messages')} />}<Pager page={page} size={30} total={r.data?.total ?? 0} onPage={setPage} /></Panel></Need>;
}
