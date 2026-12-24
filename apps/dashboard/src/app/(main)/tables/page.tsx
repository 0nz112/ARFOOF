'use client'
import { api, Button, Checkbox, Dialog, Empty, Input, Loaded, PageHead, Tag, useSchemaForm, useUi } from '@platform/ui'
import { saveTable, type Table } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useMayChange } from '../../../me.tsx'

export default function Page() {
  const { t, number } = useUi(), client = useQueryClient(), can = useMayChange('settings.manage'), [open, setOpen] = useState<Table | 'new' | null>(null), query = useQuery({ queryKey: ['tables'], queryFn: () => api<Table[]>('GET', '/tables') }), add = can && <Button kind="primary" onClick={() => setOpen('new')}>{t('table.add')}</Button>
  return <><PageHead title={t('table.title')}>{(query.data?.length ?? 0) > 0 && add}</PageHead><p className="-mt-3 mb-5 text-muted">{t('table.manage_help')}</p><Loaded query={query}>{(all) => all.length === 0 ? <div className="panel"><Empty title={t('table.none')}>{add}</Empty></div> : <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">{all.map((x) => <li key={x.id}><button type="button" disabled={!can} onClick={() => setOpen(x)} className="panel flex min-h-24 w-full flex-col items-start justify-between p-4 text-start hover:border-line-strong"><b>{x.name}</b><span className="text-[0.87rem] text-muted">{!x.isActive ? <Tag tone="bg-sunk text-muted">{t('store.off')}</Tag> : x.bill ? <Tag tone="bg-warn-soft text-warn">{t('table.open')}</Tag> : x.seats ? t('table.seats', { n: number(x.seats) }) : t('table.free')}</span></button></li>)}</ul>}</Loaded>
    {open && <Editor table={open === 'new' ? null : open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void client.invalidateQueries({ queryKey: ['tables'] }) }} />}</>
}
function Editor({ table: x, onClose, onDone }: { table: Table | null; onClose(): void; onDone(): void }) {
  const { t } = useUi(), { form, submit, busy } = useSchemaForm(saveTable, { name: x?.name ?? '', seats: x?.seats ?? '', isActive: x?.isActive ?? true }, async (v) => { await api(x ? 'PATCH' : 'POST', x ? `/tables/${x.id}` : '/tables', v); onDone() })
  return <Dialog title={t(x ? 'table.edit' : 'table.add')} onClose={onClose}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4"><Input form={form} name="name" label={t('table.name')} hint={t('table.name_hint')} autoFocus /><Input form={form} name="seats" label={t('table.chairs')} type="number" min={1} optional /><Checkbox form={form} name="isActive" label={t('table.in_use')} /><Button type="submit" kind="primary" busy={busy} className="w-full">{t('common.save')}</Button></form></Dialog>
}
