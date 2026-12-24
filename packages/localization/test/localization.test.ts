import { describe, expect, it } from 'vitest'
import { daysLeft, daysText, formatMoney, formatPhone, messages, normalizePhone } from '../src/index.ts'

describe('money', () => {
  it('groups whole dinars and shows cents only for currencies that have them', () => {
    expect(formatMoney(1_250_000, 'IQD', 'ar')).toBe('\u200E1,250,000\u00A0د.ع'); expect(formatMoney(0, 'IQD', 'en')).toBe('\u200E0\u00A0IQD')
    expect(formatMoney(-250, 'IQD', 'en')).toBe('\u200E-250\u00A0IQD'); expect(formatMoney(123_405, 'USD', 'en')).toBe('\u200E1,234.05\u00A0USD'); expect(formatMoney(5, 'USD', 'en')).toBe('\u200E0.05\u00A0USD')
  })
  it('refuses fractions', () => expect(() => formatMoney(1.5, 'IQD', 'en')).toThrow())
})
describe('phone numbers', () => {
  it.each(['07701234567', '0770 123 4567', '+964 770 123 4567', '009647701234567', '9647701234567', '+964 (0) 770-123-4567', '٠٧٧٠١٢٣٤٥٦٧', '7701234567'])('reads %s', (v) => expect(normalizePhone(v)).toBe('+9647701234567'))
  it.each(['', '123', '0170 123 4567', '077012345678', 'call me', '+96477012'])('refuses %s', (v) => expect(normalizePhone(v)).toBeNull())
  it('keeps foreign numbers and shows Iraqi ones the local way', () => { expect(normalizePhone('+90 532 123 45 67')).toBe('+905321234567'); expect(formatPhone('+9647701234567')).toBe('\u200E0770 123 4567') })
})
it('counts a started day as a day', () => { const now = Date.UTC(2026, 0, 1); expect(daysLeft(new Date(now + 3_600_000), now)).toBe(1); expect(daysLeft(new Date(now - 1), now)).toBe(0) })
it('translates every message into both languages', () => {
  expect(Object.keys(messages.ar).sort()).toEqual(Object.keys(messages.en).sort())
  for (const [locale, all] of Object.entries(messages)) for (const [key, text] of Object.entries(all)) {
    expect(text.trim(), `${locale} ${key}`).not.toBe('')
    if (locale === 'ar') expect(/[\u0600-\u06FF]/.test(text) || key === 'common.language', `${key} is not Arabic: ${text}`).toBe(true)
  }
  const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
  for (const key of Object.keys(messages.ar) as (keyof typeof messages.ar)[]) expect(slots(messages.ar[key]), key).toEqual(slots(messages.en[key]))
})

it('uses the right Arabic form for each number of days', () => expect([1, 2, 5, 11, 103].map((n) => daysText(n, 'ar'))).toEqual(['باقي يوم واحد', 'باقي يومان', 'باقي 5 أيام', 'باقي 11 يوماً', 'باقي 103 أيام']))
