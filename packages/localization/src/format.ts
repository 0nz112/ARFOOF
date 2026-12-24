import type { Locale } from './messages.ts'

// Latin digits in both languages: Iraqi price tags, receipts and phone numbers use them, and columns stay aligned.
const tag = (locale: Locale) => (locale === 'ar' ? 'ar-IQ-u-nu-latn' : 'en-GB')
const DIGITS: Record<string, number> = { IQD: 0, USD: 2 }
const LABEL: Record<string, Record<Locale, string>> = { IQD: { ar: 'د.ع', en: 'IQD' }, USD: { ar: '$', en: 'USD' } }

/** `minor` is whole minor units, exactly as stored. */
export function formatMoney(minor: number, currency: string, locale: Locale): string {
  const digits = DIGITS[currency]
  if (digits === undefined || !Number.isSafeInteger(minor)) throw new RangeError(`cannot format ${minor} ${currency}`)
  const sign = minor < 0 ? '-' : ''
  const text = String(Math.abs(minor)).padStart(digits + 1, '0')
  const whole = text.slice(0, text.length - digits).replace(/\B(?=(\d{3})+$)/g, ',')
  // U+200E keeps a minus sign in front of the number inside right-to-left text.
  return `\u200E${sign}${whole}${digits ? `.${text.slice(-digits)}` : ''}\u00A0${LABEL[currency]![locale]}`
}
export const formatNumber = (n: number, locale: Locale): string => new Intl.NumberFormat(tag(locale)).format(n)
export const formatDate = (value: string | Date, locale: Locale, timeZone = 'Asia/Baghdad'): string =>
  new Intl.DateTimeFormat(tag(locale), { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(new Date(value))
export const formatDateTime = (value: string | Date, locale: Locale, timeZone = 'Asia/Baghdad'): string =>
  new Intl.DateTimeFormat(tag(locale), { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(value))
/** Whole days left, rounded up: an hour left still counts as a day. Never negative. */
export const daysLeft = (end: string | Date, now = Date.now()): number => Math.max(0, Math.ceil((new Date(end).getTime() - now) / 86_400_000))
