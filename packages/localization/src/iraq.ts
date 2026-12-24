const toLatinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))

/** Returns +9647XXXXXXXXX for Iraqi mobiles in any common spelling, +<number> for other countries, or null. */
export function normalizePhone(input: string): string | null {
  const text = toLatinDigits(input).replace(/[\s().\-\u200e\u200f]/g, '')
  if (!/^\+?\d+$/.test(text)) return null
  const international = text.startsWith('+') ? text.slice(1) : text.startsWith('00') ? text.slice(2) : null
  if (international && !international.startsWith('964')) return /^[1-9]\d{7,14}$/.test(international) ? `+${international}` : null
  const national = (international ?? text).replace(/^964/, '').replace(/^0/, '')
  return /^7[3-9]\d{8}$/.test(national) ? `+964${national}` : null
}
/** 0770 123 4567 for Iraqi mobiles; anything else is shown as stored. */
export function formatPhone(value: string): string {
  const m = /^\+964(7\d{2})(\d{3})(\d{4})$/.exec(value)
  return `\u200E${m ? `0${m[1]} ${m[2]} ${m[3]}` : value}`
}
export const GOVERNORATES = {
  baghdad: ['بغداد', 'Baghdad'], basra: ['البصرة', 'Basra'], nineveh: ['نينوى', 'Nineveh'], erbil: ['أربيل', 'Erbil'],
  sulaymaniyah: ['السليمانية', 'Sulaymaniyah'], duhok: ['دهوك', 'Duhok'], halabja: ['حلبجة', 'Halabja'], kirkuk: ['كركوك', 'Kirkuk'],
  anbar: ['الأنبار', 'Al Anbar'], babil: ['بابل', 'Babil'], karbala: ['كربلاء', 'Karbala'], najaf: ['النجف', 'Najaf'],
  diyala: ['ديالى', 'Diyala'], wasit: ['واسط', 'Wasit'], saladin: ['صلاح الدين', 'Saladin'], qadisiyyah: ['القادسية', 'Al-Qadisiyyah'],
  maysan: ['ميسان', 'Maysan'], dhi_qar: ['ذي قار', 'Dhi Qar'], muthanna: ['المثنى', 'Al Muthanna'],
} as const
export type Governorate = keyof typeof GOVERNORATES
