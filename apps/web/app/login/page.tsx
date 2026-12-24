'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AuthFrame } from '@/components/auth-frame';
import { Button, Field, Input, useForm } from '@/components/ui';
import { api, post } from '@/lib/api';
import { useError, useUi, type Me } from '@/lib/ui';
export default function Login() {
  const { t } = useUi(), err = useError(), router = useRouter(), f = useForm({ login: '', password: '' }); const [busy, setBusy] = useState(false);
  useEffect(() => { api('/auth/status').then((s) => s.needsSetup && router.replace('/setup')).catch(() => {}); }, [router]);
  return <AuthFrame title={t('تسجيل الدخول', 'Sign in')} hint={t('للموظفين ومدير المتجر', 'For staff and store managers')}><form className="grid gap-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await post('/auth/login', f.v); const me = await api<Me>('/auth/me'); const next = new URLSearchParams(location.search).get('next'); location.href = me.user.isSuper ? '/platform' : next && /^\/(admin|pos)/.test(next) ? next : me.user.role === 'cashier' ? '/pos' : me.user.role === 'delivery' ? '/admin/orders' : '/admin'; } catch (x) { err(x); setBusy(false); } }}>
    <Field label={t('اسم الدخول', 'Login')}><Input {...f.bind('login')} autoComplete="username" autoCapitalize="none" dir="ltr" required autoFocus /></Field><Field label={t('كلمة المرور', 'Password')}><Input {...f.bind('password')} type="password" autoComplete="current-password" dir="ltr" required /></Field><Button type="submit" variant="primary" size="lg" busy={busy}>{t('دخول', 'Sign in')}</Button></form></AuthFrame>;
}
