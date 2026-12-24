import type { ReactNode } from 'react'
import { SignedIn } from '../../me.tsx'

export default function Layout({ children }: { children: ReactNode }) { return <SignedIn>{children}</SignedIn> }
