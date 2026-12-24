'use client'
import { api, Button, Dialog, download, Empty, Labels, Loaded, PageHead, Tag, useUi } from '@platform/ui'
import { PRODUCT_FILTERS, type Category, type Page as Paged, type Product } from '@platform/validation'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { ImageOff } from 'lucide-react'
import { useState } from 'react'
import { Pages, useLater, variantName } from '../../../common.tsx'
import { useCan, useMayChange, useMe } from '../../../me.tsx'
import { ProductEditor } from './editor.tsx'
import { ImportDialog } from './import.tsx'

const LABEL = { all: 'common.all', active: 'product.active', draft: 'product.drafts', low: 'product.low', out: 'product.out', archived: 'product.archived' } as const
export default function Page() {
  const { t, money, number, name, toast, fail } = useUi(), client = useQueryClient(), canAdd = useMayChange('products.create'), canEdit = useMayChange('products.edit'), canDelete = useMayChange('products.delete'), seesCost = useCan('products.view_cost')
  const [filter, setFilter] = useState<(typeof PRODUCT_FILTERS)[number]>('all'), [category, setCategory] = useState(''), [text, setText] = useState(''), [page, setPage] = useState(1), [open, setOpen] = useState<string | null>(null), [importing, setImporting] = useState(false), [labels, setLabels] = useState<Product[] | null>(null), [picked, setPicked] = useState<string[]>([]), search = useLater(text)
  const menu = useMe().business.tools.includes('kitchen'), categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('GET', '/categories') })
  const query = useQuery({ queryKey: ['products', filter, category, search, page], placeholderData: keepPreviousData, queryFn: () => api<Paged<Product>>('GET', `/products?${new URLSearchParams({ filter, search, page: String(page), ...(category && { categoryId: category }) })}`) })
  const refresh = () => { setPicked([]); void client.invalidateQueries({ queryKey: ['products'] }); void client.invalidateQueries({ queryKey: ['categories'] }) }
  const bulk = async (action: string) => { try { await api('POST', '/products/bulk', { ids: picked, action }); toast(t('common.saved')); refresh() } catch (e) { fail(e) } }
  const exportAll = async () => {
    const rows = [['name', 'category', 'option', 'sku', 'barcode', 'price', 'offer', 'stock', ...(seesCost ? ['cost'] : [])]]
    try { for (let p = 1; ; p++) { const d = await api<Paged<Product>>('GET', `/products?pageSize=200&page=${p}`); for (const x of d.items) for (const v of x.variants) rows.push([x.nameAr, categories.data?.find((c) => c.id === x.categoryId)?.nameAr ?? '', v.title, v.sku, v.barcode ?? '', String(v.sellingPrice), String(v.discountPrice ?? ''), String(v.onHand), ...(seesCost ? [String(v.averageCost ?? '')] : [])]); if (p * 200 >= d.total) break } } catch (e) { fail(e); return }
    // A leading = + - or @ would run as a formula in Excel. The mark at the front makes Excel read Arabic correctly.
    download('products.csv', `\uFEFF${rows.map((r) => r.map((c) => `"${(/^[=+\-@\t]/.test(c) ? `'${c}` : c).replace(/"/g, '""')}"`).join(',')).join('\r\n')}`, 'text/csv')
  }
  const add = canAdd && <Button kind="primary" onClick={() => setOpen('new')}>{t('product.add')}</Button>
  return <><PageHead title={t(menu ? 'nav.menu' : 'nav.products')}><Button onClick={() => void exportAll()}>{t('product.export')}</Button>{canAdd && <Button onClick={() => setImporting(true)}>{t('product.import')}</Button>}{add}</PageHead>
    <div className="mb-4 flex flex-wrap gap-2"><input type="search" value={text} onChange={(e) => { setText(e.target.value); setPage(1) }} aria-label={t('common.search')} placeholder={t('common.search')} className="control sm:max-w-xs" />
      <select value={filter} onChange={(e) => { setFilter(e.target.value as typeof filter); setPage(1) }} aria-label={t('merchants.state')} className="control sm:max-w-44">{PRODUCT_FILTERS.map((f) => <option key={f} value={f}>{t(LABEL[f])}</option>)}</select>
      <select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1) }} aria-label={t('product.category')} className="control sm:max-w-44"><option value="">{t('shop.categories')}: {t('common.all')}</option>{categories.data?.map((c) => <option key={c.id} value={c.id}>{name(c)}</option>)}</select></div>
    {picked.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2 rounded-control border border-line bg-sunk px-4 py-2"><b className="me-2 tabular-nums">{number(picked.length)}</b><Button kind="secondary" onClick={() => setLabels(query.data!.items.filter((p) => picked.includes(p.id)))}>{t('product.labels')}</Button>{canEdit && filter !== 'archived' && <><Button kind="secondary" onClick={() => void bulk('activate')}>{t('product.active')}</Button><Button kind="secondary" onClick={() => void bulk('draft')}>{t('product.drafts')}</Button></>}{canDelete && <Button kind="secondary" onClick={() => void bulk(filter === 'archived' ? 'restore' : 'archive')}>{t(filter === 'archived' ? 'product.restore' : 'product.archive')}</Button>}</div>}
    <div className="panel"><Loaded query={query}>{(d) => d.items.length === 0 ? (text || filter !== 'all' || category ? <Empty title={t('common.none_found')} /> : <Empty title={t('product.empty')} help={t('product.empty_help')}>{add}</Empty>) : <><div className="relative overflow-x-auto"><table className="data"><thead><tr><th><span className="sr-only">{t('shop.choose')}</span></th><th>{t('product.name')}</th><th>{t('common.price')}</th><th>{t('product.stock')}</th>{seesCost && <th className="max-sm:hidden">{t('product.cost')}</th>}<th className="max-md:hidden">{t('product.barcode')}</th></tr></thead>
      <tbody>{d.items.map((p) => { const v = p.variants[0], stock = p.variants.reduce((s, x) => s + x.onHand, 0), low = p.tracksStock && p.variants.some((x) => x.onHand <= x.reorderLevel); return <tr key={p.id}><td className="w-10 pe-0!"><input type="checkbox" aria-label={p.nameAr} checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} className="size-5 accent-[var(--ink)]" /></td>
        <td className="min-w-52"><button type="button" onClick={() => setOpen(p.id)} className="flex items-center gap-3 text-start"><span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-control bg-sunk text-muted">{p.images[0] ? <img src={p.images[0].thumb} alt="" className="size-full object-cover" /> : <ImageOff size={18} aria-hidden />}</span><span><span className="font-semibold hover:underline">{p.nameAr}</span>{p.status === 'draft' && <> <Tag tone="bg-sunk text-muted">{t('product.drafts')}</Tag></>}{p.variants.length > 1 && <span className="block text-[0.87rem] text-muted">{p.variants.map((x) => x.title).filter(Boolean).join('، ')}</span>}</span></button></td>
        <td className="whitespace-nowrap">{v && money(v.discountPrice ?? v.sellingPrice)}</td><td className="whitespace-nowrap">{p.tracksStock ? <span className={stock <= 0 ? 'font-semibold text-bad' : low ? 'font-semibold text-warn' : ''}>{number(stock)}</span> : ''}</td>{seesCost && <td className="whitespace-nowrap max-sm:hidden">{v?.averageCost != null && money(v.averageCost)}</td>}<td className="max-md:hidden"><bdi dir="ltr">{v?.barcode}</bdi></td></tr> })}</tbody></table></div><Pages page={page} total={d.total} size={d.pageSize} go={setPage} /></>}</Loaded></div>
    {open && <Loadable id={open} categories={categories.data ?? []} onClose={() => { setOpen(null); refresh() }} />}
    {importing && <ImportDialog onClose={() => { setImporting(false); refresh() }} />}
    {labels && <Labels items={labels.flatMap((p) => p.variants.filter((v) => v.barcode).map((v) => ({ id: v.id, name: variantName(p, v), price: v.discountPrice ?? v.sellingPrice, code: v.barcode!, count: Math.max(1, Math.floor(v.onHand)) })))} onClose={() => setLabels(null)} />}</>
}
function Loadable({ id, categories, onClose }: { id: string; categories: Category[]; onClose(): void }) {
  const { t } = useUi(), [current, setCurrent] = useState(id), query = useQuery({ queryKey: ['products', 'one', current], enabled: current !== 'new', queryFn: () => api<Product>('GET', `/products/${current}`), staleTime: 0, gcTime: 0 })
  if (current === 'new') return <Dialog title={t('product.add')} onClose={onClose} wide><ProductEditor product={null} categories={categories} onSaved={setCurrent} onClose={onClose} /></Dialog>
  return <Dialog title={t('product.edit')} onClose={onClose} wide><Loaded query={query}>{(p) => <ProductEditor key={p.id} product={p} categories={categories} onSaved={onClose} onClose={onClose} />}</Loaded></Dialog>
}
