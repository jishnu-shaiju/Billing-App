import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from 'react'
import { costChange } from '@shop/core/priceChange'
import { purchaseMargin } from '@shop/core/purchaseView'
import {
  cancelPurchase, cancelSupplierReturn, getProduct, getProductByCode, getPurchase, GST_RATES, lastPurchaseFrom, lastPurchaseOf, listProducts, listPurchases, listSupplierReturns, listSuppliers, localDay, purchaseLineMoney,
  purchaseTotals, savePurchase, saveSupplierReturn, supplierReturnableLines, SUPPLIER_PAYMENT_METHODS, SUPPLIER_REFUND_METHODS, SUPPLIER_RETURN_REASONS,
  type Product, type Purchase, type SupplierReturnSummary,
} from '@shop/data'
import { can, isSeniorUser } from '../can'
import { useLang } from '../lang'
import { PhotoField } from '../photo'
import { Group, NumberInput, Problem, qty, rupees, Screen, Sheet, toNumber, useAction, useLoad } from '../ui'
import type { Session } from './Main'
import { dayText, ReasonSheet, SUPPLIER_METHOD_NAMES, SupplierEdit } from './Suppliers'

const Scanner = lazy(() => import('../scan/Scanner').then((m) => ({ default: m.Scanner })))

/** Goods received from suppliers: the list, a new purchase, and goods sent back. */
export function Purchases({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const allowed = can(user, 'suppliers')
  const data = useLoad(async () => {
    if (!allowed) return null
    const today = localDay(new Date())
    const [list, month] = await Promise.all([listPurchases(shop.ctx, { search, limit: 100 }), purchaseTotals(shop.ctx, `${today.slice(0, 8)}01`, today)])
    return { list, month }
  }, [shop, search, open, allowed])

  if (!allowed) return <Screen title={t('Purchases')} onBack={onBack}><p className="warn">{t('You are not allowed to open this. Ask the owner.')}</p></Screen>
  if (open === 'new') return <PurchaseEntry session={session} onClose={() => setOpen(null)} onSaved={(id) => setOpen(id)} />
  if (open) return <PurchaseView session={session} id={open} onClose={() => setOpen(null)} />

  return (
    <Screen title={t('Purchases')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setOpen('new')}>{t('New purchase')}</button>}>
      {data.value && <p className="tile"><span>{t('Bought this month')}</span><strong>{rupees(data.value.month.total)}</strong><small>{t('{count} purchases', { count: data.value.month.count })}</small></p>}
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Supplier or bill number')} aria-label={t('Find a purchase')} />
      </div>
      <Problem text={data.error} />
      <div className="list">
        {(data.value?.list ?? []).map((purchase) => (
          <button key={purchase.id} type="button" className={`row${purchase.status === 'cancelled' ? ' off' : ''}`} onClick={() => setOpen(purchase.id)}>
            <span>
              <strong>{purchase.supplierName}</strong>
              <small>{[purchase.billNumber, dayText(purchase.receivedDate), purchase.status === 'cancelled' ? t('Cancelled') : '', purchase.returned > 0 ? t('sent back {amount}', { amount: rupees(purchase.returned) }) : ''].filter(Boolean).join(' · ')}</small>
            </span>
            <span>{rupees(purchase.total, true)}</span>
          </button>
        ))}
        {data.value && data.value.list.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
      </div>
    </Screen>
  )
}

interface EntryLine {
  key: string
  product: Product
  quantity: number
  /** Cost of one unit before GST. */
  cost: number
  gstRate: number
  sellingPrice: number | null
  mrp: number | null
  batchNo: string
  expiryDate: string
  /** What this supplier (or any) charged the last time, to show a rise or a fall. */
  lastCost: number | null
}

let nextKey = 0

function PurchaseEntry({ session, onClose, onSaved }: { session: Session; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const today = localDay(new Date())
  const [supplierId, setSupplierId] = useState('')
  const [addingSupplier, setAddingSupplier] = useState(false)
  const [billNumber, setBillNumber] = useState('')
  const [billDate, setBillDate] = useState('')
  const [receivedDate, setReceivedDate] = useState(today)
  const [lines, setLines] = useState<EntryLine[]>([])
  const [editing, setEditing] = useState<EntryLine | null>(null)
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<Product[]>([])
  const [scanning, setScanning] = useState(false)
  const [note, setNote] = useState('')
  const [discount, setDiscount] = useState('')
  const [method, setMethod] = useState<string>('credit')
  const [paid, setPaid] = useState('')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const { busy, error, run } = useAction()
  const suppliers = useLoad(() => listSuppliers(shop.ctx, { limit: 500 }), [shop, addingSupplier])
  const last = useLoad(() => (supplierId ? lastPurchaseFrom(shop.ctx, supplierId) : Promise.resolve(null)), [shop, supplierId])

  useEffect(() => {
    const text = search.trim()
    if (text.length < 2) return setResults([])
    let live = true
    const timer = setTimeout(() => {
      void listProducts(shop.ctx, { search: text, limit: 12 }).then((found) => { if (live) setResults(found) }, () => undefined)
    }, 120)
    return () => { live = false; clearTimeout(timer) }
  }, [search, shop])

  const sums = useMemo(() => {
    let taxable = 0
    let tax = 0
    for (const line of lines) {
      const money = purchaseLineMoney(line.quantity, line.cost, line.gstRate)
      taxable += money.taxable
      tax += money.tax
    }
    const off = Math.max(toNumber(discount) || 0, 0)
    return { taxable, tax, total: Math.round((taxable + tax - off) * 100) / 100 }
  }, [lines, discount])
  const paidNow = method === 'credit' ? 0 : paid.trim() === '' ? sums.total : toNumber(paid)

  /** Opens the line sheet for a product, with the cost of the last time filled in. */
  async function pick(product: Product) {
    setSearch('')
    setResults([])
    setNote('')
    const before = (supplierId ? await lastPurchaseOf(shop.ctx, product.id, supplierId) : null) ?? (await lastPurchaseOf(shop.ctx, product.id))
    setEditing({ key: `line-${nextKey++}`, product, quantity: 1, cost: before?.cost ?? product.purchasePrice, gstRate: product.gstRate, sellingPrice: null, mrp: null, batchNo: '', expiryDate: '', lastCost: before?.cost ?? (product.purchasePrice > 0 ? product.purchasePrice : null) })
  }

  async function byCode(code: string): Promise<boolean> {
    const product = await getProductByCode(shop.ctx, code.trim())
    if (!product) {
      setNote(t('No product has the code {code}.', { code }))
      return false
    }
    await pick(product)
    return true
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault()
    const text = search.trim()
    if (!text) return
    void byCode(text).then((found) => { if (!found && results.length === 1) void pick(results[0]) })
  }

  function keep(line: EntryLine) {
    setLines((now) => (now.some((l) => l.key === line.key) ? now.map((l) => (l.key === line.key ? line : l)) : [...now, line]))
    setEditing(null)
  }

  /** The lines of the supplier's last purchase, with today's products and the costs of that day. */
  async function repeatLast() {
    if (!last.value) return
    const again: EntryLine[] = []
    for (const line of last.value.lines) {
      const product = await getProduct(shop.ctx, line.productId)
      if (product) again.push({ key: `line-${nextKey++}`, product, quantity: line.quantity, cost: line.cost, gstRate: line.gstRate, sellingPrice: null, mrp: null, batchNo: '', expiryDate: '', lastCost: line.cost })
    }
    setLines(again)
  }

  function save() {
    void run(async () => {
      const purchase = await savePurchase(shop.ctx, actor, {
        supplierId, billNumber, billDate: billDate || null, receivedDate,
        lines: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity, cost: l.cost, gstRate: l.gstRate, sellingPrice: l.sellingPrice, mrp: l.mrp, batchNo: l.batchNo || null, expiryDate: l.expiryDate || null })),
        discount: toNumber(discount), amountPaid: paidNow, paymentMethod: method === 'credit' ? null : method, reference: reference || null, notes: notes || null,
      })
      onSaved(purchase.id)
    })
  }

  if (addingSupplier) return <SupplierEdit session={session} supplier={null} onClose={() => setAddingSupplier(false)} onSaved={(id) => setSupplierId(id)} />

  const blocked = !supplierId ? t('Choose the supplier.') : lines.length === 0 ? t('Add at least one item to the purchase.') : ''
  return (
    <Screen
      title={t('New purchase')}
      onBack={() => { if (lines.length === 0 || window.confirm(t('Leave without saving this purchase?'))) onClose() }}
      foot={(
        <div className="total-bar">
          <div><strong>{rupees(sums.total, true)}</strong><small>{blocked || (paidNow < sums.total ? t('{amount} goes on the account', { amount: rupees(sums.total - paidNow, true) }) : t('Paid in full'))}</small></div>
          <button type="button" className="primary" disabled={busy || !!blocked} onClick={save}>{busy ? t('Please wait…') : t('Save')}</button>
        </div>
      )}
    >
      <Group title={t('Supplier and bill')}>
        <div className="with-button">
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label={t('Supplier')} style={{ flex: 1, minWidth: 0 }}>
            <option value="">{t('Choose the supplier')}</option>
            {(suppliers.value ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.balance > 0 ? ` · ${rupees(s.balance)}` : ''}</option>)}
          </select>
          <button type="button" onClick={() => setAddingSupplier(true)}>{t('New supplier')}</button>
        </div>
        <label>{t("Supplier's bill number")}<input value={billNumber} onChange={(e) => setBillNumber(e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>
        <div className="pair">
          <label>{t('Date on the bill')}<input type="date" value={billDate} max={today} onChange={(e) => setBillDate(e.target.value)} /></label>
          <label>{t('Goods came on')}<input type="date" value={receivedDate} max={today} onChange={(e) => setReceivedDate(e.target.value)} /></label>
        </div>
      </Group>

      <h2>{t('Items')}</h2>
      <form className="find" onSubmit={submitSearch}>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or code')} aria-label={t('Find a product')} autoCapitalize="none" autoCorrect="off" />
        <button type="button" onClick={() => setScanning(true)}>{t('Scan')}</button>
      </form>
      {note && <p className="hint">{note}</p>}
      {results.length > 0 && (
        <div className="list">
          {results.map((product) => (
            <button key={product.id} type="button" className="row" onClick={() => void pick(product)}>
              <span><strong>{product.name}</strong><small>{[product.barcode, t('in stock {stock}', { stock: `${qty(product.stock)} ${product.unit}` })].join(' · ')}</small></span>
              <span>{rupees(product.purchasePrice)}</span>
            </button>
          ))}
        </div>
      )}
      {lines.length === 0 && last.value && <button type="button" onClick={() => void repeatLast()}>{t('Repeat the last order ({date})', { date: dayText(last.value.receivedDate) })}</button>}
      <div className="list">
        {lines.map((line) => {
          const money = purchaseLineMoney(line.quantity, line.cost, line.gstRate)
          const margin = purchaseMargin(line.cost, line.gstRate, line.sellingPrice ?? line.product.sellingPrice)
          return (
            <button key={line.key} type="button" className="row" onClick={() => setEditing(line)}>
              <span>
                <strong>{line.product.name}</strong>
                <small>{qty(line.quantity)} {line.product.unit} × {rupees(line.cost, true)}{line.gstRate ? ` + ${line.gstRate}% GST` : ''}{line.sellingPrice !== null ? ` · ${t('sells at {price}', { price: rupees(line.sellingPrice) })}` : ''}</small>
                {margin?.tone === 'bad' && <small className="owes">{t('Costs more than it sells for')}</small>}
                {margin?.tone === 'warn' && <small className="owes">{t('Thin margin: {percent}%', { percent: margin.pct })}</small>}
              </span>
              <span>{rupees(money.total, true)}</span>
            </button>
          )
        })}
      </div>

      {lines.length > 0 && (
        <>
          <dl className="sums">
            <div className="sum-row"><dt>{t('Before GST')}</dt><dd>{rupees(sums.taxable, true)}</dd></div>
            <div className="sum-row"><dt>GST</dt><dd>{rupees(sums.tax, true)}</dd></div>
          </dl>
          <NumberInput label={t('Discount on the bill (₹)')} value={discount} onChange={setDiscount} placeholder="0" />
          <Group title={t('Paid now')}>
            <div className="choice" role="group" aria-label={t('How is it paid?')}>
              <button type="button" className={method === 'credit' ? 'on' : ''} aria-pressed={method === 'credit'} onClick={() => setMethod('credit')}>{t('Nothing now')}</button>
              {SUPPLIER_PAYMENT_METHODS.map((m) => <button key={m} type="button" className={method === m ? 'on' : ''} aria-pressed={method === m} onClick={() => setMethod(m)}>{t(SUPPLIER_METHOD_NAMES[m])}</button>)}
            </div>
            {method !== 'credit' && <NumberInput label={t('Amount paid now (₹)')} value={paid} onChange={setPaid} placeholder={String(sums.total)} />}
            {method !== 'credit' && method !== 'cash' && <label>{t('Reference (optional)')}<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
            <label>{t('Notes')}<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          </Group>
        </>
      )}
      <Problem text={error} />
      {editing && <LineSheet line={editing} isNew={!lines.some((l) => l.key === editing.key)} onClose={() => setEditing(null)} onKeep={keep} onRemove={() => { setLines((now) => now.filter((l) => l.key !== editing.key)); setEditing(null) }} />}
      {scanning && <Suspense fallback={null}><Scanner hint={t('Hold the barcode inside the box')} onClose={() => setScanning(false)} onRead={(code) => { setScanning(false); void byCode(code); return true }} /></Suspense>}
    </Screen>
  )
}

function LineSheet({ line, isNew, onClose, onKeep, onRemove }: { line: EntryLine; isNew: boolean; onClose: () => void; onKeep: (line: EntryLine) => void; onRemove: () => void }) {
  const { t } = useLang()
  const { product } = line
  const [quantity, setQuantity] = useState(String(line.quantity))
  const [cost, setCost] = useState(String(line.cost))
  const [gstRate, setGstRate] = useState(line.gstRate)
  const [selling, setSelling] = useState(line.sellingPrice === null ? '' : String(line.sellingPrice))
  const [mrp, setMrp] = useState(line.mrp === null ? '' : String(line.mrp))
  const [batchNo, setBatchNo] = useState(line.batchNo)
  const [expiryDate, setExpiryDate] = useState(line.expiryDate)
  const [problem, setProblem] = useState('')

  const costNow = toNumber(cost)
  const sellingNow = selling.trim() === '' ? product.sellingPrice : toNumber(selling)
  const money = purchaseLineMoney(toNumber(quantity) || 0, costNow || 0, gstRate)
  const margin = purchaseMargin(costNow, gstRate, sellingNow)
  const change = costChange(line.lastCost, costNow)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!(toNumber(quantity) > 0)) return setProblem(t('Enter a quantity for {name}.', { name: product.name }))
    if (!(costNow >= 0)) return setProblem(t('Enter what {name} cost.', { name: product.name }))
    onKeep({ ...line, quantity: toNumber(quantity), cost: costNow, gstRate, sellingPrice: selling.trim() === '' ? null : toNumber(selling), mrp: mrp.trim() === '' ? null : toNumber(mrp), batchNo: batchNo.trim(), expiryDate })
  }

  return (
    <Sheet title={product.name} onClose={onClose}>
      <p className="hint">{t('in stock {stock}', { stock: `${qty(product.stock)} ${product.unit}` })} · {t('sells at {price}', { price: rupees(product.sellingPrice) })}{product.mrp ? ` · MRP ${rupees(product.mrp)}` : ''}</p>
      <form onSubmit={submit}>
        <div className="pair">
          <NumberInput label={t('Quantity ({unit})', { unit: product.unit })} value={quantity} onChange={setQuantity} autoFocus />
          <NumberInput label={t('Cost of one, before GST (₹)')} value={cost} onChange={setCost} />
        </div>
        <label>{t('GST on the supplier\'s bill')}
          <select value={gstRate} onChange={(e) => setGstRate(Number(e.target.value))}>{GST_RATES.map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select>
        </label>
        {change && <p className={change.pct > 0 ? 'warn' : 'hint'}>{change.pct > 0 ? t('Costs {percent}% more than last time ({previous}).', { percent: change.pct, previous: rupees(change.previous, true) }) : t('Costs {percent}% less than last time ({previous}).', { percent: -change.pct, previous: rupees(change.previous, true) })}</p>}
        <div className="pair">
          <NumberInput label={t('New selling price (optional)')} value={selling} onChange={setSelling} placeholder={String(product.sellingPrice)} />
          <NumberInput label={t('New MRP (optional)')} value={mrp} onChange={setMrp} placeholder={product.mrp ? String(product.mrp) : ''} />
        </div>
        {margin?.tone === 'bad' && <p className="warn">{t('This costs more than it sells for. Raise the selling price.')}</p>}
        {margin?.tone === 'warn' && <p className="warn">{t('Thin margin: {percent}%', { percent: margin.pct })}</p>}
        <div className="pair">
          <label>{t('Batch (optional)')}<input value={batchNo} onChange={(e) => setBatchNo(e.target.value)} /></label>
          <label>{t('Expiry (optional)')}<input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} /></label>
        </div>
        <p className="tile"><span>{t('This line, with GST')}</span><strong>{rupees(money.total, true)}</strong></p>
        <Problem text={problem} />
        <button className="primary" type="submit">{isNew ? t('Add to the purchase') : t('Save')}</button>
        {!isNew && <button type="button" className="danger" onClick={onRemove}>{t('Take off the purchase')}</button>}
      </form>
    </Sheet>
  )
}

function PurchaseView({ session, id, onClose }: { session: Session; id: string; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [sheet, setSheet] = useState<'none' | 'cancel' | 'return'>('none')
  const [undo, setUndo] = useState<SupplierReturnSummary | null>(null)
  const data = useLoad(async () => {
    const [purchase, returns] = await Promise.all([getPurchase(shop.ctx, id), listSupplierReturns(shop.ctx, { purchaseId: id })])
    return { purchase, returns }
  }, [shop, id, sheet, undo])
  const purchase = data.value?.purchase
  if (!purchase) return <Screen title={t('Purchase')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : t('This purchase no longer exists.')}</p></Screen>

  const cancelled = purchase.status === 'cancelled'
  const senior = isSeniorUser(user)
  return (
    <Screen title={purchase.supplierName} onBack={onClose}>
      {cancelled && <p className="warn">{t('Cancelled')}{purchase.cancelReason ? `: ${purchase.cancelReason}` : ''}</p>}
      <div className="tile">
        <span>{[purchase.billNumber ?? t('No bill number'), purchase.billDate ? dayText(purchase.billDate) : ''].filter(Boolean).join(' · ')}</span>
        <strong>{rupees(purchase.total, true)}</strong>
        <small>{t('Goods came on')} {dayText(purchase.receivedDate)}{purchase.userName ? ` · ${purchase.userName}` : ''}</small>
        {purchase.notes && <small>{purchase.notes}</small>}
      </div>
      <div className="list">
        {purchase.lines.map((line) => (
          <div key={line.id} className="row plain">
            <span>
              <strong>{line.name}</strong>
              <small>{qty(line.quantity)} {line.unit} × {rupees(line.cost, true)}{line.gstRate ? ` + ${line.gstRate}% GST` : ''}{[line.batchNo ? ` · ${t('Batch')} ${line.batchNo}` : '', line.expiryDate ? ` · ${t('Expiry')} ${dayText(line.expiryDate)}` : ''].join('')}</small>
              {line.sellingPrice !== null && <small>{t('sells at {price}', { price: rupees(line.sellingPrice) })}</small>}
            </span>
            <span>{rupees(line.total, true)}</span>
          </div>
        ))}
      </div>
      <dl className="sums">
        <div className="sum-row"><dt>{t('Before GST')}</dt><dd>{rupees(purchase.taxable, true)}</dd></div>
        <div className="sum-row"><dt>GST</dt><dd>{rupees(purchase.tax, true)}</dd></div>
        {purchase.discount > 0 && <div className="sum-row"><dt>{t('Discount')}</dt><dd>−{rupees(purchase.discount, true)}</dd></div>}
        <div className="sum-row"><dt><strong>{t('Total')}</strong></dt><dd><strong>{rupees(purchase.total, true)}</strong></dd></div>
        <div className="sum-row"><dt>{t('Paid now')}{purchase.paymentMethod ? ` (${t(SUPPLIER_METHOD_NAMES[purchase.paymentMethod] ?? purchase.paymentMethod)})` : ''}</dt><dd>{rupees(purchase.paidNow, true)}</dd></div>
        <div className="sum-row"><dt>{t('Went on the account')}</dt><dd>{rupees(purchase.total - purchase.paidNow, true)}</dd></div>
      </dl>
      {/* 900 pixels on the long side: a bill stays readable and the picture stays under the size the shop's data accepts. */}
      <PhotoField session={session} ownerKind="purchase" ownerId={purchase.id} label={t('Photo of the supplier’s bill')} longSide={900} />
      {(data.value?.returns.length ?? 0) > 0 && (
        <section>
          <h2>{t('Goods sent back')}</h2>
          <div className="list">
            {data.value?.returns.map((back) => (
              <div key={back.id} className={`row plain${back.status === 'cancelled' ? ' off' : ''}`}>
                <span>
                  <strong>{back.number}</strong>
                  <small>{[dayText(back.returnDate), t(back.reason), back.settlement === 'refund' ? t('Money back') : t('Taken off what is owed'), back.status === 'cancelled' ? t('Cancelled') : ''].filter(Boolean).join(' · ')}</small>
                  {senior && back.status !== 'cancelled' && <button type="button" className="quiet" onClick={() => setUndo(back)}>{t('Cancel this return')}</button>}
                </span>
                <span>{rupees(back.total, true)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {!cancelled && <button type="button" onClick={() => setSheet('return')}>{t('Send goods back')}</button>}
      {!cancelled && senior && <button type="button" className="danger" onClick={() => setSheet('cancel')}>{t('Cancel this purchase')}</button>}
      {sheet === 'return' && <ReturnSheet session={session} purchase={purchase} onClose={() => setSheet('none')} />}
      {sheet === 'cancel' && <ReasonSheet title={t('Cancel this purchase')} warning={t('The stock goes out again and the bill comes off what the shop owes. Use this only for a purchase entered by mistake.')} onClose={() => setSheet('none')} onDone={(reason) => cancelPurchase(shop.ctx, actor, purchase.id, reason)} />}
      {undo && <ReasonSheet title={t('Cancel this return')} warning={t('The goods come back into stock and {amount} goes back on the account.', { amount: rupees(undo.total, true) })} onClose={() => setUndo(null)} onDone={(reason) => cancelSupplierReturn(shop.ctx, actor, undo.id, reason)} />}
    </Screen>
  )
}

function ReturnSheet({ session, purchase, onClose }: { session: Session; purchase: Purchase; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [reason, setReason] = useState<string>(SUPPLIER_RETURN_REASONS[0])
  const [settlement, setSettlement] = useState<'credit' | 'refund'>('credit')
  const [refundMethod, setRefundMethod] = useState('cash')
  const [notes, setNotes] = useState('')
  const { busy, error, run } = useAction()
  const lines = useLoad(() => supplierReturnableLines(shop.ctx, purchase.id), [shop, purchase.id])

  const chosen = (lines.value ?? []).map((line) => ({ line, quantity: toNumber(amounts[line.productId] ?? '') })).filter((c) => c.quantity > 0)
  const total = chosen.reduce((sum, c) => sum + purchaseLineMoney(c.quantity, c.line.cost, c.line.gstRate).total, 0)

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveSupplierReturn(shop.ctx, actor, {
        supplierId: purchase.supplierId, purchaseId: purchase.id, reason, notes: notes || null, settlement, refundMethod: settlement === 'refund' ? refundMethod : null,
        lines: chosen.map((c) => ({ productId: c.line.productId, quantity: c.quantity })),
      })
      onClose()
    })
  }

  return (
    <Sheet title={t('Send goods back')} onClose={onClose}>
      <Problem text={lines.error} />
      <form onSubmit={submit}>
        {(lines.value ?? []).map((line) => (
          <NumberInput key={line.productId} label={`${line.name} · ${t('up to {max}', { max: `${qty(line.canReturn)} ${line.unit}` })}`} value={amounts[line.productId] ?? ''} onChange={(text) => setAmounts((now) => ({ ...now, [line.productId]: text }))} placeholder="0" />
        ))}
        <label>{t('Why are they going back?')}
          <select value={reason} onChange={(e) => setReason(e.target.value)}>{SUPPLIER_RETURN_REASONS.map((r) => <option key={r} value={r}>{t(r)}</option>)}</select>
        </label>
        <div className="choice" role="group" aria-label={t('How is it settled?')}>
          <button type="button" className={settlement === 'credit' ? 'on' : ''} aria-pressed={settlement === 'credit'} onClick={() => setSettlement('credit')}>{t('Taken off what is owed')}</button>
          <button type="button" className={settlement === 'refund' ? 'on' : ''} aria-pressed={settlement === 'refund'} onClick={() => setSettlement('refund')}>{t('Money back')}</button>
        </div>
        {settlement === 'refund' && (
          <div className="choice small" role="group" aria-label={t('How did the money come back?')}>
            {SUPPLIER_REFUND_METHODS.map((m) => <button key={m} type="button" className={refundMethod === m ? 'on' : ''} aria-pressed={refundMethod === m} onClick={() => setRefundMethod(m)}>{t(SUPPLIER_METHOD_NAMES[m])}</button>)}
          </div>
        )}
        <label>{t('Note (optional)')}<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <p className="tile"><span>{t('Value of the goods, with GST')}</span><strong>{rupees(total, true)}</strong></p>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || chosen.length === 0}>{busy ? t('Please wait…') : t('Save the return')}</button>
      </form>
    </Sheet>
  )
}
