'use client'
import { api, Button, Entrance, Input, useSchemaForm, useUi } from '@platform/ui'
import { mfaCode, platformLogin, type MfaSetup } from '@platform/validation'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import QRCode from 'qrcode'
import { useState } from 'react'
import { fetchMe } from '../../me.tsx'

type Step = { at: 'password' } | { at: 'code' } | { at: 'setup'; secret: string; image: string } | { at: 'recovery'; codes: string[] }

export default function Page() {
  const { t } = useUi(), [step, setStep] = useState<Step>({ at: 'password' }), router = useRouter(), client = useQueryClient()
  const enter = () => { client.clear(); router.replace('/') }
  if (step.at === 'password') return <Password next={async () => {
    const me = await fetchMe()
    if (me.mfa !== 'set_up') return setStep({ at: 'code' })
    const setup = await api<MfaSetup>('POST', '/platform/auth/mfa/setup')
    setStep({ at: 'setup', secret: setup.secret, image: await QRCode.toDataURL(setup.uri, { margin: 2, width: 400, errorCorrectionLevel: 'M' }) })
  }} />
  if (step.at === 'recovery') return <Entrance title={t('mfa.recovery_title')} help={t('mfa.recovery_help')}>
    <ul dir="ltr" className="panel divide-y divide-line px-4">{step.codes.map((c) => <li key={c} className="py-1.5 text-center font-medium tracking-wide tabular-nums">{c}</li>)}</ul>
    <Button className="mt-5 w-full" onClick={() => void navigator.clipboard.writeText(step.codes.join('\n'))}>{t('common.copy')}</Button><Button kind="primary" className="mt-2 w-full" onClick={enter}>{t('mfa.recovery_done')}</Button></Entrance>
  return <Entrance title={t(step.at === 'setup' ? 'mfa.setup_title' : 'mfa.enter_title')} help={t(step.at === 'setup' ? 'mfa.setup_help' : 'mfa.enter_help')}>
    {step.at === 'setup' && <div className="mb-6 text-center"><img src={step.image} alt="" className="mx-auto size-52 rounded-control bg-white" /><p className="mt-3 text-[0.87rem] text-muted">{t('mfa.manual')}</p><p dir="ltr" className="break-all font-medium">{step.secret.match(/.{1,4}/g)?.join(' ')}</p></div>}
    <Code next={(codes) => (codes ? setStep({ at: 'recovery', codes }) : enter())} /></Entrance>
}
function Password({ next }: { next(): Promise<void> }) {
  const { t } = useUi()
  const { form, submit, busy } = useSchemaForm(platformLogin, { email: '', password: '' }, async (v) => { await api('POST', '/platform/auth/login', v); await next() })
  return <Entrance title={t('login.title')}><form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
    <Input form={form} name="email" label={t('login.email')} type="email" autoComplete="username" code autoFocus /><Input form={form} name="password" label={t('login.password')} type="password" autoComplete="current-password" code />
    <Button type="submit" kind="primary" busy={busy} className="w-full">{t('login.submit')}</Button></form></Entrance>
}
function Code({ next }: { next(codes: string[] | null): void }) {
  const { t } = useUi()
  const { form, submit, busy } = useSchemaForm(mfaCode, { code: '' }, async (v) => next((await api<{ recoveryCodes: string[] | null }>('POST', '/platform/auth/mfa/verify', v)).recoveryCodes))
  return <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4"><Input form={form} name="code" label={t('mfa.code')} autoComplete="one-time-code" code autoFocus /><Button type="submit" kind="primary" busy={busy} className="w-full">{t('mfa.submit')}</Button></form>
}
