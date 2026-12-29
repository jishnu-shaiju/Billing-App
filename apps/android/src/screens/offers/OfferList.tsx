import { useState, type FormEvent } from 'react'
import { suggestOfferName } from '@shop/core/offerView'
import {
  createOffer, deleteOffer, getSettings, listCategories, listOffers, listProducts, localDay, offersMessage, offerTagsOf, setOfferActive, updateOffer,
  type OfferInput, type OfferKind, type Product, type ShopOffer,
} from '@shop/data'
import { useLang } from '../../lang'
import { Group, NumberInput, Problem, qty, rupees, Screen, Sheet, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { postersHtml, shelfTagsHtml } from './pages'
import { DAY_NAMES, dealText, KINDS, statusOf, targetText, whenText } from './words'

/** Every offer, with how it is doing. Add, change, switch off, tell customers, print tags. */
export function OfferList({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [open, setOpen] = useState<ShopOffer | 'new' | null>(null)
  const [note, setNote] = useState('')
  const list = useLoad(() => listOffers(shop.ctx), [shop, open])
  const { busy, error, run } = useAction()
  const today = localDay(shop.ctx.now())

  /** The offers as a message, handed to the share sheet (WhatsApp, or copy). Nothing is sent by the app itself. */
  const share = () => run(async () => {
    const message = await offersMessage(shop.ctx)
    if (!message) return setNote(t('There is no offer to tell customers about now.'))
    await shop.platform.files.shareText(t('Offers'), message)
  })

  if (open) return <OfferEdit session={session} offer={open === 'new' ? null : open} onClose={() => setOpen(null)} />

  return (
    <Screen title={t('Offers')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setOpen('new')}>{t('Add')}</button>}>
      <Problem text={list.error || error} />
      {note && <p className="hint" role="status">{note}</p>}
      <button type="button" disabled={busy} onClick={() => void share()}>{t('Send the offers as a message')}</button>
      <div className="list">
        {(list.value ?? []).map((offer) => {
          const status = statusOf(t, offer, today)
          return (
            <button key={offer.id} type="button" className={`row${status.key === 'running' ? '' : ' off'}`} onClick={() => setOpen(offer)}>
              <span>
                <strong>{offer.name}</strong>
                <small>{dealText(t, offer)} · {targetText(t, offer)}</small>
                {whenText(t, offer) && <small>{whenText(t, offer)}</small>}
                {offer.bills > 0 && <small>{t('{bills} bills, {amount} given', { bills: offer.bills, amount: rupees(offer.usedDiscount) })}</small>}
              </span>
              <span className={status.endsSoon ? 'owes' : status.key === 'running' ? 'paid' : 'hint'}>{status.text}</span>
            </button>
          )
        })}
        {list.value && list.value.length === 0 && <p className="hint center">{t('No offers yet. Add one: it is taken off the bill by itself.')}</p>}
      </div>
    </Screen>
  )
}

interface Picked { id: string; name: string }

/** Finds one product by name or code. */
function ProductPick({ session, label, value, onChange }: { session: Session; label: string; value: Picked | null; onChange: (product: Picked | null) => void }) {
  const { t } = useLang()
  const [search, setSearch] = useState('')
  const found = useLoad<Product[]>(() => (search.trim().length >= 2 ? listProducts(session.shop.ctx, { search: search.trim(), limit: 8 }) : Promise.resolve([])), [session.shop, search])
  if (value) {
    return (
      <div className="row plain">
        <span><small>{label}</small><strong>{value.name}</strong></span>
        <button type="button" className="quiet" onClick={() => onChange(null)} aria-label={t('Change {what}', { what: label })}>{t('Change')}</button>
      </div>
    )
  }
  return (
    <>
      <label>{label}<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or code')} autoCapitalize="none" autoCorrect="off" /></label>
      {(found.value ?? []).length > 0 && (
        <div className="list">
          {(found.value ?? []).map((product) => (
            <button key={product.id} type="button" className="row" onClick={() => { onChange({ id: product.id, name: product.name }); setSearch('') }}>
              <span><strong>{product.name}</strong><small>{[product.size, product.colour, product.barcode].filter(Boolean).join(' · ')}</small></span><span>{rupees(product.sellingPrice)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

const text = (value: number | null | undefined) => (value ? String(value) : '')

function OfferEdit({ session, offer, onClose }: { session: Session; offer: ShopOffer | null; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [kind, setKind] = useState<OfferKind>(offer?.kind ?? 'percent')
  const [name, setName] = useState(offer?.name ?? '')
  const [on, setOn] = useState<'product' | 'category' | 'all'>(offer?.productId ? 'product' : offer?.categoryId ? 'category' : offer?.kind === 'near_expiry' ? 'all' : 'product')
  const [product, setProduct] = useState<Picked | null>(offer?.productId ? { id: offer.productId, name: offer.productName ?? '' } : null)
  const [categoryId, setCategoryId] = useState(offer?.categoryId ?? '')
  const [getProduct, setGetProduct] = useState<Picked | null>(offer?.getProductId ? { id: offer.getProductId, name: offer.getProductName ?? '' } : null)
  const [value, setValue] = useState(text(offer?.value))
  const [buyQty, setBuyQty] = useState(text(offer?.buyQty))
  const [getQty, setGetQty] = useState(text(offer?.getQty))
  const [minSpend, setMinSpend] = useState(text(offer?.minSpend))
  const [expiryDays, setExpiryDays] = useState(offer?.expiryDays === null || offer?.expiryDays === undefined ? '3' : String(offer.expiryDays))
  const [items, setItems] = useState<Array<Picked & { quantity: string }>>(offer?.items.map((item) => ({ id: item.productId, name: item.productName ?? '', quantity: String(item.quantity) })) ?? [])
  const [startDate, setStartDate] = useState(offer?.startDate ?? '')
  const [endDate, setEndDate] = useState(offer?.endDate ?? '')
  const [days, setDays] = useState<number[]>(offer?.days ?? [])
  const [startTime, setStartTime] = useState(offer?.startTime ?? '')
  const [endTime, setEndTime] = useState(offer?.endTime ?? '')
  const [membersOnly, setMembersOnly] = useState(offer?.membersOnly ?? false)
  const [combinable, setCombinable] = useState(offer?.combinable ?? true)
  const [maxPerBill, setMaxPerBill] = useState(text(offer?.maxPerBill))
  const [maxTotal, setMaxTotal] = useState(text(offer?.maxTotal))
  const [budget, setBudget] = useState(text(offer?.budget))
  const [more, setMore] = useState(Boolean(offer && (offer.maxPerBill || offer.maxTotal || offer.budget || !offer.combinable || offer.days || offer.startTime)))
  const [sheet, setSheet] = useState<'none' | 'delete' | 'tags'>('none')
  const categories = useLoad(() => listCategories(shop.ctx), [shop])
  const { busy, error, run } = useAction()

  // What each kind is about: one product, a product or a category, anything, a list, or the bill.
  const choices: Array<'product' | 'category' | 'all'> = kind === 'near_expiry' ? ['all', 'category', 'product'] : kind === 'percent' || kind === 'flat' || kind === 'qty_price' ? ['product', 'category'] : []
  const onProduct = kind === 'buy_get' || kind === 'buy_other' || (choices.length > 0 && on === 'product')
  const onCategory = choices.includes('category') && on === 'category'
  const categoryName = (categories.value ?? []).find((c) => c.id === categoryId)?.name ?? ''

  function input(): OfferInput {
    const suggested = suggestOfferName(kind, onProduct ? product?.name ?? '' : onCategory ? categoryName : kind === 'combo' ? items.map((i) => i.name).join(' + ') : '', toNumber(value), toNumber(buyQty), toNumber(getQty), { minSpend: toNumber(minSpend), getName: getProduct?.name, expiryDays: toNumber(expiryDays) })
    return {
      name: name.trim() || suggested, kind, productId: onProduct ? product?.id ?? null : null, categoryId: onCategory ? categoryId || null : null, value: toNumber(value), buyQty: toNumber(buyQty), getQty: toNumber(getQty),
      getProductId: getProduct?.id ?? null, minSpend: toNumber(minSpend), items: items.map((item) => ({ productId: item.id, quantity: toNumber(item.quantity) })), expiryDays: toNumber(expiryDays),
      startDate: startDate || null, endDate: endDate || null, days, startTime: startTime || null, endTime: endTime || null, membersOnly, combinable,
      maxPerBill: toNumber(maxPerBill) || null, maxTotal: toNumber(maxTotal) || null, budget: toNumber(budget) || null, active: offer?.active ?? true,
    }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (offer) await updateOffer(shop.ctx, actor, offer.id, input())
      else await createOffer(shop.ctx, actor, input())
      onClose()
    })
  }

  const percent = kind === 'percent' || kind === 'near_expiry' || kind === 'buy_other'

  return (
    <Screen title={offer ? offer.name : t('New offer')} onBack={onClose}>
      <form onSubmit={save}>
        <Group title={t('What the offer is')}>
          <label>{t('Kind of offer')}
            <select value={kind} onChange={(e) => setKind(e.target.value as OfferKind)}>{KINDS.map((k) => <option key={k.id} value={k.id}>{t(k.label)}</option>)}</select>
          </label>
          {choices.length > 0 && (
            <div className="choice small" role="group" aria-label={t('What is it on?')}>
              {choices.map((choice) => <button key={choice} type="button" className={on === choice ? 'on' : ''} aria-pressed={on === choice} onClick={() => setOn(choice)}>{t(choice === 'product' ? 'One product' : choice === 'category' ? 'A category' : 'Everything')}</button>)}
            </div>
          )}
          {onProduct && <ProductPick session={session} label={kind === 'buy_other' ? t('The customer buys') : t('Product')} value={product} onChange={setProduct} />}
          {onCategory && (
            <label>{t('Category')}
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">{t('Choose…')}</option>{(categories.value ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            </label>
          )}
          {kind === 'buy_other' && <ProductPick session={session} label={t('They get')} value={getProduct} onChange={setGetProduct} />}
          {kind === 'combo' && (
            <>
              {items.map((item, index) => (
                <div key={item.id} className="row plain">
                  <span><strong>{item.name}</strong></span>
                  <input type="number" inputMode="numeric" min={1} style={{ width: '5em' }} aria-label={t('How many of {name}', { name: item.name })} value={item.quantity} onChange={(e) => setItems(items.map((it, i) => (i === index ? { ...it, quantity: e.target.value } : it)))} />
                  <button type="button" className="quiet danger" onClick={() => setItems(items.filter((_, i) => i !== index))} aria-label={t('Take {name} out', { name: item.name })}>✕</button>
                </div>
              ))}
              <ProductPick session={session} label={t('Add a product to the combo')} value={null} onChange={(picked) => { if (picked && !items.some((item) => item.id === picked.id)) setItems([...items, { ...picked, quantity: '1' }]) }} />
            </>
          )}
          {(kind === 'buy_get' || kind === 'buy_other' || kind === 'qty_price') && (
            <div className="pair">
              <NumberInput label={kind === 'qty_price' ? t('How many make the set') : t('Buy how many')} value={buyQty} onChange={setBuyQty} />
              {kind !== 'qty_price' && <NumberInput label={kind === 'buy_get' ? t('How many free') : t('Get how many')} value={getQty} onChange={setGetQty} />}
            </div>
          )}
          {kind === 'bill' && <NumberInput label={t('The bill must come to (₹)')} value={minSpend} onChange={setMinSpend} />}
          {kind !== 'buy_get' && (
            <NumberInput
              label={kind === 'percent' || kind === 'near_expiry' ? t('Percent off') : kind === 'buy_other' ? t('Percent off what they get (100 = free)') : kind === 'flat' ? t('Rupees off each') : kind === 'qty_price' ? t('Price for the set (₹)') : kind === 'combo' ? t('Price for the combo (₹)') : t('Rupees off the bill')}
              value={value} onChange={setValue} placeholder={percent ? '%' : '₹'}
            />
          )}
          {kind === 'near_expiry' && <NumberInput label={t('For stock that expires within (days)')} value={expiryDays} onChange={setExpiryDays} step="1" />}
        </Group>
        <Group title={t('Name and dates')}>
          <label>{t('Name of the offer')}<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t('Left empty, a name is made')} /></label>
          <div className="pair">
            <label>{t('First day')}<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
            <label>{t('Last day')}<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={membersOnly} onChange={(e) => setMembersOnly(e.target.checked)} /><span>{t('Only for bills with a customer’s name')}</span></label>
        </Group>
        {more ? (
          <>
            <Group title={t('Weekdays, hours and limits')}>
              <div className="choice small" role="group" aria-label={t('Days of the week (none chosen: every day)')}>
                {DAY_NAMES.map((day, index) => <button key={day} type="button" className={days.includes(index) ? 'on' : ''} aria-pressed={days.includes(index)} onClick={() => setDays(days.includes(index) ? days.filter((d) => d !== index) : [...days, index])}>{t(day)}</button>)}
              </div>
              <p className="hint">{t('Days of the week (none chosen: every day)')}</p>
              <div className="pair">
                <label>{t('From (time)')}<input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></label>
                <label>{t('To (time)')}<input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></label>
              </div>
              {kind !== 'bill' && <NumberInput label={t('Most on one bill (units)')} value={maxPerBill} onChange={setMaxPerBill} placeholder={t('No limit')} />}
              <div className="pair">
                <NumberInput label={t('Most in all (units)')} value={maxTotal} onChange={setMaxTotal} placeholder={t('No limit')} />
                <NumberInput label={t('Most discount in all (₹)')} value={budget} onChange={setBudget} placeholder={t('No limit')} />
              </div>
              <label className="check"><input type="checkbox" checked={combinable} onChange={(e) => setCombinable(e.target.checked)} /><span>{t('May be used together with a typed-in discount or points')}</span></label>
            </Group>
          </>
        ) : (
          <button type="button" className="quiet" onClick={() => setMore(true)}>{t('Weekdays, hours and limits')}</button>
        )}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save the offer')}</button>
      </form>
      {offer && (
        <>
          {offer.bills > 0 && <p className="hint">{t('So far: {bills} bills, {units} units, {amount} given.', { bills: offer.bills, units: qty(offer.usedUnits), amount: rupees(offer.usedDiscount) })}</p>}
          <button type="button" disabled={busy} onClick={() => void run(async () => { await setOfferActive(shop.ctx, actor, offer.id, !offer.active); onClose() })}>{offer.active ? t('Switch off') : t('Switch on')}</button>
          <button type="button" onClick={() => setSheet('tags')}>{t('Print shelf tags or a poster')}</button>
          <button type="button" className="danger" onClick={() => setSheet('delete')}>{t('Remove this offer')}</button>
        </>
      )}
      {sheet === 'delete' && offer && (
        <Sheet title={t('Remove this offer')} onClose={() => setSheet('none')}>
          <p>{t('Old bills keep the offer’s name and what it took off. New bills will not get it.')}</p>
          <Problem text={error} />
          <button type="button" className="danger" disabled={busy} onClick={() => void run(async () => { await deleteOffer(shop.ctx, actor, offer.id); onClose() })}>{t('Remove this offer')}</button>
        </Sheet>
      )}
      {sheet === 'tags' && offer && <TagsSheet session={session} offer={offer} onClose={() => setSheet('none')} />}
    </Screen>
  )
}

/** Shelf tags (ten to an A4 sheet) or a poster for one offer, through the phone's print screen. */
function TagsSheet({ session, offer, onClose }: { session: Session; offer: ShopOffer; onClose: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [copies, setCopies] = useState('1')
  const tags = useLoad(() => offerTagsOf(shop.ctx, offer.id), [shop, offer.id])
  const { busy, error, run } = useAction()
  const print = (poster: boolean) => run(async () => {
    const settings = await getSettings(shop.ctx)
    const html = poster ? postersHtml(tags.value ?? [], settings.storeName) : shelfTagsHtml(tags.value ?? [], settings.storeName, toNumber(copies))
    await shop.platform.files.printHtml(html, `${poster ? 'Poster' : 'Shelf tags'} - ${offer.name}`)
  })
  return (
    <Sheet title={t('Print shelf tags or a poster')} onClose={onClose}>
      <Problem text={tags.error || error} />
      {tags.value && (
        <>
          <p className="hint">{t('{count} tags: {names}', { count: tags.value.length, names: tags.value.slice(0, 5).map((tag) => tag.title).join(', ') })}</p>
          <NumberInput label={t('Copies of each shelf tag')} value={copies} onChange={setCopies} min={1} step="1" />
          <button type="button" className="primary" disabled={busy} onClick={() => void print(false)}>{t('Shelf tags (90 × 55 mm)')}</button>
          <button type="button" disabled={busy} onClick={() => void print(true)}>{t('Poster (A4)')}</button>
          <p className="hint">{t('The phone’s print screen opens. Choose a printer there, or "Save as PDF".')}</p>
        </>
      )}
    </Sheet>
  )
}
