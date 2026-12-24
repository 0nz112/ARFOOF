'use client'
import type { NewCredentials } from '@platform/validation'
import { X } from 'lucide-react'
import { Dialog as Radix } from 'radix-ui'
import type { ReactNode } from 'react'
import { useUi } from './context.tsx'
import { Button, CopyLine } from './parts.tsx'

export function Dialog({ title, help, onClose, locked = false, wide = false, full = false, children }: { title: string; help?: string; onClose(): void; locked?: boolean; wide?: boolean; /** Fills the screen on a phone. */ full?: boolean; children: ReactNode }) {
  const { t } = useUi()
  const guard = (e: Event) => { if (locked) e.preventDefault() }
  return (
    <Radix.Root open onOpenChange={(open) => { if (!open) onClose() }}><Radix.Portal>
      <Radix.Overlay className="fixed inset-0 z-40 overflow-y-auto bg-(--shade) animate-[overlay-in_120ms_ease-out]"><div className="flex min-h-full items-end justify-center sm:items-center sm:p-6">
        <Radix.Content onEscapeKeyDown={guard} onPointerDownOutside={guard} {...(!help && { 'aria-describedby': undefined })} className={`relative w-full rounded-t-panel bg-solid p-6 animate-[dialog-in_180ms_ease-out] sm:rounded-panel ${full ? 'max-sm:min-h-dvh max-sm:rounded-none' : ''} ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
          <Radix.Title className="pe-10 text-xl font-bold">{title}</Radix.Title>{help && <Radix.Description className="mt-1 text-muted">{help}</Radix.Description>}
          {!locked && <Radix.Close aria-label={t('common.close')} className="absolute end-3 top-4 flex size-11 items-center justify-center rounded-control text-muted hover:bg-sunk"><X size={20} aria-hidden /></Radix.Close>}
          <div className="mt-5">{children}</div>
        </Radix.Content></div></Radix.Overlay>
    </Radix.Portal></Radix.Root>
  )
}
/** Shown once after an account is made. It cannot be closed by accident. */
export function CredentialsDialog({ value, onClose }: { value: NewCredentials; onClose(): void }) {
  const { t } = useUi()
  return <Dialog title={t('credentials.title')} help={t('credentials.help')} onClose={onClose} locked>
    <CopyLine label={t('login.business')} value={value.business} /><CopyLine label={t('login.username')} value={value.username} /><CopyLine label={t('credentials.password')} value={value.temporaryPassword} secret />
    <Button kind="primary" className="mt-5 w-full" onClick={onClose}>{t('credentials.done')}</Button></Dialog>
}
