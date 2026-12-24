'use client';
import { useQuery } from '@tanstack/react-query';
import { Plus, Truck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Need } from '@/components/shell';
import { Badge, Button, DataTable, Empty, PageHead, Panel, SearchBox, Select, type Col } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { PURCHASE_STATUS } from '@/lib/status';
import { useDate, useMe, useUi } from '@/lib/ui';

export default function Purchases() {
  const { t } = useUi(), { money } = useMe(), date = useDate(), router = useRouter(); const [f, setF] = useState<any>({ q: '', status: '', page: 1 }); const r = useQuery({ queryKey: ['purchases', f], queryFn: () => api('/purchases' + qs(f)), placeholderData: (p: any) => p });
  const cols: Col<any>[] = [{ accessorKey: 'number', header: t('الرقم', 'Number'), cell: ({ row: { original: p } }) => <span><b className="num font-medium">{p.number}</b>{p.invoiceRef && <span className="block text-sm text-muted">{p.invoiceRef}</span>}</span> }, { id: 's', header: t('المورد', 'Supplier'), accessorFn: (p) => p.supplier.name }, { accessorKey: 'status', header: t('الحالة', 'Status'), cell: (c) => { const x = PURCHASE_STATUS[c.getValue()]; return <Badge tone={x[2]}>{t(x[0], x[1])}</Badge>; } }, { id: 'i', header: t('أصناف', 'Items'), accessorFn: (p) => p._count.items }, { accessorKey: 'total', header: t('المجموع', 'Total'), cell: (c) => <span className="num">{money(c.getValue())}</span> }, { accessorKey: 'createdAt', header: t('التاريخ', 'Date'), cell: (c) => date(c.getValue(), 'date') }];
  return <Need p="purchases.manage"><PageHead title={t('المشتريات', 'Purchases')}><Button variant="primary" onClick={() => router.push('/admin/purchases/new')}><Plus className="size-4" />{t('أمر شراء جديد', 'New purchase')}</Button></PageHead><Panel pad={false}><div className="flex flex-wrap gap-2 border-b border-line p-3"><SearchBox className="min-w-52 flex-1" value={f.q} onChange={(q) => setF({ ...f, q, page: 1 })} placeholder={t('الرقم أو المورد', 'Number or supplier')} /><Select aria-label={t('الحالة', 'Status')} className="w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="">{t('كل الحالات', 'Any status')}</option>{Object.entries(PURCHASE_STATUS).map(([k, v]) => <option key={k} value={k}>{t(v[0], v[1])}</option>)}</Select></div>
    <DataTable data={r.data?.items} columns={cols} loading={r.isFetching} onRow={(p) => router.push('/admin/purchases/' + p.id)} page={f.page} total={r.data?.total} onPage={(page) => setF({ ...f, page })} empty={<Empty icon={<Truck />} title={t('لا توجد مشتريات', 'No purchases yet')} hint={t('سجّل فاتورة المورد ثم استلم البضاعة ليزيد المخزون وتتحدث الكلفة.', 'Record the supplier invoice, then receive the goods to update stock and cost.')} />} /></Panel></Need>;
}
