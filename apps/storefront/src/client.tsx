'use client'
import { chooseAddons, lineKey } from '@platform/commerce'
import { formatMoney, GOVERNORATES, type Governorate } from '@platform/localization'
import { api, Button, Failure, Input, Select, TextArea, useSchemaForm, useUi } from '@platform/ui'
import { checkout, type Placed, type Quote, type StoreProduct } from '@platform/validation'
import { useQuery } from '@tanstack/react-query'
import { Plus, ShoppingBag } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

interface CartLine { variantId: string; quantity: number; addons: string[] }
/** Each shop has its own cart in this browser, under its own name. It never reaches the server until it is priced. */
const EMPTY = '[]', heard = new Set<() => void>(), memory = new Map<string, string>(), name = (slug: string) => `cart:${slug}`
const read = (slug: string) => { try { return localStorage.getItem(name(slug)) ?? EMPTY } catch { return memory.get(slug) ?? EMPTY } }
const write = (slug: string, lines: CartLine[]) => { const v = JSON.stringify(lines); try { localStorage.setItem(name(slug), v) } catch { memory.set(slug, v) } heard.forEach((f) => f()) }
const parse = (v: string): CartLine[] => { try { const x: unknown = JSON.parse(v); return Array.isArray(x) ? x.filter((l): l is CartLine => typeof (l as CartLine)?.variantId === 'string' && Number.isInteger((l as CartLine)?.quantity)).map((l) => ({ ...l, addons: Array.isArray(l.addons) ? l.addons : [] })) : [] } catch { return [] } }
function useCart(slug: string) {
  const raw = useSyncExternalStore(useCallback((f) => { heard.add(f); window.addEventListener('storage', f); return () => { heard.delete(f); window.removeEventListener('storage', f) } }, []), () => read(slug), () => EMPTY), lines = parse(raw)
  // Read again at the moment of the change, so two quick taps both count.
  const now = () => parse(read(slug)), keyOf = (l: CartLine) => lineKey(l.variantId, l.addons)
  return { lines, add: (variantId: string, addons: string[] = []) => { const all = now(), key = lineKey(variantId, addons); write(slug, all.some((l) => keyOf(l) === key) ? all.map((l) => (keyOf(l) === key ? { ...l, quantity: l.quantity + 1 } : l)) : [...all, { variantId, quantity: 1, addons }]) },
    set: (key: string, quantity: number) => write(slug, now().flatMap((l) => (keyOf(l) !== key ? [l] : quantity > 0 ? [{ ...l, quantity }] : []))), clear: () => write(slug, []) }
}
export function CartLink({ slug, href, label, shown = false }: { slug: string; href: string; label: string; shown?: boolean }) {
  const { lines } = useCart(slug), n = lines.reduce((s, l) => s + l.quantity, 0)
  return <Link href={href}><ShoppingBag size={22} aria-hidden /><span className={shown ? '' : 'sr-only'}>{label}</span>{n > 0 && <span key={n} className="badge added">{n}</span>}</Link>
}
export function Language() { const { t, locale, setLocale } = useUi(), router = useRouter(), other = locale === 'ar' ? 'en' : 'ar'; return <button type="button" lang={other} onClick={() => { setLocale(other); router.refresh() }}>{t('common.language')}</button> }

/** Counts a visit with a random number kept only for this browser session. Sample shops are not counted. */
export function Visit({ slug, kind, subjectId }: { slug: string; kind: 'page_view' | 'product_view' | 'checkout_start'; subjectId?: string }) {
  useEffect(() => {
    if (slug.startsWith('~')) return
    let session: string; try { session = sessionStorage.getItem('visit') ?? crypto.randomUUID(); sessionStorage.setItem('visit', session) } catch { return }
    void api('POST', `/store/${slug}/events`, { kind, session, subjectId, source: document.referrer ? new URL(document.referrer).hostname.slice(0, 60) : '' }).catch(() => undefined)
  }, [slug, kind, subjectId])
  return null
}
/** One tap adds a product that has nothing to choose. */
export function QuickAdd({ slug, variantId, label }: { slug: string; variantId: string; label: string }) {
  const cart = useCart(slug), n = cart.lines.find((l) => l.variantId === variantId)?.quantity ?? 0
  return <button type="button" aria-label={label} onClick={() => cart.add(variantId)} className="quick">{n > 0 ? <b key={n} className="added">{n}</b> : <Plus size={18} aria-hidden />}</button>
}
export function Buy({ slug, product, base, open }: { slug: string; product: StoreProduct; base: string; open: boolean }) {
  const { t, locale, name } = useUi(), cart = useCart(slug), all = product.variants, [picked, setPicked] = useState(all.find((v) => v.available)?.id ?? all[0]?.id), [addons, setAddons] = useState<string[]>([]), [added, setAdded] = useState(false), v = all.find((x) => x.id === picked), money = (n: number) => formatMoney(n, 'IQD', locale)
  if (!v) return null
  // Colour and size are asked separately; anything else is a plain list of options.
  const axes = Object.keys(v.options), split = all.length > 1 && axes.length > 0 && all.every((x) => axes.every((a) => x.options[a])), extras = chooseAddons(product.addonGroups, addons), extra = extras?.extra ?? 0, change = () => setAdded(false)
  const turn = (axis: string, value: string) => { const fits = all.filter((x) => x.options[axis] === value), next = fits.find((x) => axes.every((a) => a === axis || x.options[a] === v.options[a])) ?? fits.find((x) => x.available) ?? fits[0]; if (next) { setPicked(next.id); change() } }
  const free = (axis: string, value: string) => all.some((x) => x.available && x.options[axis] === value && axes.slice(0, axes.indexOf(axis)).every((a) => x.options[a] === v.options[a]))
  const toggle = (g: StoreProduct['addonGroups'][number], id: string) => { change(); setAddons((now) => (now.includes(id) ? now.filter((x) => x !== id) : g.max === 1 ? [...now.filter((x) => !g.choices.some((c) => c.id === x)), id] : now.filter((x) => g.choices.some((c) => c.id === x)).length < g.max ? [...now, id] : now)) }
  return <><p className="price">{money(v.price + extra)} {v.fullPrice > v.price && <s className="was">{money(v.fullPrice + extra)}</s>}</p>
    {split ? axes.map((a) => <fieldset key={a}><legend>{a}</legend><div className="opts">{[...new Set(all.map((x) => x.options[a]!))].map((value) => <button key={value} type="button" disabled={!free(a, value)} aria-pressed={v.options[a] === value} onClick={() => turn(a, value)}>{value}</button>)}</div></fieldset>) : all.length > 1 && <fieldset><legend>{t('shop.choose')}</legend><div className="opts">{all.map((x) => <button key={x.id} type="button" disabled={!x.available} aria-pressed={x.id === picked} onClick={() => { setPicked(x.id); change() }}>{x.title}</button>)}</div></fieldset>}
    {product.addonGroups.map((g) => <fieldset key={g.id}><legend>{name(g)} <span className="text-muted">{g.min > 0 ? t('addon.pick_min', { n: g.min }) : t('addon.pick_max', { n: g.max })}</span></legend><div className="opts">{g.choices.map((c) => <button key={c.id} type="button" aria-pressed={addons.includes(c.id)} onClick={() => toggle(g, c.id)}>{name(c)}{c.price > 0 && ` +${money(c.price)}`}</button>)}</div></fieldset>)}
    <div className="buybar flex flex-wrap gap-3" aria-live="polite"><button type="button" className="btn" disabled={!v.available || !open || !extras} onClick={() => { cart.add(v.id, addons); setAdded(true) }}>{!v.available ? t('shop.sold_out') : added ? t('shop.added') : t('shop.add')}</button>{added && <Link href={`${base}/cart`} className="btn line">{t('shop.cart')}</Link>}</div>{!open && <p className="mt-3 text-bad">{t('shop.closed')}</p>}</>
}
export function CartView({ slug, base, open }: { slug: string; base: string; open: boolean }) {
  const { t, locale } = useUi(), cart = useCart(slug), demo = slug.startsWith('~'), money = (n: number) => formatMoney(n, 'IQD', locale), key = JSON.stringify(cart.lines)
  const query = useQuery({ queryKey: ['quote', slug, key], enabled: cart.lines.length > 0 && !demo, placeholderData: (d) => d, queryFn: () => api<Quote>('POST', `/store/${slug}/quote`, { lines: cart.lines }) }), q = query.data
  if (!cart.lines.length) return <div className="py-16 text-center"><h1 className="text-3xl">{t('shop.cart_empty')}</h1><Link href={`${base}/products`} className="btn mt-6">{t('shop.browse')}</Link></div>
  if (demo) return <div className="py-16 text-center"><h1 className="text-3xl">{t('shop.cart')} ({cart.lines.length})</h1><button type="button" className="btn line mt-6" onClick={cart.clear}>{t('pos.clear')}</button></div>
  if (!q) return <p className="py-16 text-center">{query.error ? t(query.error instanceof Failure ? `error.${query.error.code}` : 'error.INTERNAL') : t('common.loading')}</p>
  const gone = cart.lines.some((l) => !q.lines.some((x) => x.key === lineKey(l.variantId, l.addons))), short = q.lines.some((l) => l.available !== null && l.quantity > l.available)
  return <><h1 className="mb-6 text-3xl">{t('shop.cart')}</h1>{gone && <p role="status" className="mb-4 font-medium text-bad">{t('shop.gone')}</p>}<div className="grid items-start gap-8 lg:grid-cols-[1fr_360px]"><ul className="divide-y divide-line">{q.lines.map((l) => <li key={l.key} className="grid grid-cols-[84px_1fr] gap-4 py-4"><span className="photo">{l.image ? <img src={l.image} alt="" /> : <span aria-hidden className="letter text-3xl!">{l.nameAr.charAt(0)}</span>}</span><div><div className="flex justify-between gap-3"><Link href={`${base}/p/${l.productId}`} className="font-semibold">{locale === 'ar' ? l.nameAr : l.nameEn || l.nameAr}{l.title && `، ${l.title}`}</Link><b className="whitespace-nowrap">{money(l.total)}</b></div><div className="mt-2 flex items-center gap-2"><button type="button" aria-label="-" onClick={() => cart.set(l.key, l.quantity - 1)} className="size-11 border border-line-strong bg-surface text-xl">−</button><span className="min-w-8 text-center font-semibold">{l.quantity}</span><button type="button" aria-label="+" disabled={l.available !== null && l.quantity >= l.available} onClick={() => cart.set(l.key, l.quantity + 1)} className="size-11 border border-line-strong bg-surface text-xl disabled:opacity-40">+</button><button type="button" onClick={() => cart.set(l.key, 0)} className="ms-auto min-h-11 underline underline-offset-4">{t('shop.remove')}</button></div>{l.available !== null && l.quantity > l.available && <p className="mt-1 font-medium text-bad">{t('shop.only_left', { n: l.available })}</p>}</div></li>)}</ul>
    <aside className="panel-s"><p className="flex justify-between text-lg font-bold"><span>{t('sale.subtotal')}</span><span>{money(q.subtotal)}</span></p><p className="mt-2 text-muted">{t('shop.cod')}</p>{open ? <Link href={`${base}/checkout`} aria-disabled={short || !q.lines.length} onClick={(e) => { if (short || !q.lines.length) e.preventDefault() }} className={`btn mt-5 w-full ${short || !q.lines.length ? 'opacity-45' : ''}`}>{t('shop.checkout')}</Link> : <p className="mt-4 font-medium text-bad">{t('shop.closed')}</p>}</aside></div></>
}
export function Checkout({ slug, base, delivers }: { slug: string; base: string; delivers: string[] }) {
  const { t, locale } = useUi(), router = useRouter(), cart = useCart(slug), money = (n: number) => formatMoney(n, 'IQD', locale), [key] = useState(() => crypto.randomUUID()), [placing, setPlacing] = useState(false)
  const { form, submit, busy } = useSchemaForm(checkout, { lines: [{ variantId: key, quantity: 1, addons: [] }], idempotencyKey: key, expectedTotal: 0, fullName: '', phone: '', phoneAlt: '', governorate: (delivers.includes('baghdad') ? 'baghdad' : delivers[0]) as Governorate, city: '', district: '', street: '', landmark: '', notes: '', website: '' }, async (v) => {
    try { const placed = await api<Placed>('POST', `/store/${slug}/orders`, { ...v, lines: cart.lines, expectedTotal: quote.data!.total }); setPlacing(true); cart.clear(); router.replace(`${base}/track/${placed.token}?new=1`) } catch (e) { void quote.refetch(); throw e }
  })
  const [governorate, city, district] = form.watch(['governorate', 'city', 'district']) as string[], where = { governorate, city: city?.trim(), district: district?.trim() }
  const quote = useQuery({ queryKey: ['quote', slug, JSON.stringify(cart.lines), JSON.stringify(where)], enabled: cart.lines.length > 0, placeholderData: (d) => d, queryFn: () => api<Quote>('POST', `/store/${slug}/quote`, { lines: cart.lines, ...where }) }), q = quote.data
  if (placing) return <p className="py-16 text-center">{t('common.loading')}</p>
  if (!cart.lines.length) return <div className="py-16 text-center"><h1 className="text-3xl">{t('shop.cart_empty')}</h1><Link href={`${base}/products`} className="btn mt-6">{t('shop.browse')}</Link></div>
  const under = q && q.subtotal < q.minOrder
  return <form onSubmit={(e) => void submit(e)} noValidate className="grid items-start gap-8 lg:grid-cols-[1fr_360px]"><div><h1 className="mb-6 text-3xl">{t('shop.your_details')}</h1><div className="grid gap-4 sm:grid-cols-2"><Input form={form} name="fullName" label={t('shop.name')} autoComplete="name" /><Input form={form} name="phone" label={t('shop.phone')} type="tel" autoComplete="tel" hint={t('create.phone_hint')} code />
    <Select form={form} name="governorate" label={t('settings.governorate')}>{delivers.map((g) => <option key={g} value={g}>{GOVERNORATES[g as Governorate][locale === 'ar' ? 0 : 1]}</option>)}</Select><Input form={form} name="city" label={t('shop.city')} autoComplete="address-level2" /><Input form={form} name="district" label={t('shop.district')} optional /><Input form={form} name="street" label={t('shop.street')} optional autoComplete="street-address" /><Input form={form} name="landmark" label={t('shop.landmark')} optional /><Input form={form} name="phoneAlt" label={t('shop.phone_alt')} type="tel" optional code /></div><div className="mt-4"><TextArea form={form} name="notes" label={t('shop.notes')} optional rows={2} /></div>
    <div aria-hidden className="absolute -start-[9999px] size-0 overflow-hidden"><input tabIndex={-1} autoComplete="off" {...form.register('website')} /></div></div>
    <aside className="panel-s lg:sticky lg:top-6">{q && <><ul className="space-y-2">{q.lines.map((l) => <li key={l.key} className="flex justify-between gap-3"><span>{locale === 'ar' ? l.nameAr : l.nameEn || l.nameAr}{l.title && `، ${l.title}`} × {l.quantity}</span><span className="whitespace-nowrap">{money(l.total)}</span></li>)}</ul><dl className="mt-4 space-y-1 border-t border-line pt-4"><div className="flex justify-between"><dt>{t('sale.subtotal')}</dt><dd>{money(q.subtotal)}</dd></div><div className="flex justify-between"><dt>{t('sale.delivery')}{q.estimatedDays && ` (${q.estimatedDays})`}</dt><dd>{q.deliveryFee === null ? '' : money(q.deliveryFee)}</dd></div><div className="flex justify-between pt-2 text-xl font-bold"><dt>{t('sale.total')}</dt><dd>{money(q.total)}</dd></div></dl>{q.deliveryFee === null && <p className="mt-3 font-medium text-bad">{t('shop.no_delivery')}</p>}{under && <p className="mt-3 font-medium text-bad">{t('shop.minimum', { amount: money(q.minOrder) })}</p>}</>}
      <Button type="submit" kind="primary" busy={busy} disabled={!q || q.deliveryFee === null || under || quote.isPlaceholderData} className="mt-5 min-h-13! w-full">{t('shop.place')}</Button><p className="mt-3 text-center text-muted">{t('shop.cod')}</p></aside></form>
}
