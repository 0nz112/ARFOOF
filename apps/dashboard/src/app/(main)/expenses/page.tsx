'use client'
import { api, Button, Checkbox, Dialog, Empty, Input, Loaded, PageHead, Select, useSchemaForm, useUi } from '@platform/ui'
import { createExpense, type Expense } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useMayChange } from '../../../me.tsx'

interface Data { items: Expense[]; categories: { id: string; nameAr: string; nameEn: string }[] }
export default function Page() {
  const { t, money, date } = useUi(), can = useMayChange('cash.expense'), [adding, setAdding] = useState(false), client = useQueryClient(), query = useQuery({ queryKey: ['expenses'], queryFn: () => api<Data>('GET', '/expenses') }), add = can && <Button kind="primary" onClick={() => setAdding(true)}>{t('expense.add')}</Button>
  return <><PageHead title={t('nav.expenses')}>{add}</PageHead><div className="panel"><Loaded query={query}>{(d) => <>{d.items.length === 0 ? <Empty title={t('expense.empty')} /> : <div className="relative overflow-x-auto"><table className="data"><thead><tr><th>{t('expense.category')}</th><th>{t('expense.amount')}</th><th>{t('common.date')}</th><th>{t('stock.by')}</th></tr></thead><tbody>{d.items.map((e) => <tr key={e.id}><td className="min-w-40 font-medium">{e.category}{e.description && <span className="block text-[0.87rem] font-normal text-muted">{e.description}</span>}</td><td className="whitespace-nowrap font-semibold">{money(e.amount)}</td><td className="whitespace-nowrap">{date(`${e.spentOn}T12:00:00Z`)}</td><td className="whitespace-nowrap text-muted">{e.by}</td></tr>)}</tbody></table></div>}
    {adding && <Add categories={d.categories} onClose={() => setAdding(false)} onDone={() => { setAdding(false); void client.invalidateQueries() }} />}</>}</Loaded></div></>
}
function Add({ categories, onClose, onDone }: { categories: Data['categories']; onClose(): void; onDone(): void }) {
  const { t, name } = useUi(), { form, submit, busy } = useSchemaForm(createExpense, { categoryId: categories[0]?.id ?? '', amount: '', spentOn: new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10), description: '', fromRegister: false }, async (v) => { await api('POST', '/expenses', v); onDone() })
  return <Dialog title={t('expense.add')} onClose={onClose}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4"><Select form={form} name="categoryId" label={t('expense.category')}>{categories.map((c) => <option key={c.id} value={c.id}>{name(c)}</option>)}</Select><Input form={form} name="amount" label={t('expense.amount')} type="number" min={1} inputMode="numeric" /><Input form={form} name="spentOn" label={t('common.date')} type="date" /><Input form={form} name="description" label={t('common.note')} optional /><Checkbox form={form} name="fromRegister" label={t('expense.from_drawer')} /><Button type="submit" kind="primary" busy={busy} className="w-full">{t('expense.add')}</Button></form></Dialog>
}
