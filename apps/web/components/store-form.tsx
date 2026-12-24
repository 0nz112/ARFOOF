'use client';
import { Check, Field, Input, useForm } from './ui';
import { useUi } from '@/lib/ui';
export const newStore = { storeName: '', storeNameEn: '', slug: '', phone: '', ownerName: '', login: '', password: '', demo: false, setupCode: '' };
export function StoreFields({ f }: { f: ReturnType<typeof useForm<typeof newStore>> }) {
  const { t } = useUi(); const origin = typeof location === 'undefined' ? '' : location.host;
  return <><Field label={t('اسم المتجر', 'Store name')}><Input {...f.bind('storeName')} required /></Field><div className="grid gap-4 sm:grid-cols-2"><Field label={t('رابط المتجر', 'Store link')} hint={<span dir="ltr">{origin}/s/{f.v.slug || 'my-store'}</span>}><Input {...f.bind('slug')} dir="ltr" required pattern="[a-z0-9]([a-z0-9\-]{0,38}[a-z0-9])" title={t('أحرف إنجليزية صغيرة وأرقام وشرطة', 'Lowercase letters, numbers and dashes')} /></Field><Field label={t('هاتف المتجر', 'Store phone')}><Input {...f.bind('phone')} dir="ltr" inputMode="tel" placeholder="07701234567" /></Field></div>
    <Field label={t('اسم المالك', 'Owner name')}><Input {...f.bind('ownerName')} required autoComplete="name" /></Field><div className="grid gap-4 sm:grid-cols-2"><Field label={t('اسم الدخول', 'Login')}><Input {...f.bind('login')} dir="ltr" required minLength={3} pattern="[A-Za-z0-9@._+\-]+" autoCapitalize="none" autoComplete="username" /></Field><Field label={t('كلمة المرور', 'Password')} hint={t('8 أحرف على الأقل', 'At least 8 characters')}><Input {...f.bind('password')} type="password" dir="ltr" required minLength={8} autoComplete="new-password" /></Field></div>
    <Check checked={f.v.demo} onChange={(demo) => f.set({ demo })}>{t('أضف 15 منتجاً تجريبياً، ويمكن حذفها لاحقاً بضغطة', 'Add 15 sample products. You can remove them later in one click')}</Check></>;
}
