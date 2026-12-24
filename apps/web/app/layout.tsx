import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import '@fontsource-variable/alexandria';
import './globals.css';
import { Providers, type Lang } from '@/lib/ui';

export const metadata: Metadata = { title: { default: 'رفوف', template: '%s' }, description: 'نقطة بيع ومخزون ومتجر إلكتروني', manifest: '/manifest.webmanifest', icons: { icon: '/icons/icon.svg', apple: '/icons/icon-192.png' }, appleWebApp: { capable: true, title: 'رفوف', statusBarStyle: 'black-translucent' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0b5c63' };
export default async function RootLayout({ children }: { children: ReactNode }) {
  const c = await cookies(); const lang: Lang = c.get('lang')?.value === 'en' ? 'en' : 'ar', dark = c.get('theme')?.value === 'dark';
  return <html lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className={dark ? 'dark' : ''} suppressHydrationWarning><body><Providers lang={lang} dark={dark}>{children}</Providers></body></html>;
}
