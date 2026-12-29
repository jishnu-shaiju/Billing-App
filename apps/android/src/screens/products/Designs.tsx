import { useState, type FormEvent } from 'react'
import { addVariants, createCategory, getDesign, getSettings, listCategories, listDesigns, sortSizes, type DesignDetail, type DesignVariant } from '@shop/data'
import { can } from '../../can'
import { useLang } from '../../lang'
import { Thumb } from '../../photo'
import { Chips, Group, NumberInput, Problem, qty, rupees, Screen, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'

/*
 * One design in many sizes and colours. Each size and colour is still its own
 * product; these pages show the products of one style code together as a grid
 * and add many of them at once.
 */

const COMMON_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', 'Free']
const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase()
/** The same colours as the stock badge of the product list. */
const stockTone = (v: DesignVariant) => (v.stock <= 0 ? 'bad' : v.stock <= v.lowStock ? 'warn-b' : 'good')

/** The list of designs, shown inside the Products screen. */
export function DesignList({ session, onOpen }: { session: Session; onOpen: (styleCode: string) => void }) {
  const { t } = useLang()
  const [search, setSearch] = useState('')
  const list = useLoad(() => listDesigns(session.shop.ctx, { search, limit: 200 }), [session.shop, search])
  return (
    <>
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or style code')} aria-label={t('Find a design')} autoCapitalize="none" autoCorrect="off" />
      </div>
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((design) => (
          <button key={design.styleCode} type="button" className="row" onClick={() => onOpen(design.styleCode)}>
            <Thumb session={session} ownerId={design.photoProductId} name={design.name} has={design.photoProductId !== null} />
            <span className="grow-text">
              <strong>{design.name}</strong>
              <small>{design.styleCode} · {t('{count} sizes and colours', { count: design.variants })}</small>
            </span>
            <span className="right">{design.priceFrom === design.priceTo ? rupees(design.priceFrom) : `${rupees(design.priceFrom)} – ${rupees(design.priceTo)}`}<small className={`badge ${design.stock <= 0 ? 'bad' : 'good'}`}>{t('Stock {qty}', { qty: qty(design.stock) })}</small></span>
          </button>
        ))}
        {list.value && list.value.length === 0 && <p className="hint center">{search ? t('Nothing found.') : t('No designs yet. A design is one dress that comes in many sizes and colours.')}</p>}
      </div>
    </>
  )
}

/** One design: its sizes across, its colours down, the stock of each. */
export function DesignPage({ session, styleCode, onBack, onOpenProduct, onLabels }: { session: Session; styleCode: string; onBack: () => void; onOpenProduct: (productId: string) => void; onLabels?: (productIds: string[]) => void }) {
  const { t } = useLang()
  const [adding, setAdding] = useState(false)
  const design = useLoad(() => getDesign(session.shop.ctx, styleCode), [session.shop, styleCode, adding])
  const d = design.value
  if (adding && d) return <VariantForm session={session} design={d} onClose={() => setAdding(false)} onSaved={() => setAdding(false)} />
  if (!d) return <Screen title={t('Design')} onBack={onBack}><Problem text={design.error} /><p className="hint">{design.loading ? t('Please wait…') : t('This design has no products any more.')}</p></Screen>
  const at = (size: string, colour: string) => d.list.filter((v) => same(v.size, size) && same(v.colour, colour))

  return (
    <Screen title={d.name} onBack={onBack}>
      <div className="card who">
        <Thumb session={session} ownerId={d.photoProductId} name={d.name} has={d.photoProductId !== null} size={56} />
        <span className="grow-text">
          <strong>{d.name}</strong>
          <small>{d.styleCode} · {d.categoryName} · {t('{count} sizes and colours', { count: d.variants })}</small>
        </span>
        <span className={`badge ${d.stock <= 0 ? 'bad' : 'good'}`}>{t('Stock {qty}', { qty: qty(d.stock) })}</span>
      </div>
      <p className="hint">{t('Tap a number to open that size and colour.')}</p>
      <div className="table-wrap">
        <table className="size-grid">
          <thead>
            <tr><th scope="col">{t('Colour')} \ {t('Size')}</th>{d.sizes.map((size) => <th key={size} scope="col">{size || '·'}</th>)}</tr>
          </thead>
          <tbody>
            {d.colours.map((colour) => (
              <tr key={colour}>
                <th scope="row">{colour || '·'}</th>
                {d.sizes.map((size) => {
                  const here = at(size, colour)
                  return (
                    <td key={size}>
                      {here.length === 0 && <span className="none">—</span>}
                      {here.map((v) => (
                        <button key={v.id} type="button" className={`badge ${v.trackStock ? stockTone(v) : 'info'}${v.active ? '' : ' off'}`} aria-label={`${v.name}: ${v.trackStock ? qty(v.stock) : '✓'}`} onClick={() => onOpenProduct(v.id)}>{v.trackStock ? qty(v.stock) : '✓'}</button>
                      ))}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="acts">
        {can(session.user, 'products') && <button type="button" className="primary" onClick={() => setAdding(true)}>{t('Add sizes and colours')}</button>}
        {onLabels && <button type="button" onClick={() => onLabels(d.list.filter((v) => v.active).map((v) => v.id))}>{t('Print labels for all')}</button>}
      </div>
    </Screen>
  )
}

/** Sizes or colours as chips to switch on and off, with a box to add another. */
function Toggles({ label, offered, chosen, onChange, addLabel, addButton, capitals }: { label: string; offered: string[]; chosen: string[]; onChange: (next: string[]) => void; addLabel: string; addButton: string; capitals?: boolean }) {
  const [typed, setTyped] = useState('')
  const has = (value: string) => chosen.some((c) => same(c, value))
  const all = [...offered, ...chosen.filter((c) => !offered.some((o) => same(o, c)))]
  function add() {
    const value = typed.trim().replace(/\s+/g, ' ')
    if (value && !has(value)) onChange([...chosen, all.find((o) => same(o, value)) ?? value])
    setTyped('')
  }
  return (
    <div className="chip-field" role="group" aria-label={label}>
      <span className="chip-label">{label}</span>
      {all.length > 0 && (
        <div className="chips wrap">
          {all.map((value) => <button key={value} type="button" className={has(value) ? 'on' : ''} aria-pressed={has(value)} onClick={() => onChange(has(value) ? chosen.filter((c) => !same(c, value)) : [...chosen, value])}>{value}</button>)}
        </div>
      )}
      <span className="with-button">
        <input value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} aria-label={addLabel} placeholder={addLabel} autoCapitalize={capitals ? 'characters' : 'words'} autoCorrect="off" />
        <button type="button" onClick={add} aria-label={addButton}>+</button>
      </span>
    </div>
  )
}

interface Form { name: string; styleCode: string; categoryId: string; newCategory: string; sellingPrice: string; mrp: string; purchasePrice: string; gstRate: string; unit: string }

/** Starts a design (no `design`) or adds sizes and colours to one. */
export function VariantForm({ session, design, onClose, onSaved }: { session: Session; design?: DesignDetail; onClose: () => void; onSaved: (styleCode: string) => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [form, setForm] = useState<Form>(() => ({
    name: design?.name ?? '', styleCode: design?.styleCode ?? '', categoryId: design?.categoryId ?? '', newCategory: '',
    sellingPrice: design ? String(design.sellingPrice) : '', mrp: design?.mrp ? String(design.mrp) : '', purchasePrice: design?.purchasePrice ? String(design.purchasePrice) : '',
    gstRate: design ? String(design.gstRate) : '', unit: design?.unit ?? 'Nos',
  }))
  const [sizes, setSizes] = useState<string[]>([])
  const [colours, setColours] = useState<string[]>([])
  const [stock, setStock] = useState<Record<string, string>>({})
  const { busy, error, run } = useAction()
  const loaded = useLoad(async () => {
    const [categories, settings] = await Promise.all([listCategories(shop.ctx), getSettings(shop.ctx)])
    if (!design) setForm((now) => ({ ...now, gstRate: now.gstRate || String(settings.defaultGstRate), categoryId: now.categoryId || (categories[0]?.id ?? '') }))
    return { categories }
  }, [shop])
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((now) => ({ ...now, [key]: value }))

  // A design without sizes (sarees) or without colours still gets one row or one column.
  const columns = sizes.length > 0 ? sortSizes(sizes) : ['']
  const rows = colours.length > 0 ? colours : ['']
  const picked = sizes.length > 0 || colours.length > 0
  const exists = (size: string, colour: string) => (design?.list ?? []).some((v) => same(v.size, size) && same(v.colour, colour))
  const cellKey = (size: string, colour: string) => `${colour.toUpperCase()}|${size.toUpperCase()}`
  const cells = picked ? rows.flatMap((colour) => columns.filter((size) => !exists(size, colour)).map((size) => ({ size, colour, openingStock: toNumber(stock[cellKey(size, colour)] ?? '') }))) : []

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (cells.length === 0) throw new Error(picked ? 'The design already has every one of these sizes and colours.' : 'Choose at least one size or colour.')
      let categoryId = form.categoryId
      if (!design && (categoryId === 'new' || !categoryId)) {
        if (!form.newCategory.trim()) throw new Error('Choose a category.')
        categoryId = await createCategory(shop.ctx, actor, { name: form.newCategory.trim() })
        set('categoryId', categoryId)
      }
      const added = await addVariants(shop.ctx, actor, {
        styleCode: form.styleCode, name: form.name, categoryId, sellingPrice: toNumber(form.sellingPrice), mrp: form.mrp.trim() === '' ? null : toNumber(form.mrp),
        purchasePrice: toNumber(form.purchasePrice), gstRate: Number(form.gstRate || 0), hsn: design?.hsn ?? null, unit: form.unit, lowStock: design?.lowStock ?? 0, cells, newDesign: !design,
      })
      onSaved(added.styleCode)
    })
  }

  return (
    <Screen title={design ? t('Add sizes and colours') : t('New design')} onBack={onClose}>
      <form onSubmit={submit}>
        {design && <p className="hint">{design.name} · {design.styleCode}</p>}
        {!design && (
          <>
            <Group title={t('Name and category')}>
              <label>{t('Name of the design')}<input value={form.name} onChange={(e) => set('name', e.target.value)} required placeholder={t('For example: Anarkali Kurti')} /></label>
              <label>{t('Style code (optional)')}<input value={form.styleCode} onChange={(e) => set('styleCode', e.target.value)} autoCapitalize="characters" autoCorrect="off" placeholder={t('Leave empty: made from the name')} /></label>
              <Chips label={t('Category')} value={form.categoryId || 'new'} onChange={(v) => set('categoryId', v)} options={[...(loaded.value?.categories ?? []).map((c) => ({ value: c.id, label: c.name })), { value: 'new', label: `+ ${t('New category…')}`, tone: 'add' }]} />
              {(form.categoryId === 'new' || !form.categoryId) && <label>{t('Name of the new category')}<input value={form.newCategory} onChange={(e) => set('newCategory', e.target.value)} /></label>}
            </Group>
          </>
        )}
        <Group title={t('Prices and tax')}>
          <div className="pair">
            <NumberInput label={t('Selling price (with GST)')} value={form.sellingPrice} onChange={(v) => set('sellingPrice', v)} />
            <NumberInput label={t('MRP (optional)')} value={form.mrp} onChange={(v) => set('mrp', v)} />
          </div>
          <NumberInput label={t('Purchase price')} value={form.purchasePrice} onChange={(v) => set('purchasePrice', v)} />
          {!design && <Chips label={t('GST %')} value={form.gstRate} onChange={(v) => set('gstRate', v)} options={[...new Set([0, 3, 5, 12, 18, 28, Number(form.gstRate || 0)])].sort((x, y) => x - y).map((rate) => ({ value: String(rate), label: `${rate}%` }))} />}
        </Group>
        <Group title={t('Sizes and colours')}>
          <Toggles label={t('Sizes')} offered={sortSizes([...COMMON_SIZES, ...(design?.sizes ?? []).filter((s) => s && !COMMON_SIZES.some((c) => same(c, s)))])} chosen={sizes} onChange={setSizes} addLabel={t('Another size')} addButton={t('Add the size')} capitals />
          <Toggles label={t('Colours')} offered={(design?.colours ?? []).filter(Boolean)} chosen={colours} onChange={setColours} addLabel={t('Type a colour')} addButton={t('Add the colour')} />
          {picked && (
            <>
              <span className="chip-label">{t('Stock in the shop now')}</span>
              <div className="table-wrap">
                <table className="size-grid">
                  <thead>
                    <tr><th scope="col">{t('Colour')} \ {t('Size')}</th>{columns.map((size) => <th key={size} scope="col">{size || '·'}</th>)}</tr>
                  </thead>
                  <tbody>
                    {rows.map((colour) => (
                      <tr key={colour}>
                        <th scope="row">{colour || '·'}</th>
                        {columns.map((size) => (
                          <td key={size}>
                            {exists(size, colour)
                              ? <span className="none" title={t('Already there')}>✓</span>
                              : <input type="number" inputMode="decimal" min={0} step="any" placeholder="0" aria-label={[colour, size].filter(Boolean).join(' ') || form.name} value={stock[cellKey(size, colour)] ?? ''} onChange={(e) => setStock({ ...stock, [cellKey(size, colour)]: e.target.value })} onFocus={(e) => e.target.select()} />}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="hint">{t('Each box becomes a product with its own code. ✓ is already there. An empty box means no stock yet.')}</p>
            </>
          )}
        </Group>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : cells.length > 0 ? t('Save {count} sizes and colours', { count: cells.length }) : t('Save')}</button>
      </form>
    </Screen>
  )
}
