import { securePage } from '@platform/ui/server'
import type { NextRequest } from 'next/server'

export const proxy = (request: NextRequest) => securePage(request, true)
export const config = { matcher: ['/((?!api/|_next/static|_next/image|icon|sw.js|manifest.webmanifest).*)'] }
