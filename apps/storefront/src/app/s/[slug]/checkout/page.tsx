import { Checkout, Visit } from '../../../../client.tsx'
import { loadShop, slugOf } from '../../../../shop.ts'

export default async function Page({ params }: { params: Promise<{ slug: string }> }) { const s = await loadShop(await slugOf(params)); return <div className="wrap relative py-8"><Visit slug={s.slug} kind="checkout_start" />{s.info.open && !s.isDemo ? <Checkout slug={s.slug} base={s.base} delivers={s.info.delivers} /> : <h1 className="py-16 text-center text-2xl">{s.t('shop.closed')}</h1>}</div> }
