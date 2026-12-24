'use client';
import { D, formatMoney, PAYMENT_METHOD } from '@rufuf/shared';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { api, img, post } from './api';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
type T = (ar: string, en: string) => string;
export interface PrintCtx { store: any; lang: 'ar' | 'en'; t: T }

/** شريط باركود كـ SVG بعرض وحدات مضاعف لنقاط الطابعة (203dpi) كي تبقى الخطوط حادة وقابلة للقراءة */
export function barcodeSvg(code: string, format: string, maxMm: number, heightMm: number): string {
  const run = (f: string) => { const o: any = {}; JsBarcode(o, code, { format: f, flat: true, displayValue: false, margin: 0 }); return o.encodings.map((e: any) => e.data).join('') as string; };
  let bits: string; try { bits = run(format); } catch { bits = run('CODE128'); }
  const dot = 25.4 / 203, mod = Math.max(dot, Math.floor(maxMm / bits.length / dot) * dot); let rects = '';
  for (let i = 0; i < bits.length; ) { if (bits[i] === '1') { let j = i; while (bits[j] === '1') j++; rects += `<rect x="${i}" width="${j - i}" height="10"/>`; i = j; } else i++; }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${bits.length} 10" preserveAspectRatio="none" shape-rendering="crispEdges" style="width:${Math.min(maxMm, mod * bits.length).toFixed(3)}mm;height:${heightMm}mm;display:block;margin:0 auto">${rects}</svg>`;
}

const RECEIPT_CSS = (w: number) => `*{box-sizing:border-box}html,body{margin:0!important;padding:0!important;background:#fff!important;color:#000!important;min-height:0!important}body{width:${w}mm;font:500 ${w < 60 ? 10.5 : 12}px/1.5 'IBM Plex Sans Arabic',sans-serif;padding:2mm ${w < 60 ? 2 : 3}mm 5mm!important}
h1{font:700 ${w < 60 ? 15 : 19}px/1.3 'IBM Plex Sans Arabic';margin:0}.c{text-align:center}.logo{display:block;margin:0 auto 1mm;max-height:15mm;max-width:60%;filter:grayscale(1) contrast(1.3)}.r{display:flex;justify-content:space-between;gap:3mm}.r b,.n{unicode-bidi:isolate;font-variant-numeric:tabular-nums;white-space:nowrap}hr{border:0;border-top:1px dashed #000;margin:1.6mm 0}.it{margin:1mm 0}.it .d{font-weight:400}.tot{border:1.5px solid #000;padding:1mm 2mm;margin:1.5mm 0;font-size:1.3em;font-weight:700}.s{font-size:.88em;font-weight:400}.void{border:2px solid #000;font-weight:700;text-align:center;margin:1mm 0}p{margin:0}`;

const head = (x: PrintCtx, title: string) => { const s = x.store.settings; return `${s.receiptShowLogo && s.logoId ? `<img class="logo" src="${location.origin}${img(s.logoId, 400)}">` : ''}<div class="c"><h1>${esc(x.lang === 'en' && x.store.nameEn ? x.store.nameEn : x.store.name)}</h1>${s.address ? `<p class="s">${esc(s.address)}</p>` : ''}${s.phone ? `<p class="s n" dir="ltr">${esc(s.phone)}</p>` : ''}<p style="font-weight:700;margin-top:1mm">${esc(title)}</p></div><hr>`; };
const row = (k: string, v: string) => `<div class="r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
const when = (d: any, x: PrintCtx) => new Intl.DateTimeFormat('en-GB', { timeZone: x.store.settings.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(d));
const page = (w: number, body: string, x: PrintCtx) => `<!doctype html><html dir="${x.lang === 'ar' ? 'rtl' : 'ltr'}" lang="${x.lang}"><head><meta charset="utf-8">${[...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map((l) => `<link rel="stylesheet" href="${l.href}">`).join('')}<style>${RECEIPT_CSS(w)}</style></head><body>${body}</body></html>`;

export async function saleReceipt(s: any, x: PrintCtx): Promise<string> {
  const st = x.store.settings, m = (v: any) => formatMoney(v, st, x.lang), { t } = x, w = Number(st.receiptWidth);
  const disc = D(s.itemDiscount).plus(s.discount ?? 0).plus(s.couponDiscount ?? 0).plus(s.pointsDiscount ?? 0);
  const qr = st.receiptShowQr && s.verifyToken ? await QRCode.toString(`${location.origin}/verify/${s.verifyToken}`, { type: 'svg', margin: 0 }) : '';
  return page(w, head(x, s.pending ? t('وصل مؤقت بلا اتصال', 'Offline receipt') : t('فاتورة بيع', 'Sales receipt')) + (s.status === 'VOIDED' ? `<div class="void">${t('ملغاة', 'VOID')}</div>` : '') +
    row(t('رقم الفاتورة', 'Invoice'), s.number) + row(t('التاريخ', 'Date'), when(s.soldAt, x)) + row(t('الكاشير', 'Cashier'), s.cashier || t('المتجر الإلكتروني', 'Online store')) + (s.customer ? row(t('الزبون', 'Customer'), s.customer.name) : '') + '<hr>' +
    s.items.map((i: any) => `<div class="it"><div>${esc(i.name)}</div><div class="r d"><span class="n">${esc(Number(i.qty))} × ${esc(m(i.unitPrice))}</span><b>${esc(m(D(i.qty).mul(i.unitPrice)))}</b></div>${D(i.discount).gt(0) ? `<div class="r s"><span>${t('خصم', 'Discount')}</span><b>-${esc(m(i.discount))}</b></div>` : ''}</div>`).join('') + '<hr>' +
    (disc.gt(0) ? row(t('المجموع قبل الخصم', 'Subtotal'), m(s.subtotal)) + row(t('الخصومات', 'Discounts'), '-' + m(disc)) : '') + (D(s.deliveryFee).gt(0) ? row(t('التوصيل', 'Delivery'), m(s.deliveryFee)) : '') + (!D(s.rounding).isZero() ? row(t('تقريب', 'Rounding'), m(s.rounding)) : '') +
    `<div class="r tot"><span>${t('المجموع', 'Total')}</span><b>${esc(m(s.total))}</b></div>` +
    row(t('المدفوع', 'Paid'), m(s.received)) + (D(s.change).gt(0) ? row(t('الباقي للزبون', 'Change'), m(s.change)) : '') + (D(s.due).gt(0) ? row(t('المتبقي بذمة الزبون', 'Balance due'), m(s.due)) : '') + (D(s.refunded).gt(0) ? row(t('مرتجعات', 'Refunded'), m(s.refunded)) : '') +
    row(t('طريقة الدفع', 'Payment'), [...new Set<string>(s.payments.filter((p: any) => p.direction !== 'OUT').map((p: any) => t(...PAYMENT_METHOD[p.method])))].concat(D(s.due).gt(0) ? [t('آجل', 'Credit')] : []).join(' + ')) + '<hr>' +
    (st.returnPolicy ? `<p class="s c">${esc(st.returnPolicy)}</p>` : '') + (qr ? `<div style="width:24mm;margin:2.5mm auto 0">${qr}</div>` : ''), x);
}
export function orderReceipt(o: any, x: PrintCtx): string {
  const st = x.store.settings, m = (v: any) => formatMoney(v, st, x.lang), { t } = x;
  return page(Number(st.receiptWidth), head(x, o.fulfillment === 'PICKUP' ? t('طلب إلكتروني، استلام من المحل', 'Online order, pickup') : t('طلب إلكتروني، توصيل', 'Online order, delivery')) + `<div class="c" style="font-size:1.4em;font-weight:700" dir="ltr">${esc(o.number)}</div>` + row(t('التاريخ', 'Date'), when(o.createdAt, x)) + row(t('الزبون', 'Customer'), o.customerName) + row(t('الهاتف', 'Phone'), o.phone) +
    (o.fulfillment === 'PICKUP' ? '' : `<p>${esc([o.governorate, o.city, o.address].filter(Boolean).join('، '))}</p>${o.landmark ? `<p>${t('أقرب نقطة دالة', 'Landmark')}: ${esc(o.landmark)}</p>` : ''}`) + (o.note ? `<p>${t('ملاحظات', 'Notes')}: ${esc(o.note)}</p>` : '') + '<hr>' +
    o.items.map((i: any) => `<div class="it"><div>${esc(i.name)}</div><div class="r d"><span class="n">${esc(Number(i.qty))} × ${esc(m(i.unitPrice))}</span><b>${esc(m(i.total))}</b></div></div>`).join('') + '<hr>' + row(t('المنتجات', 'Items'), m(o.subtotal)) + (D(o.discount).gt(0) ? row(t('الخصم', 'Discount'), '-' + m(o.discount)) : '') + (D(o.deliveryFee).gt(0) ? row(t('أجرة التوصيل', 'Delivery'), m(o.deliveryFee)) : '') +
    `<div class="r tot"><span>${o.status === 'DELIVERED' ? t('المجموع', 'Total') : t('المطلوب عند الاستلام', 'To collect')}</span><b>${esc(m(o.total))}</b></div>`, x);
}
export function returnReceipt(r: any, x: PrintCtx): string {
  const st = x.store.settings, m = (v: any) => formatMoney(v, st, x.lang), { t } = x;
  return page(Number(st.receiptWidth), head(x, t('وصل مرتجع', 'Return receipt')) + row(t('رقم المرتجع', 'Return'), r.number) + row(t('الفاتورة الأصلية', 'Original invoice'), r.saleNumber ?? r.sale?.number ?? '') + row(t('التاريخ', 'Date'), when(r.createdAt, x)) + (r.cashier ? row(t('الكاشير', 'Cashier'), r.cashier) : '') + '<hr>' + r.items.map((i: any) => `<div class="r"><span>${esc(i.name)} × ${Number(i.qty)}</span><b>${esc(m(i.amount))}</b></div>`).join('') + `<div class="r tot"><span>${t('قيمة المرتجع', 'Return value')}</span><b>${esc(m(r.total))}</b></div>` + (r.refund !== undefined ? row(t('أعيد إلى الزبون', 'Refunded to customer'), m(r.refund)) : '') + (r.fromDue ? row(t('خُصم من الدين', 'Taken off balance due'), m(r.fromDue)) : '') + (r.reason ? row(t('السبب', 'Reason'), r.reason) : ''), x);
}
export function shiftReceipt(s: any, x: PrintCtx): string {
  const st = x.store.settings, m = (v: any) => formatMoney(v, st, x.lang), { t } = x;
  return page(Number(st.receiptWidth), head(x, t('تقرير الوردية', 'Shift report')) + row(t('الكاشير', 'Cashier'), s.user) + row(t('الفتح', 'Opened'), when(s.openedAt, x)) + (s.closedAt ? row(t('الإغلاق', 'Closed'), when(s.closedAt, x)) : '') + '<hr>' + row(t('عدد الفواتير', 'Invoices'), String(s.invoices)) + row(t('المبيعات', 'Sales'), m(s.salesTotal)) + row(t('بطاقة', 'Card'), m(s.card)) + row(t('إلكتروني', 'Electronic'), m(s.electronic)) + row(t('آجل', 'Credit'), m(s.credit)) + '<hr>' + row(t('الرصيد الافتتاحي', 'Opening cash'), m(s.openingBalance)) + row(t('نقد وارد', 'Cash in'), m(s.cashIn)) + row(t('نقد صادر', 'Cash out'), m(s.cashOut)) + row(t('المتوقع في الدرج', 'Expected cash'), m(s.expectedCash)) + (s.closingBalance != null ? row(t('المعدود فعلاً', 'Counted cash'), m(s.closingBalance)) + `<div class="r tot"><span>${t('الفرق', 'Difference')}</span><b>${esc(m(s.difference))}</b></div>` : ''), x);
}

export interface LabelItem { name: string; code: string; format: string; sku: string; price: any; copies: number }
export interface LabelOpts { w: number; h: number; name: boolean; price: boolean; sku: boolean; store: boolean; logo: boolean }
export function labelHtml(i: LabelItem, o: LabelOpts, x: PrintCtx): string {
  const small = o.h <= 20, f = small ? 6.6 : o.h <= 30 ? 8.2 : 11, top = (o.store ? 1 : 0) + (o.name ? 1 : 0) + (o.logo && x.store.settings.logoId ? 1.6 : 0) + 1 + (o.price || o.sku ? 1.25 : 0), bh = Math.max(4.5, o.h - 2.4 - top * f * 0.3528 * 1.32);
  return `<div class="lb" style="width:${o.w}mm;height:${o.h}mm;font-size:${f}pt">${o.logo && x.store.settings.logoId ? `<img src="${location.origin}${img(x.store.settings.logoId, 160)}">` : ''}${o.store ? `<div class="st">${esc(x.store.name)}</div>` : ''}${o.name ? `<div class="nm">${esc(i.name)}</div>` : ''}${barcodeSvg(i.code, i.format, o.w - 4, bh)}<div class="cd" dir="ltr">${esc(i.code)}</div>${o.price || o.sku ? `<div class="ft">${o.price ? `<b>${esc(formatMoney(i.price, x.store.settings, x.lang))}</b>` : ''}${o.sku ? `<span dir="ltr">${esc(i.sku)}</span>` : ''}</div>` : ''}</div>`;
}
export const LABEL_CSS = `.lb{position:relative;overflow:hidden;background:#fff;color:#000;padding:1mm 2mm;font-family:'IBM Plex Sans Arabic',sans-serif;font-weight:600;line-height:1.3;text-align:center;display:flex;flex-direction:column;justify-content:center}.lb>div{white-space:nowrap;overflow:hidden;text-overflow:clip}.lb .st{font-weight:500;font-size:.88em}.lb .cd{font-weight:500;font-size:.9em;letter-spacing:.06em;line-height:1.25}.lb .ft{display:flex;justify-content:center;gap:2mm;align-items:baseline}.lb .ft b{font-size:1.2em}.lb .ft span{font-weight:400;font-size:.85em}.lb img{height:1.6em;margin:0 auto;filter:grayscale(1)}`;
export function labelsPage(items: LabelItem[], o: LabelOpts, x: PrintCtx): string {
  return `<!doctype html><html dir="${x.lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">${[...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map((l) => `<link rel="stylesheet" href="${l.href}">`).join('')}<style>*{box-sizing:border-box}html,body{margin:0!important;padding:0!important;background:#fff!important;min-height:0!important}@page{size:${o.w}mm ${o.h}mm;margin:0}.lb{break-after:page}.lb:last-child{break-after:auto}${LABEL_CSS}</style></head><body>${items.flatMap((i) => Array.from({ length: i.copies }, () => labelHtml(i, o, x))).join('')}</body></html>`;
}

/** الطباعة عبر المتصفح تفتح نافذة الطباعة. الطباعة المباشرة تحتاج برنامج QZ Tray مثبتاً على الجهاز */
export async function printHtml(html: string, o: { settings: any; kind: 'receipt' | 'label'; w: number; h?: number }): Promise<'browser' | 'qz'> {
  const printer = o.kind === 'label' ? o.settings.labelPrinterName : o.settings.printerName;
  if (o.settings.printMode === 'qz' && printer) { await qzPrint(html, printer, o); return 'qz'; }
  const f = document.createElement('iframe'); f.style.cssText = `position:fixed;inset-inline-start:-9999px;top:0;width:${o.w}mm;height:10mm;border:0`; f.setAttribute('aria-hidden', 'true'); document.body.append(f);
  await new Promise<void>((r) => { f.onload = () => r(); f.srcdoc = html; }); const d = f.contentDocument!, win = f.contentWindow!;
  await Promise.race([Promise.all([d.fonts.ready, ...[...d.images].map((i) => i.decode().catch(() => {}))]), new Promise((r) => setTimeout(r, 2500))]);
  if (!o.h) { const s = d.createElement('style'); s.textContent = `@page{size:${o.w}mm ${Math.ceil((d.body.scrollHeight * 25.4) / 96) + 3}mm;margin:0}`; d.head.append(s); }
  const done = () => setTimeout(() => f.remove(), 500); win.addEventListener('afterprint', done); win.focus(); win.print(); setTimeout(() => f.isConnected && f.remove(), 120000);
  return 'browser';
}
let signed = false;
async function qz() {
  const q: any = (await import('qz-tray')).default;
  if (!signed) { signed = true; const { certificate } = await api('/qz/certificate').catch(() => ({ certificate: null })); if (certificate) { q.security.setCertificatePromise((ok: any) => ok(certificate)); q.security.setSignatureAlgorithm('SHA512'); q.security.setSignaturePromise((request: string) => (ok: any, no: any) => post('/qz/sign', { request }).then((r) => ok(r.signature), no)); } }
  if (!q.websocket.isActive()) await q.websocket.connect({ retries: 1, delay: 1 }); return q;
}
export async function qzPrinters(): Promise<string[]> { const r = await (await qz()).printers.find(); return Array.isArray(r) ? r : [r]; }
async function qzPrint(html: string, printer: string, o: { w: number; h?: number }) {
  const q = await qz(); const cfg = q.configs.create(printer, { units: 'mm', size: { width: o.w, height: o.h ?? null }, margins: 0, colorType: 'grayscale', scaleContent: false });
  await q.print(cfg, [{ type: 'pixel', format: 'html', flavor: 'plain', data: html, options: { pageWidth: o.w } }]);
}
