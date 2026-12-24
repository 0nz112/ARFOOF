import { translate } from '@platform/localization'
import { Logo } from '@platform/ui'
import { readLocale } from '@platform/ui/server'
import { cookies } from 'next/headers'

export async function Missing() {
  const locale = readLocale((await cookies()).get('locale')?.value)
  return <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-[#101010] px-6 text-center text-white"><Logo className="h-16" /><h1>{translate(locale, 'shop.not_found')}</h1><p className="text-[#c5c5c0]">{translate(locale, 'shop.not_found_help')}</p></main>
}
