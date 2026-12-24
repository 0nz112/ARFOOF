/**
 * باركود داخلي Code 128 من عشرة أرقام يبدأ بـ 20: طوله لا يطابق أي GTIN (8/12/13/14) فلا يُحسب رقماً تجارياً رسمياً،
 * وأرقام فقط كي يقرأه قارئ HID صحيحاً حتى لو كانت لوحة المفاتيح عربية.
 */
export function internalBarcode(seq: number): string { return '20' + String(seq).padStart(8, '0'); }

const digit = (body: string) => {
  let s = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = 4 - w) s += +body[i] * w;
  return (10 - (s % 10)) % 10;
};
export function detectFormat(code: string): 'EAN13' | 'EAN8' | 'UPC' | 'CODE128' {
  if (/^\d+$/.test(code)) {
    const ok = digit(code.slice(0, -1)) === +code.slice(-1);
    if (code.length === 13 && ok) return 'EAN13';
    if (code.length === 12 && ok) return 'UPC';
    if (code.length === 8 && ok) return 'EAN8';
  }
  return 'CODE128';
}
const AR = '٠١٢٣٤٥٦٧٨٩';
/** قارئات HID تكتب حسب لغة لوحة المفاتيح، لذا نحول الأرقام العربية ونزيل الفراغات */
export function cleanCode(raw: string): string {
  return raw.trim().replace(/[٠-٩]/g, (c) => String(AR.indexOf(c))).replace(/[\s‎‏]/g, '');
}
/** UPC-A يُقرأ أحياناً كـ EAN-13 بصفر إضافي */
export function codeCandidates(code: string): string[] {
  const c = cleanCode(code); const out = [c];
  if (/^\d{12}$/.test(c)) out.push('0' + c);
  if (/^0\d{12}$/.test(c)) out.push(c.slice(1));
  return out;
}
