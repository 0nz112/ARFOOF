import { formatPhone } from '@platform/localization'
import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import { Visit } from '../../../client.tsx'
import { Header, ThumbBar } from '../../../parts.tsx'
import { loadShop, slugOf } from '../../../shop.ts'

interface Props { children: ReactNode; params: Promise<{ slug: string }> }
const isDark = (hex: string) => [1, 3, 5].reduce((s, i, k) => s + parseInt(hex.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k]!, 0) < 120
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const s = await loadShop(await slugOf(params)), title = s.locale === 'ar' ? s.info.name : s.info.nameEn || s.info.name
  const h = await headers(), host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost', metadataBase = /^[a-z0-9.:-]+$/i.test(host) ? new URL(`${h.get('x-forwarded-proto') === 'http' ? 'http' : 'https'}://${host}`) : undefined
  return { metadataBase, title: { default: title, template: `%s، ${title}` }, description: s.line || title, openGraph: { title, description: s.line || title, type: 'website', locale: s.locale === 'ar' ? 'ar_IQ' : 'en_US' }, ...(s.isDemo ? { robots: { index: false } } : { manifest: `${s.base}/manifest.webmanifest`, appleWebApp: { capable: true, title } }) }
}
export async function generateViewport({ params }: Props): Promise<Viewport> { return { themeColor: (await loadShop(await slugOf(params))).theme.colors.ground, width: 'device-width', initialScale: 1 } }
export default async function Layout({ children, params }: Props) {
  const s = await loadShop(await slugOf(params)), { theme: k, info, t } = s, c = k.colors, dark = isDark(c.ground)
  // The shared form controls read these same names, so checkout takes on the shop's look by itself.
  const look = k.category === 'any' ? k.key.slice(6) : null
  // The five looks set these in shop.css, where a colour can also be a gradient or see-through.
  const own = look ? {} : { '--pick': c.ink, '--on-pick': c.ground, '--pick-line': c.ink, '--solid': c.surface, '--cta': c.accent, '--accent-ink': c.ink, '--glow': 'none', '--r-control': `${Math.min(k.radius, 14)}px`, '--r-cta': `${Math.min(k.radius, 30)}px`, '--r-chip': `${Math.min(k.radius, 30)}px` }
  const vars = { ...own, '--ground': c.ground, '--surface': c.surface, '--sunk': c.line, '--line': c.line, '--line-strong': c.muted, '--ink': c.ink, '--muted': c.muted, '--brand': c.accent, '--brand-hover': c.accent, '--on-brand': c.onAccent, '--link': c.ink, '--bad': dark ? '#ffb3a7' : '#a01818', '--bad-soft': dark ? '#4a1f1c' : '#fde4e2', '--display': `"${k.display}"`, '--body': `"${k.body}"`, '--weight': k.headingWeight, '--r': `${k.radius}px`, '--cols': k.columns, ...(look === 'glass' && { '--surface': undefined, '--line': undefined, '--muted': undefined, '--sunk': undefined }) } as unknown as CSSProperties
  const all = info.delivers.length >= 19
  return <div className={`shop ${k.header === 'rail' ? 'has-rail' : ''} ${look ? `look look-${look}` : ''}`} style={vars}><Visit slug={s.slug} kind="page_view" /><Header shop={s} /><div className="page">
    {s.isDemo && <p className="bar-msg">{t('shop.preview_note', { name: s.locale === 'ar' ? k.nameAr : k.nameEn })}</p>}{info.message && <p className="bar-msg">{info.message}</p>}{!info.open && <p className="bar-msg">{t('shop.closed')}</p>}
    <main>{children}</main>
    {look && <div className="strip"><div className="wrap">{info.delivers.length > 0 && !s.isDemo && <span>{all ? t('shop.everywhere') : t('shop.governorates', { n: info.delivers.length })}</span>}<span>{t('shop.cod')}</span>{info.returnPolicy && <Link href={`${s.base}/about#returns`}>{t('shop.policy')}</Link>}</div></div>}
    <footer className="foot"><div className="wrap"><div><b className="brandname">{s.locale === 'ar' ? info.name : info.nameEn || info.name}</b>{info.address && <p>{info.address}</p>}<p className="mt-1">{t('shop.cod')}</p></div>{(info.phone ?? info.whatsapp) && <div><b>{t('shop.contact')}</b>{info.phone && <p><a href={`tel:${info.phone}`}>{formatPhone(info.phone)}</a></p>}{info.whatsapp && <p><a href={`https://wa.me/${info.whatsapp.slice(1)}`} target="_blank" rel="noreferrer">WhatsApp {formatPhone(info.whatsapp)}</a></p>}</div>}<div><p><Link href={`${s.base}/about`}>{t('shop.about')}</Link></p>{info.returnPolicy && <p><Link href={`${s.base}/about#returns`}>{t('shop.policy')}</Link></p>}<p><Link href={`${s.base}/about#privacy`}>{t('shop.privacy')}</Link></p></div><p className="self-end text-muted">{t('shop.powered')}</p></div></footer>{look && <ThumbBar shop={s} />}</div></div>
}
