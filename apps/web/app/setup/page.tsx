'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AuthFrame } from '@/components/auth-frame';
import { newStore, StoreFields } from '@/components/store-form';
import { Button, Field, Input, useForm } from '@/components/ui';
import { api, post } from '@/lib/api';
import { useError, useUi } from '@/lib/ui';
export default function Setup() {
  const { t } = useUi(), err = useError(), router = useRouter(), f = useForm(newStore); const [busy, setBusy] = useState(false), [code, setCode] = useState(false);
  useEffect(() => { api('/auth/status').then((s) => { if (!s.needsSetup) router.replace('/login'); setCode(s.needsCode); }).catch(() => {}); }, [router]);
  return <AuthFrame title={t('جهّز متجرك', 'Set up your store')} hint={t('هذه الخطوة تظهر مرة واحدة فقط', 'You only see this step once')}><form className="grid gap-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await post('/auth/setup', f.v); location.href = '/admin'; } catch (x) { err(x); setBusy(false); } }}><StoreFields f={f} />{code && <Field label={t('رمز الإعداد', 'Setup code')} hint={t('قيمة SETUP_CODE في إعدادات الخادم', 'The SETUP_CODE value from your server settings')}><Input {...f.bind('setupCode')} dir="ltr" required /></Field>}<Button type="submit" variant="primary" size="lg" busy={busy}>{t('إنشاء المتجر', 'Create store')}</Button></form></AuthFrame>;
}
