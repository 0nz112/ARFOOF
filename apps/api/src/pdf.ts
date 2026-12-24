import bidiFactory from 'bidi-js';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { D, formatMoney, PAYMENT_METHOD } from '@rufuf/shared';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

const bidi = (bidiFactory as any)();
const dir = join(dirname(require.resolve('@fontsource/ibm-plex-sans-arabic/package.json')), 'files');
const font = (s: string, w: number) => readFileSync(join(dir, `ibm-plex-sans-arabic-${s}-${w}-normal.woff`));
const FONTS = { ar: font('arabic', 400), arB: font('arabic', 700), la: font('latin', 400), laB: font('latin', 700) };
const isAr = (ch: string) => /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(ch);

type Doc = PDFKit.PDFDocument;
/** نص ثنائي الاتجاه: يقسم إلى مقاطع بترتيبها المرئي ويختار الخط العربي أو اللاتيني لكل مقطع */
export function runs(input: string) {
  const text = input.normalize('NFC'); const lv = bidi.getEmbeddingLevels(text, 'rtl'); const out: { t: string; ar: boolean; level: number }[] = [];
  // ملف الخط العربي لا يحوي الفراغ وعلامات الترقيم، فكل ما ليس حرفاً عربياً يُرسم بالخط اللاتيني، والكلمة العربية تبقى كتلة واحدة لتتصل حروفها
  for (let i = 0; i < text.length; i++) {
    if (/[\u200E\u200F]/.test(text[i])) continue;
    const level = lv.levels[i], ar = isAr(text[i]), last = out.at(-1);
    if (last && last.level === level && last.ar === ar) last.t += text[i]; else out.push({ t: text[i], ar, level });
  }
  const max = Math.max(0, ...out.map((r) => r.level));
  for (let l = max; l >= 1; l--) for (let i = 0; i < out.length; i++) if (out[i].level >= l) { let j = i; while (j + 1 < out.length && out[j + 1].level >= l) j++; out.splice(i, j - i + 1, ...out.slice(i, j + 1).reverse()); i = j; }
  const mirror: Record<string, string> = { '(': ')', ')': '(', '«': '»', '»': '«' };
  return out.map((r) => (r.level % 2 && !r.ar ? { ...r, t: [...r.t].reverse().map((x) => mirror[x] ?? x).join('') } : r));
}
class Rtl {
  constructor(public d: Doc) { for (const [k, v] of Object.entries(FONTS)) d.registerFont(k, v as any); }
  private set(ar: boolean, bold: boolean, size: number) { return this.d.font((ar ? 'ar' : 'la') + (bold ? 'B' : '')).fontSize(size); }
  width(t: string, size = 10, bold = false) { return runs(t).reduce((w, r) => w + this.set(r.ar, bold, size).widthOfString(r.t), 0); }
  /** x هو حافة البداية: يمين للمحاذاة right، يسار للمحاذاة left */
  text(t: string, x: number, y: number, o: { size?: number; bold?: boolean; align?: 'right' | 'left' | 'center'; color?: string; max?: number } = {}) {
    const { size = 10, bold = false, align = 'right', color = '#10282B' } = o; let s = String(t ?? '');
    if (o.max) while (s.length > 2 && this.width(s, size, bold) > o.max) s = s.slice(0, -2).trimEnd() + '…';
    const w = this.width(s, size, bold); let cx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    for (const r of runs(s)) { this.set(r.ar, bold, size).fillColor(color); const base = (this.d as any)._font.ascender / 1000 * size; this.d.text(r.t, cx, y - base + size * 0.95, { lineBreak: false, features: undefined }); cx += this.d.widthOfString(r.t); }
    return w;
  }
  wrap(t: string, x: number, y: number, width: number, o: { size?: number; color?: string; align?: 'right' | 'center' } = {}) {
    const size = o.size ?? 9; let line = '';
    for (const w of t.split(/\s+/)) { if (line && this.width(line + ' ' + w, size) > width) { this.text(line, x, y, o); y += size * 1.6; line = w; } else line = line ? line + ' ' + w : w; }
    if (line) { this.text(line, x, y, o); y += size * 1.6; } return y;
  }
  table(head: string[], rows: string[][], y: number, cols: number[], color: string, L: number, R: number) {
    const drawHead = () => { this.d.rect(L, y, R - L, 22).fill(color); let x = R; head.forEach((h, i) => { this.text(h, x - 8, y + 6, { bold: true, color: '#fff', size: 9 }); x -= cols[i]; }); y += 22; };
    drawHead();
    for (const r of rows) {
      if (y > 770) { this.d.addPage(); y = 40; drawHead(); }
      let x = R; r.forEach((c, i) => { this.text(c, x - 8, y + 6, { size: 9, max: cols[i] - 12 }); x -= cols[i]; });
      y += 22; this.d.moveTo(L, y).lineTo(R, y).lineWidth(0.5).strokeColor('#D5DEDC').stroke();
    }
    return y;
  }
}
const finish = (d: Doc) => new Promise<Buffer>((ok) => { const b: Buffer[] = []; d.on('data', (x) => b.push(x)); d.on('end', () => ok(Buffer.concat(b))); d.end(); });
const when = (d: Date, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(d).replace(',', '');
const dmy = (d: string) => d.split('-').reverse().join('/');

export async function invoicePdf(s: any, { store, settings: st }: any, logo: Buffer | null, base: string): Promise<Buffer> {
  const d = new PDFDocument({ size: 'A4', margin: 0, info: { Title: s.number, Author: store.name } }), r = new Rtl(d), L = 42, R = 553, m = (v: any) => formatMoney(v, st);
  let top = 46;
  if (logo) { d.image(await sharp(logo).png().toBuffer(), R - 56, top, { fit: [56, 56], align: 'right' }); }
  const tx = logo ? R - 68 : R;
  r.text(store.name, tx, top, { size: 20, bold: true }); r.text([st.address, st.phone].filter(Boolean).join('  |  '), tx, top + 30, { size: 9, color: '#53686A' });
  r.text(s.status === 'VOIDED' ? 'فاتورة ملغاة' : 'فاتورة بيع', L, top, { size: 16, bold: true, align: 'left', color: s.status === 'VOIDED' ? '#B8243F' : st.primaryColor }); r.text(s.number, L, top + 26, { size: 11, align: 'left' });
  let y = 122; d.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor(st.primaryColor).stroke(); y += 14;
  const info: [string, string][] = [['التاريخ', when(s.soldAt, st.timezone)], ['الكاشير', s.cashier || 'المتجر الإلكتروني'], ['الفرع', s.branch], ['الزبون', s.customer ? `${s.customer.name}  ${s.customer.phone}` : 'زبون نقدي']];
  info.forEach(([k, v], i) => { const x = i % 2 ? 290 : R, yy = y + Math.floor(i / 2) * 18; const w = r.text(k + ':', x, yy, { size: 9, color: '#53686A' }); r.text(v, x - w - 6, yy, { size: 9, bold: true }); }); y += 48;
  y = r.table(['المنتج', 'الكمية', 'السعر', 'الخصم', 'المجموع'], s.items.map((i: any) => [i.name, String(D(i.qty)), m(i.unitPrice), D(i.discount).gt(0) ? m(i.discount) : '-', m(i.total)]), y, [211, 55, 85, 75, 85], st.primaryColor, L, R) + 14;
  if (y > 620) { d.addPage(); y = 46; }
  const y0 = y; const row = (k: string, v: string, b = false) => { r.text(k, 300, y, { size: b ? 12 : 9.5, bold: b }); r.text(v, L, y, { size: b ? 12 : 9.5, bold: b, align: 'left' }); y += b ? 24 : 18; };
  row('المجموع الفرعي', m(s.subtotal)); const disc = D(s.itemDiscount).plus(s.discount).plus(s.couponDiscount).plus(s.pointsDiscount); if (disc.gt(0)) row('الخصومات', m(disc)); if (D(s.deliveryFee).gt(0)) row('التوصيل', m(s.deliveryFee)); if (!D(s.rounding).isZero()) row('تقريب نقدي', m(s.rounding));
  y += 2; d.rect(L - 6, y - 5, 270, 24).fill(st.tagColor); row('المجموع النهائي', m(s.total), true); y += 4;
  for (const p of s.payments.filter((p: any) => p.direction === 'IN')) row(`مدفوع: ${PAYMENT_METHOD[p.method][0]}`, m(p.amount)); if (D(s.change).gt(0)) row('الباقي للزبون', m(s.change)); if (D(s.due).gt(0)) row('المتبقي بذمة الزبون', m(s.due)); if (D(s.refunded).gt(0)) row('مرتجعات', m(s.refunded));
  if (st.receiptShowQr) { d.image(await QRCode.toBuffer(`${base}/verify/${s.verifyToken}`, { margin: 0, width: 240 }), R - 84, y0, { width: 84 }); r.text('امسح للتحقق من الفاتورة', R, y0 + 92, { size: 8, color: '#53686A' }); }
  y = Math.max(y, y0 + 115) + 14; if (st.returnPolicy) { r.text('سياسة الاستبدال والاسترجاع', R, y, { size: 9, bold: true }); r.wrap(st.returnPolicy, R, y + 16, R - L, { size: 8.5, color: '#53686A' }); }
  return finish(d);
}

export async function reportPdf({ store, settings: st }: any, from: string, to: string, sheets: { name: string; head: string[]; rows: any[][] }[], money: (v: any) => string): Promise<Buffer> {
  const d = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'تقرير', Author: store.name } }), r = new Rtl(d), L = 42, R = 553;
  r.text(store.name, R, 42, { size: 18, bold: true }); r.text(`التقرير المالي من ${dmy(from)} إلى ${dmy(to)}`, R, 70, { size: 10, color: '#53686A' });
  let y = 100; const isCount = (h: string) => /الفواتير|الكمية|العمليات/.test(h);
  for (const s of sheets) {
    if (y > 680) { d.addPage(); y = 42; }
    r.text(s.name, R, y, { size: 12, bold: true, color: st.primaryColor }); y += 22;
    const rest = (R - L - 190) / (s.head.length - 1);
    y = r.table(s.head, s.rows.map((row) => row.map((v, i) => (typeof v === 'number' ? (isCount(s.head[i]) || /^عدد/.test(String(row[0])) ? D(v).toString() : money(v)) : String(v ?? '')))), y, [190, ...s.head.slice(1).map(() => rest)], st.primaryColor, L, R) + 24;
  }
  return finish(d);
}
