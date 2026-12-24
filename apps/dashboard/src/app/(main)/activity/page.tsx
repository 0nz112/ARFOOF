'use client'
import { api, Button, Loaded, Notice, PageHead, useUi } from '@platform/ui'
import type { AuditPage } from '@platform/validation'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Activity } from '../../../activity.tsx'

export default function Page() {
  const { t } = useUi()
  const query = useInfiniteQuery({ queryKey: ['audit'], initialPageParam: 0, queryFn: ({ pageParam }) => api<AuditPage>('GET', `/audit${pageParam ? `?before=${pageParam}` : ''}`), getNextPageParam: (p) => p.nextBefore })
  return <><PageHead title={t('nav.activity')} /><Loaded query={query} rows={8}>{(d) => { const broken = d.pages[0]!.brokenAt; return <>
    <div className="mb-4">{broken === null ? <Notice tone="good">{t('activity.intact')}</Notice> : <Notice tone="bad">{t('activity.broken', { n: broken })}</Notice>}</div>
    <div className="panel"><Activity items={d.pages.flatMap((p) => p.items)} /></div>{query.hasNextPage && <Button className="mt-4" busy={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{t('activity.older')}</Button>}</> }}</Loaded></>
}
