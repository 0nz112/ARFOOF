'use client';
import { OrdersView, useUrlId } from '@/components/orders';
import { Need } from '@/components/shell';
import { PageHead } from '@/components/ui';
import { useUi } from '@/lib/ui';
export default function Page() { const { t } = useUi(), u = useUrlId(); return <Need p={['orders.view', 'orders.manage', 'orders.deliver']}><PageHead title={t('الطلبات الإلكترونية', 'Online orders')} />{u.ok && <OrdersView key={u.id} initial={u.id} />}</Need>; }
