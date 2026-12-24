import { securePage } from '@platform/ui/server'
import type { NextRequest } from 'next/server'

export const proxy = (request: NextRequest) => securePage(request)
export const config = { matcher: ['/((?!api/|_next/static|_next/image|icon.svg).*)'] }
