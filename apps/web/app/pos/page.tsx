'use client';
import { useEffect, useState } from 'react';
import { Pos } from '@/components/pos/pos';
import { Button, Empty, Skeleton } from '@/components/ui';
import { api, OfflineError } from '@/lib/api';
import { kvGet, kvSet } from '@/lib/offline';
import { MeProvider, useUi, type Me } from '@/lib/ui';
export default function Page() {
  const { t } = useUi(); const [me, setMe] = useState<Me | null>(null), [state, setState] = useState<'load' | 'offline' | 'denied'>('load');
  useEffect(() => { api<Me>('/auth/me').then((m) => { if (m.user.isSuper) { location.href = '/platform'; return; } void kvSet('me', m); m.user.permissions.includes('pos.use') ? setMe(m) : setState('denied'); }).catch(async (e) => { if (e instanceof OfflineError) { const m = await kvGet<Me>('me'); m ? setMe(m) : setState('offline'); } }); }, []);
  if (me) return <MeProvider me={me}><Pos /></MeProvider>;
  return <main className="grid min-h-dvh place-items-center p-6">{state === 'load' ? <Skeleton className="h-40 w-full max-w-md" /> : state === 'offline' ? <Empty title={t('لا يوجد اتصال', 'No connection')} hint={t('افتح الكاشير مرة واحدة مع الإنترنت كي يعمل بعدها دونه.', 'Open the register once while online so it can work offline.')} action={<Button onClick={() => location.reload()}>{t('إعادة المحاولة', 'Try again')}</Button>} /> : <Empty title={t('حسابك لا يملك صلاحية الكاشير', 'Your account cannot use the register')} action={<Button onClick={() => (location.href = '/admin')}>{t('لوحة الإدارة', 'Admin')}</Button>} />}</main>;
}
