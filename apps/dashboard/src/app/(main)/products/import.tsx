'use client'
import { api, Button, Dialog, Failure, useUi } from '@platform/ui'
import type { importProducts, z } from '@platform/validation'
import { useState } from 'react'
import { parseCsv, toRows } from './sheet.ts'

export function ImportDialog({ onClose }: { onClose(): void }) {
  const { t, number, toast, fail } = useUi(), [rows, setRows] = useState<z.input<typeof importProducts>['rows'] | null>(null), [bad, setBad] = useState(''), [busy, setBusy] = useState(false)
  const read = async (file: File | undefined) => {
    setBad(''); setRows(null); if (!file) return
    try { const table = /\.csv$/i.test(file.name) ? parseCsv(await file.text()) : (await (await import('read-excel-file')).default(file)).map((r) => r.map((c) => (c === null ? '' : String(c)))); const found = toRows(table); if (found) setRows(found); else setBad(t('product.import_bad')) } catch { setBad(t('product.import_bad')) }
  }
  const save = async () => { setBusy(true); try { const r = await api<{ created: number }>('POST', '/products/import', { rows }); toast(t('product.import_done', { n: number(r.created) })); onClose() } catch (e) { const f = e instanceof Failure ? Object.keys(e.fields)[0]?.match(/^rows\.(\d+)/) : null; if (f) setBad(`${t('field.invalid')}: ${number(Number(f[1]) + 2)}`); fail(e) } finally { setBusy(false) } }
  return <Dialog title={t('product.import')} help={t('product.import_help')} onClose={onClose}><input type="file" accept=".xlsx,.csv" aria-label={t('product.import')} onChange={(e) => void read(e.target.files?.[0])} className="control" />{bad && <p role="alert" className="mt-3 font-medium text-bad">{bad}</p>}
    {rows && <><p className="mt-4 font-semibold">{t('product.import_ready', { n: number(rows.length) })}</p><ul className="mt-2 divide-y divide-line">{rows.slice(0, 5).map((r, i) => <li key={i} className="flex justify-between gap-3 py-1.5"><span>{r.name}</span><span className="text-muted">{r.price as number}</span></li>)}</ul></>}
    <div className="mt-6 flex justify-end gap-2"><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" disabled={!rows} busy={busy} onClick={() => void save()}>{t('product.import')}</Button></div></Dialog>
}
