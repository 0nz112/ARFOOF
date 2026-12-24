'use client'
import { daysLeft, daysText } from '@platform/localization'
import { useUi } from './context.tsx'

/**
 * What is left of a subscription, as blocks: one block is one day, thirty at most.
 * A full wall means a month or more; it comes down block by block, turning orange in the last week.
 */
export function DayWall({ endsAt, large = false }: { endsAt: string; large?: boolean }) {
  const { locale } = useUi()
  const days = daysLeft(endsAt), left = Math.min(days, 30), colour = days <= 7 ? 'bg-brand' : 'bg-unit'
  const row = (from: number) => <div className={`flex ${large ? 'gap-[3px]' : 'gap-[2px]'}`}>{Array.from({ length: 15 }, (_, i) => <span key={i} className={`${large ? 'h-3 flex-1' : 'h-[6px] w-[9px]'} rounded-[1px] ${from + i < left ? colour : 'bg-line'}`} style={large && from + i < left ? { animation: `brick-in 220ms ${(from + i) * 14}ms ease-out backwards` } : undefined} />)}</div>
  return (
    <div className={large ? 'w-full' : 'inline-block'}>
      <div className={large ? 'text-2xl font-bold' : 'text-[0.9rem]'}>{daysText(days, locale)}</div>
      <div aria-hidden className={large ? 'mt-3 space-y-[3px]' : 'mt-1 space-y-[2px]'}><div className={large ? 'me-[3%]' : ''}>{row(15)}</div><div className={large ? 'ms-[3%]' : 'ms-[5px]'}>{row(0)}</div></div>
    </div>
  )
}

/** The Sanad wordmark, redrawn from the supplied artwork. `currentColor` colours the letters; the square stays orange. */
export function Logo({ className = '', title = 'سند' }: { className?: string; title?: string }) {
  return (
    <svg role="img" aria-label={title} viewBox="45.700 36.200 311.900 126" className={className}>
      <path fill="currentColor" d="M52.4 74.4H117C133.500 74.4 144.5 86 144.5 103V130H152C160.500 130 164.400 126 164.4 118V77.600H201.700V130H225.500V74H258.900V130H274.700V74H308V130H323.700V74H357.600V145C357.600 156 351 162.200 340 162.200H185.600V153C181.500 158 176 162.200 167 162.200H45.700V130H97C104.500 130 107.800 126.500 107.800 119V109.500H115.300L100.500 94.400L84 109.500H90.300C90.300 115.500 87.500 118.700 81 118.700H52.400Z" />
      <path fill="#ff4800" d="M164.400 36.200H201.700V72.900H164.400Z" />
    </svg>
  )
}
