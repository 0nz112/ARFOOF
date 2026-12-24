import { bad } from './http';

type Cell = string | number | null | undefined | Date;
export async function toXlsx(sheets: { name: string; head: string[]; rows: Cell[][] }[]): Promise<Buffer> {
  const { default: write } = await import('write-excel-file/node');
  return write(sheets.map((s) => ({
    sheet: s.name.slice(0, 31), rightToLeft: true, stickyRowsCount: 1,
    columns: s.head.map((h, i) => ({ width: Math.min(45, Math.max(12, h.length + 4, ...s.rows.slice(0, 200).map((r) => String(r[i] ?? '').length + 2))) })),
    data: [s.head.map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#0B5C63', textColor: '#FFFFFF' })),
      ...s.rows.map((r) => r.map((v) => (v == null || v === '' ? null : typeof v === 'number' ? { type: Number, value: v, format: Number.isInteger(v) ? '#,##0' : '#,##0.00' } : { type: String, value: v instanceof Date ? v.toISOString().slice(0, 10) : String(v) })))],
  })) as any).toBuffer();
}
/** يحيّد القيم التي قد ينفذها Excel كصيغة */
const safe = (v: Cell) => { const s = v == null ? '' : String(v); return typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
export const toCsv = (head: string[], rows: Cell[][]) => '﻿' + [head, ...rows].map((r) => r.map((v) => { const s = safe(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');

export async function parseTable(buf: Buffer, name: string): Promise<Cell[][]> {
  if (/\.csv$/i.test(name)) {
    const text = buf.toString('utf8').replace(/^﻿/, ''); const sep = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
    const rows: string[][] = [[]]; let cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === sep) { rows.at(-1)!.push(cur); cur = ''; }
      else if (ch === '\n') { rows.at(-1)!.push(cur.replace(/\r$/, '')); cur = ''; rows.push([]); }
      else cur += ch;
    }
    rows.at(-1)!.push(cur); return rows.map((r) => r.map((s) => (/^'[=+\-@]/.test(s) ? s.slice(1) : s)));
  }
  try { const m = await import('read-excel-file/node'); return (await (m as any).readSheet(buf)) as Cell[][]; }
  catch { throw bad('BAD_FILE', 'تعذر قراءة الملف، استخدم xlsx أو csv', 'Could not read the file. Use xlsx or csv'); }
}
