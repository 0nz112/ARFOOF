'use client'
import { TOOLS, TRADE, type Look, type Tool, type Trade } from '@platform/commerce'
import { api, Button, PageHead, useUi } from '@platform/ui'
import { useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useState } from 'react'
import { Looks, Trades } from '../../../looks.tsx'
import { useMayChange, useMe } from '../../../me.tsx'

export default function Page() {
  const { t, setLook, toast, fail } = useUi(), me = useMe(), client = useQueryClient(), can = useMayChange('settings.manage'), [trade, setTrade] = useState<Trade>(me.business.trade), [look, setMine] = useState<Look>(me.business.look), [tools, setTools] = useState<Tool[]>(me.business.tools), [busy, setBusy] = useState(false)
  if (!me.business.isSetUp) return <><PageHead title={t('nav.workspace')} /><Link href="/setup" className="cta inline-flex min-h-11 items-center px-5 font-medium">{t('setup.start')}</Link></>
  const save = async () => { setBusy(true); try { await api('PUT', '/workspace', { category: trade, look, tools }); setLook(look); toast(t('common.saved')); await client.invalidateQueries() } catch (e) { fail(e) } finally { setBusy(false) } }
  return <><PageHead title={t('nav.workspace')} /><fieldset disabled={!can} className="space-y-9">
    <section><h2>{t('look.title')}</h2><p className="mb-4 text-muted">{t('look.help')}</p><Looks chosen={look} onChoose={setMine} /></section>
    <section><h2>{t('create.category')}</h2><p className="mb-4 text-muted">{t('tool.trade_help')}</p><Trades chosen={trade} onChoose={(k) => { setTrade(k); setTools([...TRADE[k].tools]) }} /></section>
    <section><h2>{t('tool.title')}</h2><p className="mb-3 text-muted">{t('tool.help')}</p><div className="panel divide-y divide-line px-5">{TOOLS.map((k) => <label key={k} className="flex cursor-pointer items-center gap-4 py-3.5"><input type="checkbox" checked={tools.includes(k)} onChange={(e) => setTools(e.target.checked ? [...tools, k] : tools.filter((x) => x !== k))} className="size-5 shrink-0 accent-(--brand)" /><span><b className="block font-semibold">{t(`tool.${k}`)}</b><span className="text-[0.9rem] text-muted">{t(`tool.${k}_help`)}</span></span></label>)}</div></section>
    {can && <Button kind="primary" busy={busy} onClick={() => void save()}>{t('common.save')}</Button>}</fieldset></>
}
