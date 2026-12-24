import '@platform/ui/styles.css'
import { translate } from '@platform/localization'
import { UiProvider } from '@platform/ui'
import { readLocale, readLook, readTheme } from '@platform/ui/server'
import type { Metadata, Viewport } from 'next'
import { cookies } from 'next/headers'
import type { ReactNode } from 'react'

export async function generateMetadata(): Promise<Metadata> {
  const locale = readLocale((await cookies()).get('locale')?.value)
  return { title: translate(locale, 'app.pos'), robots: { index: false, follow: false }, manifest: '/manifest.webmanifest', appleWebApp: { capable: true, title: 'سند', statusBarStyle: 'black' }, icons: { apple: '/icon-192.png' } }
}
export const viewport: Viewport = { themeColor: '#101010', width: 'device-width', initialScale: 1 }
export default async function Layout({ children }: { children: ReactNode }) {
  const jar = await cookies(), locale = readLocale(jar.get('locale')?.value), theme = readTheme(jar.get('theme')?.value), look = readLook(jar.get('look')?.value)
  return <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} data-theme={theme} data-look={look}><body><UiProvider locale={locale} theme={theme} look={look}>{children}</UiProvider></body></html>
}
