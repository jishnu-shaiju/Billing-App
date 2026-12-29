import { lazy, Suspense, useRef, useState, type FormEvent } from 'react'
import {
  adjustStock, createCategory, createProduct, deleteProduct, getProduct, getProductByCode, getSettings, listCategories, listProducts, listStockMovements, ownersWithPhoto, updateProduct,
  type Product, type ProductInput,
} from '@shop/data'
import { can } from '../can'
import { useLang } from '../lang'
import { MicButton } from '../mic'
import { PhotoField, Thumb } from '../photo'
import { Chips, Group, NumberInput, Problem, qty, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../ui'
import type { Session } from './Main'
import { DesignList, DesignPage, VariantForm } from './products/Designs'

const Scanner = lazy(() => import('../scan/Scanner').then((m) => ({ default: m.Scanner })))
const PAGE = 50
export const UNITS = ['Nos', 'Pcs', 'Kg', 'g', 'L', 'ml', 'Mtr', 'Pkt', 'Box', 'Set', 'Pair', 'Dozen']

/** Marks "start a new design" in place of a style code. */
const NEW_DESIGN = '\u0000new'

/**
 * The product list: find, add, change, and see or correct the stock. A shop
 * with sizes and colours can also see the list as designs. `onLabels` is what
 * "Print labels for all" on a design calls; without it the button is not shown.
 */
export function Products({ session, onLabels }: { session: Session; onLabels?: (productIds: string[]) => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [lowOnly, setLowOnly] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [open, setOpen] = useState<{ id: string | null; barcode?: string } | null>(null)
  const [scanning, setScanning] = useState(false)
  const [view, setView] = useState<'products' | 'designs'>('products')
  const [design, setDesign] = useState<string | null>(null)
  const mayEdit = can(user, 'products')
  const sized = useLoad(async () => (await getSettings(shop.ctx)).sizeAndColour, [shop]).value ?? false
  const withPhoto = useRef<Set<string>>(new Set())
  const categories = useLoad(() => listCategories(shop.ctx), [shop, open])
  const list = useLoad(async () => {
    const settings = await getSettings(shop.ctx)
    const products = await listProducts(shop.ctx, { search, categoryId: categoryId || undefined, lowOnly, shopLowStock: settings.lowStockDefault, includeInactive: true, limit })
    // Asked once for the whole page, so a row without a picture asks nothing.
    withPhoto.current = await ownersWithPhoto(shop.ctx, 'product', products.map((p) => p.id))
    return products
  }, [shop, search, categoryId, lowOnly, limit, open])

  async function scanned(code: string) {
    setScanning(false)
    const product = await getProductByCode(shop.ctx, code)
    if (product) setOpen({ id: product.id })
    else if (mayEdit) setOpen({ id: null, barcode: code })
    else setSearch(code)
  }

  if (open) return <ProductEdit session={session} id={open.id} barcode={open.barcode} onClose={() => setOpen(null)} />
  if (design === NEW_DESIGN) return <VariantForm session={session} onClose={() => setDesign(null)} onSaved={(styleCode) => setDesign(styleCode)} />
  if (design) return <DesignPage session={session} styleCode={design} onBack={() => setDesign(null)} onOpenProduct={(id) => setOpen({ id })} onLabels={onLabels} />

  const designs = sized && view === 'designs'
  const switcher = sized && (
    <div className="seg" role="group" aria-label={t('Show')}>
      <button type="button" className={designs ? '' : 'on'} aria-pressed={!designs} onClick={() => setView('products')}>{t('Products')}</button>
      <button type="button" className={designs ? 'on' : ''} aria-pressed={designs} onClick={() => setView('designs')}>{t('Designs')}</button>
    </div>
  )
  if (designs) {
    return (
      <Screen title={t('Products')} action={mayEdit ? <button type="button" className="chip" onClick={() => setDesign(NEW_DESIGN)}>{t('New design')}</button> : undefined}>
        {switcher}
        <DesignList session={session} onOpen={setDesign} />
      </Screen>
    )
  }

  return (
    <Screen title={t('Products')} action={mayEdit ? <button type="button" className="chip" onClick={() => setOpen({ id: null })}>{t('Add')}</button> : undefined}>
      {switcher}
      <div className="find">
        <input value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE) }} placeholder={t('Name or code')} aria-label={t('Find a product')} autoCapitalize="none" autoCorrect="off" />
        <MicButton session={session} onHeard={(said) => { setSearch(said); setLimit(PAGE) }} />
        <button type="button" className="primary" onClick={() => setScanning(true)}>{t('Scan')}</button>
      </div>
      <div className="chips pad" role="group" aria-label={t('Category')}>
        <button type="button" className={`warn-chip${lowOnly ? ' on' : ''}`} aria-pressed={lowOnly} onClick={() => { setLowOnly(!lowOnly); setLimit(PAGE) }}>⚠ {t('Low stock')}</button>
        <button type="button" className={categoryId === '' ? 'on' : ''} aria-pressed={categoryId === ''} onClick={() => { setCategoryId(''); setLimit(PAGE) }}>{t('All categories')}</button>
        {(categories.value ?? []).map((c) => <button key={c.id} type="button" className={categoryId === c.id ? 'on' : ''} aria-pressed={categoryId === c.id} onClick={() => { setCategoryId(c.id); setLimit(PAGE) }}>{c.name}</button>)}
      </div>
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((product) => (
          <button key={product.id} type="button" className={`row${product.active ? '' : ' off'}`} onClick={() => setOpen({ id: product.id })}>
            <Thumb session={session} ownerId={product.id} name={product.name} has={withPhoto.current.has(product.id)} />
            <span className="grow-text">
              <strong>{product.name}</strong>
              <small>{[product.size, product.colour, product.categoryName, product.barcode].filter(Boolean).join(' · ')}{product.active ? '' : ` · ${t('not sold')}`}</small>
            </span>
            <span className="right">{rupees(product.sellingPrice)}{product.trackStock && <small className={`badge ${product.stock <= 0 ? 'bad' : product.stock <= product.lowStock ? 'warn-b' : 'good'}`}>{t('Stock {qty}', { qty: qty(product.stock) })}</small>}</span>
          </button>
        ))}
        {list.value && list.value.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
        {list.value && list.value.length >= limit && <button type="button" onClick={() => setLimit(limit + PAGE)}>{t('Show more')}</button>}
      </div>
      {scanning && <Suspense fallback={null}><Scanner hint={t('Hold the barcode inside the box')} onClose={() => setScanning(false)} onRead={(code) => { void scanned(code); return true }} /></Suspense>}
    </Screen>
  )
}

interface Form {
  name: string; nameMl: string; barcode: string; categoryId: string; newCategory: string; sellingPrice: string; mrp: string; purchasePrice: string; gstRate: string; hsn: string; unit: string
  trackStock: boolean; openingStock: string; lowStock: string; styleCode: string; size: string; colour: string; active: boolean
}

const blank = (barcode = ''): Form => ({ name: '', nameMl: '', barcode, categoryId: '', newCategory: '', sellingPrice: '', mrp: '', purchasePrice: '', gstRate: '0', hsn: '', unit: 'Nos', trackStock: true, openingStock: '', lowStock: '', styleCode: '', size: '', colour: '', active: true })

const formOf = (p: Product): Form => ({
  name: p.name, nameMl: p.nameMl ?? '', barcode: p.barcode, categoryId: p.categoryId, newCategory: '', sellingPrice: String(p.sellingPrice), mrp: p.mrp === null ? '' : String(p.mrp), purchasePrice: p.purchasePrice ? String(p.purchasePrice) : '',
  gstRate: String(p.gstRate), hsn: p.hsn ?? '', unit: p.unit, trackStock: p.trackStock, openingStock: '', lowStock: p.lowStock ? String(p.lowStock) : '', styleCode: p.styleCode ?? '', size: p.size ?? '', colour: p.colour ?? '', active: p.active,
})

function ProductEdit({ session, id, barcode, onClose }: { session: Session; id: string | null; barcode?: string; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const mayEdit = can(user, 'products')
  const mayStock = can(user, 'stock')
  const [form, setForm] = useState<Form | null>(id ? null : blank(barcode))
  const [stockSheet, setStockSheet] = useState(false)
  const [scanning, setScanning] = useState(false)
  const { busy, error, run } = useAction()
  const loaded = useLoad(async () => {
    const [product, categories, settings] = await Promise.all([id ? getProduct(shop.ctx, id) : null, listCategories(shop.ctx), getSettings(shop.ctx)])
    if (product) setForm(formOf(product))
    else if (!id) setForm((now) => (now && !now.categoryId && now.gstRate === '0' ? { ...now, gstRate: String(settings.defaultGstRate), categoryId: categories[0]?.id ?? '' } : now))
    return { product, categories, settings, history: id ? await listStockMovements(shop.ctx, id, 15) : [] }
  }, [shop, id, stockSheet])
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((now) => (now ? { ...now, [key]: value } : now))

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!form) return
    void run(async () => {
      let categoryId = form.categoryId
      if (categoryId === 'new' || !categoryId) {
        if (!form.newCategory.trim()) throw new Error('Choose a category.')
        categoryId = await createCategory(shop.ctx, actor, { name: form.newCategory.trim() })
      }
      const input: ProductInput = {
        name: form.name, nameMl: form.nameMl || null, barcode: form.barcode || null, categoryId, sellingPrice: toNumber(form.sellingPrice), mrp: form.mrp.trim() === '' ? null : toNumber(form.mrp),
        purchasePrice: toNumber(form.purchasePrice), gstRate: Number(form.gstRate), hsn: form.hsn || null, unit: form.unit, trackStock: form.trackStock, lowStock: toNumber(form.lowStock),
        styleCode: form.styleCode || null, size: form.size || null, colour: form.colour || null,
      }
      if (id) await updateProduct(shop.ctx, actor, id, { ...input, active: form.active })
      else await createProduct(shop.ctx, actor, { ...input, openingStock: form.trackStock ? toNumber(form.openingStock) : 0 })
      onClose()
    })
  }

  function remove() {
    if (!id || !window.confirm(t('Remove this product from the list? Its past bills stay.'))) return
    void run(async () => {
      await deleteProduct(shop.ctx, actor, id)
      onClose()
    })
  }

  const product = loaded.value?.product ?? null
  const sized = loaded.value?.settings.sizeAndColour ?? false
  if (!form) return <Screen title={t('Product')} onBack={onClose}><Problem text={loaded.error} /><p className="hint">{loaded.loading ? t('Please wait…') : ''}</p></Screen>

  return (
    <Screen title={id ? t('Product') : t('New product')} onBack={onClose}>
      {product && product.trackStock && (
        <div className={`tile stock-tile ${product.stock <= 0 ? 'bad' : product.stock <= product.lowStock ? 'warn-tile' : 'good'}`}>
          <span>{t('In stock')}</span><strong>{qty(product.stock)} {product.unit}</strong>
          {mayStock && <button type="button" onClick={() => setStockSheet(true)}>{t('Correct the stock')}</button>}
        </div>
      )}
      {id && product && <PhotoField session={session} ownerKind="product" ownerId={id} label={t('Photo')} disabled={!mayEdit} />}
      <form onSubmit={submit}>
        <fieldset disabled={!mayEdit}>
          <Group title={t('Name and code')}>
            <label>{t('Name')}<input value={form.name} onChange={(e) => set('name', e.target.value)} required /></label>
            <label>{t('Name in Malayalam (optional)')}<input value={form.nameMl} onChange={(e) => set('nameMl', e.target.value)} lang="ml" /></label>
            <label>{t('Barcode or code')}
              <span className="with-button"><input value={form.barcode} onChange={(e) => set('barcode', e.target.value)} autoCapitalize="none" autoCorrect="off" placeholder={t('Leave empty: the shop gives it a code')} /><button type="button" onClick={() => setScanning(true)}>{t('Scan')}</button></span>
            </label>
          </Group>
          <Group title={t('Category and kind')}>
            <Chips label={t('Category')} value={form.categoryId || 'new'} onChange={(v) => set('categoryId', v)} options={[...(loaded.value?.categories ?? []).map((c) => ({ value: c.id, label: c.name })), { value: 'new', label: `+ ${t('New category…')}`, tone: 'add' }]} />
            {(form.categoryId === 'new' || !form.categoryId) && <label>{t('Name of the new category')}<input value={form.newCategory} onChange={(e) => set('newCategory', e.target.value)} /></label>}
            {sized && (
              <div className="pair">
                <label>{t('Size')}<input value={form.size} onChange={(e) => set('size', e.target.value)} autoCapitalize="characters" /></label>
                <label>{t('Colour')}<input value={form.colour} onChange={(e) => set('colour', e.target.value)} /></label>
              </div>
            )}
            {sized && <label>{t('Style code (the same for every size and colour of one design)')}<input value={form.styleCode} onChange={(e) => set('styleCode', e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>}
          </Group>
          <Group title={t('Prices and tax')}>
            <div className="pair">
              <NumberInput label={t('Selling price (with GST)')} value={form.sellingPrice} onChange={(v) => set('sellingPrice', v)} />
              <NumberInput label={t('MRP (optional)')} value={form.mrp} onChange={(v) => set('mrp', v)} />
            </div>
            <div className="pair">
              <NumberInput label={t('Purchase price')} value={form.purchasePrice} onChange={(v) => set('purchasePrice', v)} />
              <label>{t('HSN code (optional)')}<input value={form.hsn} onChange={(e) => set('hsn', e.target.value)} inputMode="numeric" /></label>
            </div>
            <Chips label={t('GST %')} value={form.gstRate} onChange={(v) => set('gstRate', v)} options={[...new Set([0, 3, 5, 12, 18, 28, Number(form.gstRate)])].sort((x, y) => x - y).map((rate) => ({ value: String(rate), label: `${rate}%` }))} />
            <Chips label={t('Unit')} value={form.unit} onChange={(v) => set('unit', v)} options={[...new Set([...UNITS, form.unit])].map((unit) => ({ value: unit, label: unit }))} />
          </Group>
          <Group title={t('Stock count')}>
            <label className="check"><input type="checkbox" checked={form.trackStock} onChange={(e) => set('trackStock', e.target.checked)} /><span>{t('Count the stock of this product')}</span></label>
            {form.trackStock && (
              <div className="pair">
                {!id && <NumberInput label={t('Stock in the shop now')} value={form.openingStock} onChange={(v) => set('openingStock', v)} placeholder="0" />}
                <NumberInput label={t('Warn when stock is at or below')} value={form.lowStock} onChange={(v) => set('lowStock', v)} placeholder={String(loaded.value?.settings.lowStockDefault ?? 0)} />
              </div>
            )}
            {id && <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} /><span>{t('This product is sold')}</span></label>}
          </Group>
          {!id && <p className="hint">{t('A photo can be added after saving: open the product again.')}</p>}
          <Problem text={error} />
          {mayEdit && <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>}
          {mayEdit && id && user.role !== 'Cashier' && <button type="button" className="danger" disabled={busy} onClick={remove}>{t('Remove this product')}</button>}
        </fieldset>
      </form>
      {id && (loaded.value?.history.length ?? 0) > 0 && (
        <section>
          <h2>{t('Stock history')}</h2>
          <div className="list">
            {loaded.value?.history.map((move) => (
              <div key={move.id} className="row plain"><span><strong>{t(move.kind)}</strong><small>{shortTime(move.at)}{move.reason ? ` · ${move.reason}` : ''}</small></span><span className={move.quantity < 0 ? 'owes' : ''}>{move.quantity > 0 ? '+' : ''}{qty(move.quantity)}</span></div>
            ))}
          </div>
        </section>
      )}
      {stockSheet && product && <StockSheet session={session} product={product} onClose={() => setStockSheet(false)} />}
      {scanning && <Suspense fallback={null}><Scanner hint={t('Hold the barcode inside the box')} onClose={() => setScanning(false)} onRead={(code) => { set('barcode', code); return true }} /></Suspense>}
    </Screen>
  )
}

export const STOCK_REASONS = ['New stock arrived', 'Damaged', 'Lost or stolen', 'Used in the shop', 'Counted again', 'Other']

function StockSheet({ session, product, onClose }: { session: Session; product: Product; onClose: () => void }) {
  const { t } = useLang()
  const [direction, setDirection] = useState<'in' | 'out'>('in')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState(STOCK_REASONS[0])
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const quantity = toNumber(amount)
      if (!(quantity > 0)) throw new Error('Enter how many.')
      await adjustStock(session.shop.ctx, session.actor, product.id, direction === 'in' ? quantity : -quantity, reason, note)
      onClose()
    })
  }

  return (
    <Sheet title={t('Correct the stock')} onClose={onClose}>
      <p>{product.name} · {t('In stock')} {qty(product.stock)} {product.unit}</p>
      <form onSubmit={submit}>
        <div className="choice" role="group">
          <button type="button" className={direction === 'in' ? 'on' : ''} aria-pressed={direction === 'in'} onClick={() => setDirection('in')}>{t('Add stock')}</button>
          <button type="button" className={direction === 'out' ? 'on' : ''} aria-pressed={direction === 'out'} onClick={() => setDirection('out')}>{t('Take stock out')}</button>
        </div>
        <NumberInput label={t('How many ({unit})', { unit: product.unit })} value={amount} onChange={setAmount} autoFocus />
        <Chips label={t('Reason')} value={reason} onChange={setReason} options={STOCK_REASONS.map((r) => ({ value: r, label: t(r) }))} />
        <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{t('Save')}</button>
      </form>
    </Sheet>
  )
}
