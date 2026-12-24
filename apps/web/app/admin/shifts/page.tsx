'use client';
import { useQuery } from '@tanstack/react-query';
import { Printer, Timer } from 'lucide-react';
import { useState } from 'react';
import { Need } from '@/components/shell';
import { Badge, Button, DataTable, Empty, PageHead, Panel, type Col } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { printHtml, shiftReceipt } from '@/lib/print';
import { useDate, useError, useMe, useUi } from '@/lib/ui';

export default function Shifts() {
  const { t, lang } = useUi(), { money, me, settings } = useMe(), date = useDate(), err = useError(); const [page, setPage] = useState(1); const r = useQuery({ queryKey: ['shifts', page], queryFn: () => api('/shifts' + qs({ page })) }); const m = (c: any) => <span className="num">{c.getValue() == null ? '-' : money(c.getValue())}</span>;
  const cols: Col<any>[] = [{ accessorKey: 'user', header: t('الكاشير', 'Cashier') }, { accessorKey: 'openedAt', header: t('الفتح', 'Opened'), cell: (c) => date(c.getValue()) }, { accessorKey: 'closedAt', header: t('الإغلاق', 'Closed'), cell: (c) => (c.getValue() ? date(c.getValue()) : <Badge tone="ok">{t('مفتوحة الآن', 'Open now')}</Badge>) }, { accessorKey: 'invoices', header: t('فواتير', 'Invoices') }, { accessorKey: 'salesTotal', header: t('المبيعات', 'Sales'), cell: m }, { accessorKey: 'openingBalance', header: t('الافتتاحي', 'Opening'), cell: m }, { accessorKey: 'expectedCash', header: t('المتوقع', 'Expected'), cell: m }, { accessorKey: 'closingBalance', header: t('المعدود', 'Counted'), cell: m },
    { accessorKey: 'difference', header: t('الفرق', 'Difference'), cell: (c) => c.getValue() == null ? '-' : <b className={`num font-medium ${c.getValue() < 0 ? 'text-danger' : c.getValue() > 0 ? 'text-warn' : 'text-ok'}`}>{money(c.getValue())}</b> },
    { id: 'p', header: '', cell: ({ row: { original: s } }) => <Button size="iconSm" variant="ghost" aria-label={t('طباعة', 'Print')} onClick={() => printHtml(shiftReceipt(s, { store: me.store, lang, t }), { settings, kind: 'receipt', w: Number(settings.receiptWidth) }).catch(err)}><Printer className="size-4" /></Button> }];
  return <Need p="reports.view"><PageHead title={t('الورديات', 'Shifts')} /><Panel pad={false}><DataTable data={r.data?.items} columns={cols} loading={r.isLoading} page={page} total={r.data?.total} onPage={setPage} empty={<Empty icon={<Timer />} title={t('لا توجد ورديات بعد', 'No shifts yet')} hint={t('تُفتح الوردية من شاشة الكاشير.', 'Shifts are opened from the register.')} />} /></Panel></Need>;
}
