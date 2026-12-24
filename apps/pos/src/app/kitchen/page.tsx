'use client'
import { TenantGate } from '@platform/ui'
import { Kitchen } from '../../kitchen.tsx'

export default function Page() { return <TenantGate>{(me, signOut) => <Kitchen me={me} signOut={signOut} />}</TenantGate> }
