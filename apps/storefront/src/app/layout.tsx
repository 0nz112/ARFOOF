import './fonts.css'
import './shop.css'
import { UiProvider } from '@platform/ui'
import { readLocale } from '@platform/ui/server'
import { cookies } from 'next/headers'
import type { ReactNode } from 'react'

export default async function Layout({ children }: { children: ReactNode }) {
  const locale = readLocale((await cookies()).get('locale')?.value)
  return <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} data-theme="light"><body><UiProvider locale={locale} theme="light">{children}</UiProvider></body></html>
}
