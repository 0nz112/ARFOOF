'use client'
import type { MessageKey } from '@platform/localization'
import { useUi } from '@platform/ui'
import type { AuditEntry } from '@platform/validation'

const subject = (e: AuditEntry): string => {
  const v = (e.after ?? e.before) as { fullName?: string; nameAr?: string } | null
  return e.entity === 'settings' ? '' : (v?.fullName ?? v?.nameAr ?? '')
}
export function Activity({ items }: { items: AuditEntry[] }) {
  const { t, dateTime } = useUi()
  return <ul className="divide-y divide-line">{items.map((e) => <li key={e.seq} className="flex flex-wrap items-baseline justify-between gap-x-6 px-5 py-3">
    <span><span className="font-semibold">{e.actorName ?? t(e.actorType === 'platform_admin' ? 'activity.platform' : 'activity.system')}</span> <span>{t(`action.${e.action}` as MessageKey)}</span> <bdi className="text-muted">{subject(e)}</bdi>{e.reason && <span className="block text-muted">{e.reason}</span>}</span>
    <time dateTime={e.at} className="text-[0.87rem] text-muted">{dateTime(e.at)}</time></li>)}</ul>
}
