'use client'
import { api, Button, Empty, Loaded, PageHead, Tag, useUi } from '@platform/ui'
import type { Expiring } from '@platform/validation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useMayChange } from '../../../me.tsx'

export default function Page() {
  const { t, number, date, toast, fail } = useUi(), client = useQueryClient(), can = useMayChange('inventory.manage'), [busy, setBusy] = useState(''), query = useQuery({ queryKey: ['expiring'], queryFn: () => api<Expiring[]>('GET', '/stock/expiring') })
  const writeOff = async (e: Expiring) => { if (!window.confirm(t('expiry.confirm', { n: number(e.quantity), name: e.name }))) return; setBusy(e.batchId); try { await api('POST', '/stock/adjust', { variantId: e.variantId, batchId: e.batchId, quantity: e.quantity, kind: 'expiry', reason: t('move.expiry') }); toast(t('common.saved')); await client.invalidateQueries() } catch (x) { fail(x) } finally { setBusy('') } }
  return <><PageHead title={t('expiry.title')} /><p className="-mt-3 mb-5 max-w-[65ch] text-muted">{t('expiry.help')}</p><div className="panel"><Loaded query={query}>{(all) => all.length === 0 ? <Empty title={t('expiry.none')} help={t('expiry.none_help')} /> : <div className="relative overflow-x-auto"><table className="data"><thead><tr><th>{t('product.name')}</th><th>{t('expiry.date')}</th><th>{t('common.quantity')}</th><th><span className="sr-only">{t('expiry.write_off')}</span></th></tr></thead><tbody>{all.map((e) => <tr key={e.batchId}><td className="min-w-44 font-medium">{e.name}{e.batchNumber !== e.expiresOn && <span className="block text-[0.85rem] text-muted">{t('expiry.batch')} <bdi>{e.batchNumber}</bdi></span>}</td><td className="whitespace-nowrap">{date(e.expiresOn)} <Tag tone={e.days < 0 ? 'bg-bad-soft text-bad' : e.days <= 30 ? 'bg-warn-soft text-warn' : 'bg-sunk text-muted'}>{e.days < 0 ? t('expiry.gone') : e.days === 0 ? t('expiry.today') : t('expiry.days', { n: number(e.days) })}</Tag></td><td>{number(e.quantity)}</td><td className="text-end">{can && e.days < 0 && <Button kind="danger" busy={busy === e.batchId} onClick={() => void writeOff(e)}>{t('expiry.write_off')}</Button>}</td></tr>)}</tbody></table></div>}</Loaded></div></>
}
