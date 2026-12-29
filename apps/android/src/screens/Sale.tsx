import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { DEFAULT_LOYALTY, redeemValue } from '@shop/core/loyalty'
import { cashSuggestions } from '@shop/core/cashTender'
import { isValidUpiId, upiPayLink } from '@shop/core/upi'
import {
  bestSellers, createCustomer, customerPoints, findVoucher, getBill, getProduct, getProductByCode, getSettings, holdBill, listBills, markAlterationBilled, markEstimateBilled, saveEstimate, listCategories, listCustomers, listHeldBills, listProducts, localDay, ownersWithPhoto, normalizeVoucherCode, releaseHeldBill, saleRules, saveBill, ShopError, voucherProblem, workOutSale,
  type Bill, type BillPaymentMethod, type Customer, type HeldBill, type Product, type SaleMath, type SaleRules, type ShopSettings, type Voucher,
} from '@shop/data'
import { isSeniorUser } from '../can'
import { pendingExchange, setPendingExchange, type PendingExchange } from '../flows/exchange'
import { takeIncomingBill } from '../flows/incoming'
import { shareBillPicture } from '../flows/billShare'
import { printBill, type PrintOutcome } from '../flows/print'
import { useLang } from '../lang'
import { MicButton } from '../mic'
import { Thumb } from '../photo'
import { Chips, NumberInput, Problem, qty, rupees, Sheet, toNumber, useAction, useLoad } from '../ui'
import type { Session } from './Main'

const Scanner = lazy(() => import('../scan/Scanner').then((m) => ({ default: m.Scanner })))

export interface CartLine {
  key: string
  productId: string | null
  name: string
  /** For offers on a whole category. */
  categoryId?: string | null
  unit: string | null
  /** The price in Products; 0 for a one-off item. */
  listPrice: number
  unitPrice: number
  quantity: number
  discount: number
  gstRate: number
  /** Stock when it was added, for the warning; null when stock is not counted. */
  stock: number | null
}

interface Cart {
  lines: CartLine[]
  customerId: string | null
  customerName: string | null
  discount: number
  startedAt: string | null
  /** The waiting bill this came from, if any. */
  heldId: string | null
  /** The estimate or alteration order this bill is for; marked as billed when the bill is saved. */
  estimateId?: string | null
  alterationId?: string | null
}

const EMPTY: Cart = { lines: [], customerId: null, customerName: null, discount: 0, startedAt: null, heldId: null }
const CART_KEY = 'sale.cart'

function savedCart(): Cart {
  try {
    const cart = JSON.parse(localStorage.getItem(CART_KEY) ?? 'null') as Cart | null
    return cart && Array.isArray(cart.lines) ? { ...EMPTY, ...cart } : EMPTY
  } catch {
    return EMPTY
  }
}

let nextKey = 0
const lineKey = () => `${Date.now()}-${(nextKey += 1)}`

/** Until the shop's offers are read: no offers, no points. */
const NO_RULES = (roundOff: boolean): SaleRules => ({ offers: [], expiring: [], loyalty: DEFAULT_LOYALTY, roundOff })

/**
 * The bill as it stands, with offers and points: the same function saveBill
 * uses with the same offers, so what the screen shows is what is saved.
 */
function billOf(cart: Cart, rules: SaleRules, at: Date, discount = cart.discount, points = { available: 0, redeem: 0 }): SaleMath {
  return workOutSale({
    lines: cart.lines.map((l) => ({ productId: l.productId, categoryId: l.categoryId ?? null, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, gstRate: l.gstRate })),
    billDiscount: discount, at, member: !!cart.customerId, pointsAvailable: points.available, redeemPoints: points.redeem,
  }, rules)
}

export function lineFromProduct(product: Product, quantity = 1): CartLine {
  return { key: lineKey(), productId: product.id, name: product.name, categoryId: product.categoryId, unit: product.unit, listPrice: product.sellingPrice, unitPrice: product.sellingPrice, quantity, discount: 0, gstRate: product.gstRate, stock: product.trackStock ? product.stock : null }
}

/** The sale screen: find or scan items, choose the customer, take the money. */
export function Sale({ session, active }: { session: Session; active: boolean }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [cart, setCart] = useState<Cart>(savedCart)
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<Product[]>([])
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null)
  const [editing, setEditing] = useState<CartLine | null>(null)
  const [sheet, setSheet] = useState<'none' | 'customer' | 'pay' | 'waiting' | 'custom'>('none')
  const [done, setDone] = useState<{ bill: Bill; print: PrintOutcome | 'printing' } | null>(null)
  const [scanning, setScanning] = useState(false)
  const settings = useLoad(() => getSettings(shop.ctx), [shop, active])
  // The offers that are switched on, read again whenever the screen comes back (an offer may have been changed meanwhile).
  const offers = useLoad(() => saleRules(shop.ctx), [shop, active, done])
  const waiting = useLoad(() => listHeldBills<Cart>(shop.ctx, 'parked'), [shop, active])
  const searchBox = useRef<HTMLInputElement>(null)
  /** A category being looked through, instead of a typed search. */
  const [browse, setBrowse] = useState<string | null>(null)
  const [withPhoto, setWithPhoto] = useState<Set<string>>(new Set())
  /** The line just taken off, so one tap puts it back. */
  const [removed, setRemoved] = useState<{ line: CartLine; index: number } | null>(null)
  const categories = useLoad(() => listCategories(shop.ctx), [shop, active])
  // What sold most in the last 30 days: one tap puts it on the bill.
  const often = useLoad(async () => {
    const today = shop.ctx.now()
    const best = await bestSellers(shop.ctx, localDay(new Date(today.getTime() - 30 * 86400000)), localDay(today), 12)
    return best.filter((item) => item.productId).slice(0, 10)
  }, [shop, active, done])

  // What is on the bill survives the app being closed.
  useEffect(() => {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)) } catch { /* it then lasts only while the app is open */ }
  }, [cart])

  // Search as the person types.
  useEffect(() => {
    const text = search.trim()
    if (text.length < 2 && !browse) return setResults([])
    let live = true
    const timer = setTimeout(() => {
      void listProducts(shop.ctx, text.length >= 2 ? { search: text, limit: 20 } : { categoryId: browse ?? undefined, limit: 60 }).then(async (found) => {
        const has = await ownersWithPhoto(shop.ctx, 'product', found.map((product) => product.id)).catch(() => new Set<string>())
        if (live) { setWithPhoto(has); setResults(found) }
      }, () => undefined)
    }, 120)
    return () => { live = false; clearTimeout(timer) }
  }, [search, browse, shop])

  // An estimate or an alteration charge sent here from another page. What was on the bill waits; it is not lost.
  useEffect(() => {
    if (!active) return
    const incoming = takeIncomingBill()
    if (!incoming) return
    void (async () => {
      if (cart.lines.length > 0) await park()
      setCart({ ...EMPTY, lines: incoming.lines.map((line) => ({ ...line, key: lineKey() })), customerId: incoming.customerId, customerName: incoming.customerName, discount: incoming.discount, startedAt: shop.ctx.now().toISOString(), estimateId: incoming.estimateId ?? null, alterationId: incoming.alterationId ?? null })
      setDone(null)
      setNote({ text: incoming.from, tone: 'ok' })
    })()
    // Only when the screen is shown: the cart of that moment is the one to park.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  // The "put it back" offer goes away by itself.
  useEffect(() => {
    if (!removed) return
    const timer = setTimeout(() => setRemoved(null), 7000)
    return () => clearTimeout(timer)
  }, [removed])

  const roundOff = settings.value?.roundOff ?? true
  const rules = useMemo(() => offers.value ?? NO_RULES(roundOff), [offers.value, roundOff])
  const math = useMemo(() => billOf(cart, rules, shop.ctx.now()), [cart, rules, shop])
  const totals = math.bill
  const items = cart.lines.reduce((sum, l) => sum + (l.unit && /^(kg|g|l|ml|mtr|m)$/i.test(l.unit) ? 1 : l.quantity), 0)

  function add(product: Product, quantity = 1) {
    setCart((now) => {
      const same = now.lines.find((l) => l.productId === product.id && l.unitPrice === product.sellingPrice && l.discount === 0)
      const lines = same ? now.lines.map((l) => (l === same ? { ...l, quantity: Math.round((l.quantity + quantity) * 1000) / 1000 } : l)) : [...now.lines, lineFromProduct(product, quantity)]
      return { ...now, lines, startedAt: now.startedAt ?? shop.ctx.now().toISOString() }
    })
    setSearch('')
    setBrowse(null)
    setResults([])
  }

  /** One tap on an often-sold item. */
  async function addById(productId: string) {
    const product = await getProduct(shop.ctx, productId)
    if (!product || !product.active) return setNote({ text: t('This product is no longer sold.'), tone: 'bad' })
    add(product)
  }

  /** The same items as the last bill, at today's prices. */
  async function repeatLast() {
    const [last] = await listBills(shop.ctx, { limit: 1 })
    const bill = last ? await getBill(shop.ctx, last.id) : null
    if (!bill) return setNote({ text: t('There is no earlier bill to repeat.'), tone: 'bad' })
    const lines: CartLine[] = []
    for (const line of bill.lines) {
      if (!line.productId) { lines.push({ key: lineKey(), productId: null, name: line.name, unit: line.unit, listPrice: 0, unitPrice: line.unitPrice, quantity: line.quantity, discount: 0, gstRate: line.gstRate, stock: null }); continue }
      const product = await getProduct(shop.ctx, line.productId)
      if (product && product.active) lines.push(lineFromProduct(product, line.quantity))
    }
    if (lines.length === 0) return setNote({ text: t('The items of the last bill are no longer sold.'), tone: 'bad' })
    setCart((now) => ({ ...now, lines, startedAt: shop.ctx.now().toISOString() }))
    setNote({ text: t('The items of bill {number} are on the bill, at today’s prices.', { number: bill.number }), tone: 'ok' })
  }

  /** A scanned or typed code. True when a product was found. */
  async function addByCode(code: string): Promise<boolean> {
    const product = await getProductByCode(shop.ctx, code.trim())
    if (!product || !product.active) {
      setNote({ text: t('No product has the code {code}.', { code }), tone: 'bad' })
      return false
    }
    add(product)
    setNote({ text: `${product.name} · ${rupees(product.sellingPrice)}`, tone: 'ok' })
    return true
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault()
    const text = search.trim()
    if (!text) return
    if (results.length === 1) return add(results[0])
    void addByCode(text)
  }

  function change(key: string, patch: Partial<CartLine> | null) {
    if (patch === null) {
      const index = cart.lines.findIndex((l) => l.key === key)
      if (index >= 0) setRemoved({ line: cart.lines[index], index })
    }
    setCart((now) => ({ ...now, lines: patch === null ? now.lines.filter((l) => l.key !== key) : now.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  }

  const inCart = (productId: string) => cart.lines.reduce((sum, line) => (line.productId === productId ? sum + line.quantity : sum), 0)

  function step(line: CartLine, by: number) {
    const next = Math.round((line.quantity + by) * 1000) / 1000
    change(line.key, next <= 0 ? null : { quantity: next })
  }

  async function park() {
    if (cart.lines.length === 0) return
    try {
      await holdBill(shop.ctx, actor, { kind: 'parked', payload: { ...cart, heldId: null }, total: totals.total, customerId: cart.customerId }, cart.heldId ?? undefined)
      setCart(EMPTY)
      waiting.reload()
      setNote({ text: t('The bill is waiting. Open it again from "Waiting".'), tone: 'ok' })
    } catch (problem) {
      setNote({ text: problem instanceof ShopError ? t(problem.template, problem.vars) : String(problem), tone: 'bad' })
    }
  }

  /** Keeps the bill as an estimate (a quotation): no stock, no money. The bill screen is cleared for the next customer. */
  async function asEstimate() {
    if (cart.lines.length === 0) return
    try {
      const estimate = await saveEstimate(shop.ctx, actor, { payload: { ...cart, heldId: null, estimateId: null }, total: totals.total, itemCount: cart.lines.length, customerId: cart.customerId, customerName: cart.customerName }, cart.estimateId ?? undefined)
      setCart(EMPTY)
      setNote({ text: t('Saved as estimate {number}. Find it in More › Estimates.', { number: estimate.number }), tone: 'ok' })
    } catch (problem) {
      setNote({ text: problem instanceof ShopError ? t(problem.template, problem.vars) : String(problem), tone: 'bad' })
    }
  }

  async function resume(held: HeldBill<Cart>) {
    if (cart.lines.length > 0) await park()
    setCart({ ...EMPTY, ...held.payload, heldId: held.id })
    setSheet('none')
  }

  const [exchange, setExchange] = useState<PendingExchange | null>(pendingExchange)
  const dropExchange = () => { setPendingExchange(null); setExchange(null) }

  async function finished(bill: Bill) {
    dropExchange()
    if (cart.heldId) await releaseHeldBill(shop.ctx, actor, cart.heldId).catch(() => undefined)
    // The estimate or alteration order this bill was for is now billed. The bill itself is already saved, so a problem here must not undo it.
    if (cart.estimateId) await markEstimateBilled(shop.ctx, actor, cart.estimateId, bill.id).catch(() => undefined)
    if (cart.alterationId) await markAlterationBilled(shop.ctx, actor, cart.alterationId, bill.id).catch(() => undefined)
    setCart(EMPTY)
    setSheet('none')
    waiting.reload()
    setDone({ bill, print: 'printing' })
    const print = await printBill(shop, bill).catch((): PrintOutcome => ({ state: 'failed', message: '' }))
    setDone((now) => (now && now.bill.id === bill.id ? { bill, print } : now))
  }

  if (done) return <BillDone session={session} bill={done.bill} print={done.print} onPrintAgain={() => { setDone({ bill: done.bill, print: 'printing' }); void printBill(shop, done.bill).then((print) => setDone({ bill: done.bill, print })) }} onNew={() => { setDone(null); setNote(null) }} />

  return (
    <div className="screen sale">
      <header className="bar">
        <h1>{t('Bill')}</h1>
        {(waiting.value?.length ?? 0) > 0 && <button type="button" className="chip" onClick={() => setSheet('waiting')}>{t('Waiting ({count})', { count: waiting.value?.length ?? 0 })}</button>}
        <button type="button" className={`chip${cart.customerName ? ' picked' : ''}`} onClick={() => setSheet('customer')}><span aria-hidden="true">👤 </span>{cart.customerName ?? t('Customer')}</button>
      </header>
      <form className="find" onSubmit={submitSearch}>
        <input ref={searchBox} value={search} onChange={(e) => { setSearch(e.target.value); setNote(null) }} placeholder={t('Name or code')} aria-label={t('Find a product')} enterKeyHint="search" autoCapitalize="none" autoCorrect="off" />
        {search !== '' && <button type="button" className="icon-btn" aria-label={t('Clear')} onClick={() => { setSearch(''); setNote(null); searchBox.current?.focus() }}>✕</button>}
        <MicButton session={session} onHeard={(said) => { setSearch(said); setNote(null) }} onProblem={(text) => setNote({ text, tone: 'bad' })} />
        <button type="button" className="primary" onClick={() => setScanning(true)}>{t('Scan')}</button>
      </form>
      {exchange && (
        <p className="warn">
          {t('Exchange: {items} from bill {number}, worth {amount}. Add the new items.', { items: exchange.lines.map((line) => `${qty(line.quantity)} × ${line.name}`).join(', '), number: exchange.number, amount: rupees(exchange.credit, true) })}
          {' '}<button type="button" className="chip" onClick={dropExchange}>{t('Drop the exchange')}</button>
        </p>
      )}
      {note && <p className={`toast ${note.tone}`} role="status">{note.text}</p>}
      {removed && (
        <p className="toast undo" role="status">
          <span>{t('{name} was taken off the bill.', { name: removed.line.name })}</span>
          <button type="button" className="chip" onClick={() => { setCart((now) => { const lines = [...now.lines]; lines.splice(Math.min(removed.index, lines.length), 0, removed.line); return { ...now, lines } }); setRemoved(null) }}>{t('Put it back')}</button>
        </p>
      )}
      {search.trim().length < 2 && (categories.value?.length ?? 0) > 1 && (
        <div className="chips pad" role="group" aria-label={t('Category')}>
          {browse && <button type="button" className="on" onClick={() => { setBrowse(null); setResults([]) }}>✕ {categories.value?.find((c) => c.id === browse)?.name}</button>}
          {!browse && (categories.value ?? []).map((c) => <button key={c.id} type="button" onClick={() => setBrowse(c.id)}>{c.name}</button>)}
        </div>
      )}
      {results.length > 0 ? (
        <div className="body list">
          {results.map((product) => (
            <button key={product.id} type="button" className="row" onClick={() => add(product)}>
              <Thumb session={session} ownerId={product.id} name={product.name} has={withPhoto.has(product.id)} />
              <span className="grow-text"><strong>{product.name}</strong><small>{[product.size, product.colour, product.barcode].filter(Boolean).join(' · ')}{product.trackStock ? ` · ${t('Stock {qty}', { qty: qty(product.stock) })}` : ''}</small></span>
              <span className="right">{rupees(product.sellingPrice)}{inCart(product.id) > 0 && <small className="paid">{t('{qty} on the bill', { qty: qty(inCart(product.id)) })}</small>}</span>
              <b className="plus" aria-hidden="true">+</b>
            </button>
          ))}
        </div>
      ) : (
        <div className="body list">
          {(search.trim().length >= 2 || browse) && <p className="hint">{t('Nothing found.')}</p>}
          {search.trim().length < 2 && !browse && (often.value?.length ?? 0) > 0 && (
            <section aria-label={t('Often sold')} className="quick">
              <h2>{t('Often sold')}</h2>
              <div className="quick-row">
                {often.value?.map((item) => (
                  <button key={item.productId} type="button" onClick={() => void addById(item.productId as string)}>
                    <Thumb session={session} ownerId={item.productId} name={item.name} size={40} />
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          {cart.lines.length === 0 && search.trim().length < 2 && <div className="empty"><i aria-hidden="true">🛒</i><p>{t('Scan a barcode or type a name to start the bill.')}</p><button type="button" className="dashed" onClick={() => void repeatLast()}>{t('Repeat the last bill')}</button></div>}
          {cart.lines.map((line, index) => (
            <div key={line.key} className="line">
              <button type="button" className="line-name" onClick={() => setEditing(line)}>
                <strong>{line.name}</strong>
                <small>
                  {rupees(line.unitPrice)}{line.unit ? ` / ${line.unit}` : ''}
                  {line.discount > 0 ? ` · ${t('less {amount}', { amount: rupees(line.discount) })}` : ''}
                  {line.stock !== null && line.quantity > line.stock ? ` · ${t('only {qty} in stock', { qty: qty(Math.max(line.stock, 0)) })}` : ''}
                </small>
                {math.lineOffers[index] && <small className="paid">{t('Offer: {name}, less {amount}', { name: math.lineOffers[index]!.name, amount: rupees(math.lineOffers[index]!.discount) })}</small>}
                {math.lineHints[index] && <small className="owes">{t(math.lineHints[index]!.template, math.lineHints[index]!.vars)}</small>}
              </button>
              <div className="line-end">
              <span className="amount">{rupees(totals.lines[index]?.total ?? 0)}</span>
              <div className="stepper">
                <button type="button" className={line.quantity <= 1 ? 'last' : ''} onClick={() => step(line, -1)} aria-label={t('One less of {name}', { name: line.name })}>−</button>
                <button type="button" className="qty" onClick={() => setEditing(line)} aria-label={t('Quantity of {name}', { name: line.name })}>{qty(line.quantity)}</button>
                <button type="button" onClick={() => step(line, 1)} aria-label={t('One more of {name}', { name: line.name })}>+</button>
              </div>
              </div>
            </div>
          ))}
          {math.billOffer && <p className="paid">{t('Offer: {name}, less {amount}', { name: math.billOffer.name, amount: rupees(math.billOffer.discount) })}</p>}
          {math.billHint && cart.lines.length > 0 && <p className="hint">{t(math.billHint.template, math.billHint.vars)}</p>}
          <button type="button" className="dashed" onClick={() => setSheet('custom')}>{t('Add an item that is not in Products')}</button>
          {cart.lines.length > 0 && !cart.alterationId && <button type="button" className="quiet" onClick={() => void asEstimate()}>{t('Save as estimate')}</button>}
        </div>
      )}
      <footer className="foot total-bar">
        <div><small>{t('{count} items', { count: qty(items) })}{math.saved > 0 ? ` · ${t('Customer saves {amount}', { amount: rupees(math.saved) })}` : ''}</small><strong>{rupees(totals.total, true)}</strong></div>
        <button type="button" disabled={cart.lines.length === 0} onClick={() => void park()}>{t('Wait')}</button>
        <button type="button" className="primary" disabled={cart.lines.length === 0} onClick={() => setSheet('pay')}>{t('Pay')}</button>
      </footer>

      {scanning && (
        <Suspense fallback={null}>
          <Scanner hint={t('Hold the barcode inside the box')} note={note} onClose={() => setScanning(false)} onRead={(code) => { void addByCode(code); return false }} />
        </Suspense>
      )}
      {editing && <LineSheet line={editing} senior={isSeniorUser(user)} onClose={() => setEditing(null)} onChange={(patch) => { change(editing.key, patch); setEditing(null) }} />}
      {sheet === 'custom' && <CustomSheet defaultGst={settings.value?.defaultGstRate ?? 0} onClose={() => setSheet('none')} onAdd={(line) => { setCart((now) => ({ ...now, lines: [...now.lines, line], startedAt: now.startedAt ?? shop.ctx.now().toISOString() })); setSheet('none') }} />}
      {sheet === 'customer' && <CustomerSheet session={session} chosen={cart.customerId} onClose={() => setSheet('none')} onChoose={(customer) => { setCart((now) => ({ ...now, customerId: customer?.id ?? null, customerName: customer?.name ?? null })); setSheet('none') }} />}
      {sheet === 'waiting' && (
        <Sheet title={t('Waiting bills')} onClose={() => setSheet('none')}>
          <div className="list">
            {(waiting.value ?? []).map((held) => (
              <div key={held.id} className="row">
                <button type="button" className="grow" onClick={() => void resume(held)}><strong>{held.customerName ?? held.reference}</strong><small>{t('{count} lines', { count: held.payload?.lines?.length ?? 0 })} · {rupees(held.total)}</small></button>
                <button type="button" className="quiet danger" onClick={() => { void releaseHeldBill(shop.ctx, actor, held.id, true).then(waiting.reload) }}>{t('Throw away')}</button>
              </div>
            ))}
          </div>
        </Sheet>
      )}
      {sheet === 'pay' && settings.value && <PaySheet session={session} cart={cart} settings={settings.value} rules={rules} exchange={exchange} onDiscount={(discount) => setCart((now) => ({ ...now, discount }))} onClose={() => setSheet('none')} onChooseCustomer={() => setSheet('customer')} onSaved={(bill) => void finished(bill)} />}
    </div>
  )
}

function LineSheet({ line, senior, onClose, onChange }: { line: CartLine; senior: boolean; onClose: () => void; onChange: (patch: Partial<CartLine> | null) => void }) {
  const { t } = useLang()
  const [quantity, setQuantity] = useState(qty(line.quantity))
  const [price, setPrice] = useState(String(line.unitPrice))
  const [discount, setDiscount] = useState(line.discount ? String(line.discount) : '')
  const changed = toNumber(price) !== line.listPrice || toNumber(discount) > 0

  function submit(event: FormEvent) {
    event.preventDefault()
    const q = toNumber(quantity)
    if (!(q > 0)) return onChange(null)
    onChange({ quantity: Math.round(q * 1000) / 1000, unitPrice: toNumber(price), discount: toNumber(discount) })
  }

  return (
    <Sheet title={line.name} onClose={onClose}>
      <form onSubmit={submit}>
        <NumberInput label={line.unit ? t('Quantity ({unit})', { unit: line.unit }) : t('Quantity')} value={quantity} onChange={setQuantity} autoFocus />
        <NumberInput label={t('Price for one')} value={price} onChange={setPrice} />
        <NumberInput label={t('Discount on this line (₹)')} value={discount} onChange={setDiscount} placeholder="0" />
        {changed && !senior && line.productId && <p className="hint">{t('A changed price or a line discount needs a Manager’s approval when the bill is saved.')}</p>}
        <button className="primary" type="submit">{t('OK')}</button>
        <button type="button" className="danger" onClick={() => onChange(null)}>{t('Remove from the bill')}</button>
      </form>
    </Sheet>
  )
}

function CustomSheet({ defaultGst, onClose, onAdd }: { defaultGst: number; onClose: () => void; onAdd: (line: CartLine) => void }) {
  const { t } = useLang()
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [gst, setGst] = useState(String(defaultGst))

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || !(toNumber(price) > 0) || !(toNumber(quantity) > 0)) return
    onAdd({ key: lineKey(), productId: null, name: name.trim(), unit: null, listPrice: 0, unitPrice: toNumber(price), quantity: toNumber(quantity), discount: 0, gstRate: Number(gst), stock: null })
  }

  return (
    <Sheet title={t('Item not in Products')} onClose={onClose}>
      <form onSubmit={submit}>
        <label>{t('Name')}<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus /></label>
        <NumberInput label={t('Price for one')} value={price} onChange={setPrice} />
        <NumberInput label={t('Quantity')} value={quantity} onChange={setQuantity} />
        <Chips label={t('GST %')} value={gst} onChange={setGst} options={[0, 3, 5, 12, 18, 28].map((rate) => ({ value: String(rate), label: `${rate}%` }))} />
        <button className="primary" type="submit">{t('Add to the bill')}</button>
      </form>
    </Sheet>
  )
}

export function CustomerSheet({ session, chosen, onClose, onChoose }: { session: Session; chosen: string | null; onClose: () => void; onChoose: (customer: Customer | null) => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const found = useLoad(() => listCustomers(shop.ctx, { search, limit: 30 }), [shop, search])
  const { busy, error, run } = useAction()

  function addNew(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const id = await createCustomer(shop.ctx, actor, { name, phone })
      onChoose({ id, name: name.trim(), phone: phone.trim() || null } as Customer)
    })
  }

  return (
    <Sheet title={t('Customer')} onClose={onClose}>
      {adding ? (
        <form onSubmit={addNew}>
          <label>{t('Name')}<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></label>
          <label>{t('Phone')}<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy}>{t('Save and choose')}</button>
          <button type="button" onClick={() => setAdding(false)}>{t('Back')}</button>
        </form>
      ) : (
        <>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or phone')} aria-label={t('Find a customer')} autoFocus />
          <button type="button" className="primary" onClick={() => { setName(/^[\d\s+]+$/.test(search.trim()) ? '' : search.trim()); setPhone(/^[\d\s+]+$/.test(search.trim()) ? search.trim() : ''); setAdding(true) }}><span aria-hidden="true">+ </span>{t('Add a new customer')}</button>
          <div className="list">
            {found.value && found.value.length === 0 && <p className="hint center">{t('No customer found. Add them as a new customer.')}</p>}
            {chosen && <button type="button" className="row" onClick={() => onChoose(null)}><span>{t('No customer (walk-in)')}</span></button>}
            {(found.value ?? []).map((customer) => (
              <button key={customer.id} type="button" className={`row${customer.id === chosen ? ' on' : ''}`} onClick={() => onChoose(customer)}>
                <span><strong>{customer.name}</strong><small>{customer.phone ?? ''}</small></span>
                {customer.balance > 0 && <span className="owes">{t('owes {amount}', { amount: rupees(customer.balance) })}</span>}
                {customer.balance < 0 && <span className="hint">{t('advance {amount}', { amount: rupees(-customer.balance) })}</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </Sheet>
  )
}

type PayMethod = 'cash' | 'upi' | 'card' | 'credit' | 'split'

function PaySheet({ session, cart, settings, rules, exchange, onDiscount, onClose, onChooseCustomer, onSaved }: {
  session: Session; cart: Cart; exchange: PendingExchange | null; settings: ShopSettings; rules: SaleRules; onDiscount: (discount: number) => void; onClose: () => void; onChooseCustomer: () => void; onSaved: (bill: Bill) => void
}) {
  const { t } = useLang()
  const { shop, actor } = session
  const [method, setMethod] = useState<PayMethod>('cash')
  const [discount, setDiscount] = useState(cart.discount ? String(cart.discount) : '')
  const [received, setReceived] = useState('')
  const [reference, setReference] = useState('')
  const [split, setSplit] = useState({ cash: '', upi: '', card: '' })
  const [qr, setQr] = useState('')
  const [approval, setApproval] = useState<{ needed: string } | null>(null)
  const [approver, setApprover] = useState({ username: '', password: '' })
  const { busy, error, setError, run } = useAction()

  // Loyalty points: what the customer has, and how many go on this bill.
  const has = useLoad(async () => (cart.customerId && rules.loyalty.enabled ? customerPoints(shop.ctx, cart.customerId) : 0), [shop, cart.customerId, rules.loyalty.enabled])
  const [points, setPoints] = useState('')
  const redeem = Math.max(Math.floor(toNumber(points)) || 0, 0)
  // A gift voucher: checked first, then it pays before any money does.
  const [voucherOpen, setVoucherOpen] = useState(false)
  const [voucherCode, setVoucherCode] = useState('')
  const [voucher, setVoucher] = useState<Voucher | null>(null)
  const [voucherAmount, setVoucherAmount] = useState('')
  const [voucherNote, setVoucherNote] = useState('')
  const [scanning, setScanning] = useState(false)

  const math = useMemo(
    () => billOf(cart, rules, shop.ctx.now(), toNumber(discount), { available: has.value ?? 0, redeem }),
    [cart, rules, shop, discount, has.value, redeem],
  )
  const bill = math.bill
  // Items handed back pay first, then the voucher; what the items are worth beyond this bill goes back to the customer.
  const credit = exchange?.credit ?? 0
  const afterExchange = Math.max(Math.round((bill.total - credit) * 100) / 100, 0)
  const voucherPays = voucher ? Math.min(voucherAmount.trim() === '' ? voucher.balance : Math.max(toNumber(voucherAmount), 0), voucher.balance, afterExchange) : 0
  const payable = Math.max(Math.round((afterExchange - voucherPays) * 100) / 100, 0)
  const goesBack = Math.max(Math.round((credit - bill.total) * 100) / 100, 0)
  const [refundBy, setRefundBy] = useState<'cash' | 'upi' | 'card'>('cash')
  const receivedAmount = received.trim() === '' ? payable : toNumber(received)
  const change = method === 'cash' ? Math.max(Math.round((receivedAmount - payable) * 100) / 100, 0) : 0
  const unpaid = method === 'credit' ? payable : method === 'cash' ? Math.max(Math.round((payable - receivedAmount) * 100) / 100, 0) : 0
  const canShowQr = method === 'upi' && isValidUpiId(settings.upiId)

  // The shop's own UPI QR with the amount filled in; made on the phone, nothing is sent anywhere.
  useEffect(() => {
    if (!canShowQr || !(payable > 0)) return setQr('')
    let live = true
    void import('qrcode').then((QRCode) => QRCode.toDataURL(upiPayLink(settings.upiId, settings.upiName || settings.storeName, payable, settings.storeName), { margin: 1, width: 240 })).then((url) => { if (live) setQr(url) }, () => undefined)
    return () => { live = false }
  }, [canShowQr, payable, settings])

  async function checkVoucher(text: string) {
    setVoucherNote('')
    setVoucher(null)
    if (!normalizeVoucherCode(text)) return setVoucherNote(t('A voucher code looks like GV-7KQ2-M9XA.'))
    try {
      const found = await findVoucher(shop.ctx, text)
      if (!found) return setVoucherNote(t('No gift voucher has this code.'))
      const stopped = voucherProblem(found)
      if (stopped) return setVoucherNote(t(stopped.template, stopped.vars))
      setVoucher(found)
      setVoucherCode(found.code)
      setVoucherAmount('')
    } catch (problem) {
      setVoucherNote(problem instanceof ShopError ? t(problem.template, problem.vars) : String(problem))
    }
  }

  function save(approvedById?: string) {
    void run(async () => {
      if (math.problem) throw new ShopError(math.problem.template, math.problem.vars)
      const paymentMethod: BillPaymentMethod = method
      try {
        const saved = await saveBill(shop.ctx, actor, {
          lines: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, customName: l.productId ? undefined : l.name, gstRate: l.gstRate })),
          discount: toNumber(discount), customerId: cart.customerId, paymentMethod,
          amountReceived: method === 'cash' && received.trim() !== '' ? toNumber(received) : undefined,
          payments: method === 'split' ? (['cash', 'upi', 'card'] as const).map((m) => ({ method: m, amount: toNumber(split[m]) })).filter((p) => p.amount > 0) : undefined,
          reference: reference || null, startedAt: cart.startedAt, approvedById: approvedById ?? null,
          redeemPoints: redeem > 0 ? redeem : undefined, voucher: voucher && voucherPays > 0 ? { code: voucher.code, amount: voucherPays } : undefined,
          exchange: exchange ? { invoiceId: exchange.invoiceId, lines: exchange.lines.map(({ invoiceItemId, quantity }) => ({ invoiceItemId, quantity })), refundMethod: goesBack > 0 ? refundBy : undefined } : undefined,
        })
        onDiscount(0)
        onSaved(saved)
      } catch (problem) {
        // Something only a Manager may allow: ask for one, then save again with their approval.
        if (problem instanceof ShopError && /Manager/.test(problem.template) && !approvedById) {
          setApproval({ needed: t(problem.template, problem.vars) })
          return
        }
        throw problem
      }
    })
  }

  function approve(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const by = await shop.users.approve(approver.username, approver.password, approval?.needed ?? 'bill')
      setApproval(null)
      setApprover({ username: '', password: '' })
      save(by.id)
    })
  }

  if (approval) {
    return (
      <Sheet title={t('A Manager must approve')} onClose={() => { setApproval(null); setError('') }}>
        <p>{approval.needed}</p>
        <form onSubmit={approve}>
          <label>{t('Manager’s username')}<input value={approver.username} onChange={(e) => setApprover({ ...approver, username: e.target.value })} autoCapitalize="none" autoCorrect="off" required /></label>
          <label>{t('Manager’s password')}<input type="password" value={approver.password} onChange={(e) => setApprover({ ...approver, password: e.target.value })} required /></label>
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Approve and save the bill')}</button>
        </form>
      </Sheet>
    )
  }

  const methods: Array<{ id: PayMethod; label: string }> = [
    { id: 'cash', label: t('Cash') }, { id: 'upi', label: t('UPI') }, { id: 'card', label: t('Card') }, { id: 'credit', label: t('On credit') }, { id: 'split', label: t('Split') },
  ]

  return (
    <Sheet title={t('Pay')} onClose={onClose}>
      <p className="pay-total">{rupees(payable, true)}</p>
      {exchange && <p className="hint center">{t('Bill {total}, less {credit} for items returned from {number}', { total: rupees(bill.total, true), credit: rupees(Math.min(credit, bill.total), true), number: exchange.number })}</p>}
      {goesBack > 0 && (
        <>
          <p className="change">{t('Give back {amount}', { amount: rupees(goesBack, true) })}</p>
          <div className="choice small" role="group" aria-label={t('How does the money go back?')}>
            {(['cash', 'upi', 'card'] as const).map((m) => <button key={m} type="button" className={refundBy === m ? 'on' : ''} aria-pressed={refundBy === m} onClick={() => setRefundBy(m)}>{t(m === 'cash' ? 'Cash' : m === 'upi' ? 'UPI' : 'Card')}</button>)}
          </div>
        </>
      )}
      {(bill.roundOff !== 0 || bill.tax > 0) && <p className="hint center">{bill.tax > 0 ? t('includes GST {amount}', { amount: rupees(bill.tax, true) }) : ''}{bill.roundOff !== 0 ? ` ${t('rounded by {amount}', { amount: rupees(bill.roundOff, true) })}` : ''}</p>}
      {math.offerSavings > 0 && <p className="paid center">{t('Offers: less {amount}', { amount: rupees(math.offerSavings, true) })}</p>}
      {math.saved > 0 && <p className="hint center">{t('Customer saves {amount}', { amount: rupees(math.saved, true) })}</p>}
      <NumberInput label={t('Discount on the bill (₹)')} value={discount} onChange={setDiscount} placeholder="0" />
      {rules.loyalty.enabled && cart.customerId && (
        <>
          <div className="pair">
            <NumberInput label={t('Points to use (has {points})', { points: has.value ?? 0 })} value={points} onChange={setPoints} placeholder="0" step="1" />
            <button type="button" disabled={math.maxRedeem <= 0} onClick={() => setPoints(String(math.maxRedeem))}>{t('Max')}</button>
          </div>
          <p className="hint">
            {redeem > 0 ? `${t('{points} points = {amount} off.', { points: redeem, amount: rupees(redeemValue(redeem, rules.loyalty), true) })} ` : ''}
            {rules.loyalty.minRedeem > 0 && redeem === 0 ? `${t('At least {points} points at a time.', { points: rules.loyalty.minRedeem })} ` : ''}
            {math.loyaltyEarned > 0 ? t('This bill earns {points} points.', { points: math.loyaltyEarned }) : ''}
          </p>
        </>
      )}
      {math.problem && <p className="warn" role="alert">{t(math.problem.template, math.problem.vars)}</p>}
      {voucher ? (
        <div className="tile">
          <span>{t('Gift voucher {code}', { code: voucher.code })} · {t('{amount} on it', { amount: rupees(voucher.balance, true) })}</span>
          <NumberInput label={t('Take from the voucher (₹)')} value={voucherAmount} onChange={setVoucherAmount} placeholder={String(Math.min(voucher.balance, afterExchange))} />
          <small>{t('The voucher pays {amount}. {left} stays on it.', { amount: rupees(voucherPays, true), left: rupees(Math.round((voucher.balance - voucherPays) * 100) / 100, true) })}</small>
          <button type="button" className="quiet" onClick={() => { setVoucher(null); setVoucherCode(''); setVoucherAmount('') }}>{t('Do not use the voucher')}</button>
        </div>
      ) : voucherOpen ? (
        <form onSubmit={(event) => { event.preventDefault(); void checkVoucher(voucherCode) }}>
          <label>{t('Gift voucher code')}<input value={voucherCode} onChange={(e) => setVoucherCode(e.target.value)} placeholder="GV-____-____" autoCapitalize="characters" autoCorrect="off" autoFocus /></label>
          <div className="pair">
            <button type="button" onClick={() => setScanning(true)}>{t('Scan')}</button>
            <button type="submit" className="primary">{t('Check the voucher')}</button>
          </div>
          {voucherNote && <p className="error" role="alert">{voucherNote}</p>}
        </form>
      ) : (
        <button type="button" className="quiet" onClick={() => setVoucherOpen(true)}>{t('Pay with a gift voucher')}</button>
      )}
      {scanning && (
        <Suspense fallback={null}>
          <Scanner hint={t('Hold the voucher’s code inside the box')} onClose={() => setScanning(false)} onRead={(code) => { setScanning(false); setVoucherCode(code); void checkVoucher(code); return true }} />
        </Suspense>
      )}
      <div className="choice" role="group" aria-label={t('How is it paid?')}>
        {methods.map((m) => <button key={m.id} type="button" className={method === m.id ? 'on' : ''} aria-pressed={method === m.id} onClick={() => { setMethod(m.id); setError('') }}>{m.label}</button>)}
      </div>
      {method === 'cash' && (
        <>
          <NumberInput label={t('Cash received')} value={received} onChange={setReceived} placeholder={String(payable)} />
          <div className="choice small">
            <button type="button" onClick={() => setReceived('')}>{t('Exact')}</button>
            {cashSuggestions(payable).map((amount) => <button key={amount} type="button" onClick={() => setReceived(String(amount))}>{rupees(amount)}</button>)}
          </div>
          {change > 0 && <p className="change">{t('Give back {amount}', { amount: rupees(change, true) })}</p>}
        </>
      )}
      {method === 'upi' && (qr ? <img className="qr" src={qr} alt={t('UPI QR code for {amount}', { amount: rupees(payable, true) })} /> : <p className="hint">{isValidUpiId(settings.upiId) ? '' : t('To show a QR code here, enter the shop’s UPI ID in More › Settings.')}</p>)}
      {(method === 'upi' || method === 'card') && <label>{t('Reference (optional)')}<input value={reference} onChange={(e) => setReference(e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>}
      {method === 'split' && (
        <>
          <NumberInput label={t('Cash')} value={split.cash} onChange={(v) => setSplit({ ...split, cash: v })} placeholder="0" />
          <NumberInput label={t('UPI')} value={split.upi} onChange={(v) => setSplit({ ...split, upi: v })} placeholder="0" />
          <NumberInput label={t('Card')} value={split.card} onChange={(v) => setSplit({ ...split, card: v })} placeholder="0" />
        </>
      )}
      {unpaid > 0 && (
        cart.customerId
          ? <p className="warn">{t('{amount} goes on {name}’s account.', { amount: rupees(unpaid, true), name: cart.customerName ?? '' })}</p>
          : <button type="button" className="alert" onClick={onChooseCustomer}>{t('{amount} is left unpaid. Choose the customer who will owe it.', { amount: rupees(unpaid, true) })}</button>
      )}
      <Problem text={error} />
      <button className="primary big" type="button" disabled={busy || cart.lines.length === 0 || !!math.problem} onClick={() => save()}>{busy ? t('Please wait…') : t('Save the bill')}</button>
    </Sheet>
  )
}

function BillDone({ session, bill, print, onPrintAgain, onNew }: { session: Session; bill: Bill; print: PrintOutcome | 'printing'; onPrintAgain: () => void; onNew: () => void }) {
  const { t, lang } = useLang()
  const sending = useAction()
  return (
    <div className="screen">
      <div className="body center-col">
        <p className="tick" aria-hidden="true">✓</p>
        <h1>{t('Bill saved')}</h1>
        <p>{bill.number}</p>
        <p className="pay-total">{rupees(bill.total, true)}</p>
        {bill.change > 0 && <p className="change">{t('Give back {amount}', { amount: rupees(bill.change, true) })}</p>}
        {bill.credit > 0 && <p className="warn">{t('{amount} goes on {name}’s account.', { amount: rupees(bill.credit, true), name: bill.customerName ?? '' })}</p>}
        {bill.discount > 0 && <p className="paid">{t('Customer saves {amount}', { amount: rupees(bill.discount, true) })}</p>}
        {bill.loyalty && <p className="hint">{t('Points: {earned} earned, {used} used. {name} now has {balance}.', { earned: bill.loyalty.earned, used: bill.loyalty.redeemed, name: bill.customerName ?? '', balance: bill.loyalty.balance })}</p>}
        <p role="status" className={print !== 'printing' && print.state === 'failed' ? 'error' : 'hint'}>
          {print === 'printing' ? t('Printing…')
            : print.state === 'printed' ? t('The receipt is printed.')
            : print.state === 'no-printer' ? t('No receipt printer is chosen. Choose one in More › Printer.')
            : `${t('The receipt did not print. The bill is saved; print it again when the printer is ready.')} ${print.message ? t(print.message) : ''}`}
        </p>
        <button type="button" className="primary big" onClick={onNew}>{t('New bill')}</button>
        <div className="acts">
          <button type="button" disabled={print === 'printing'} onClick={onPrintAgain}>{t('Print the receipt again')}</button>
          <button type="button" disabled={sending.busy} onClick={() => void sending.run(() => shareBillPicture(session.shop, bill, lang))}>{t('Send as a picture')}</button>
        </div>
        <Problem text={sending.error} />
        <button type="button" className="quiet" onClick={() => session.go('bills')}>{t('Bills')}</button>
      </div>
    </div>
  )
}
