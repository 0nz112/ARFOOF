'use client'
import { TenantGate } from '@platform/ui'
import { useEffect } from 'react'
import { person } from '../offline.ts'
import { Till } from '../till.tsx'

export default function Page() {
  useEffect(() => { if (process.env.NODE_ENV === 'production') void navigator.serviceWorker?.register('/sw.js') }, [])
  return <TenantGate offline={person}>{(me, signOut) => <Till me={me} signOut={signOut} />}</TenantGate>
}
