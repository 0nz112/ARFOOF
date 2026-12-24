import { CartView } from '../../../../client.tsx'
import { loadShop, slugOf } from '../../../../shop.ts'

export default async function Page({ params }: { params: Promise<{ slug: string }> }) { const s = await loadShop(await slugOf(params)); return <div className="wrap py-8"><CartView slug={s.slug} base={s.base} open={s.info.open} /></div> }
