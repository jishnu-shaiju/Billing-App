import { useState, type FormEvent } from 'react'
import {
  createReturnWithoutBill, createSalesReturn, getBill, getReturn, listBills, listProducts, listSalesReturns, localDay, returnableLines, returnTotals, ShopError, valueOfReturn,
  type Product, type RefundMethod, type SalesReturn,
} from '@shop/data'
import { can } from '../can'
import { useLang } from '../lang'
import { NumberInput, Problem, qty, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../ui'
import type { Session } from './Main'

export const REFUND_NAMES: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', account: "Customer's account", exchange: 'Exchange' }

type View = { at: 'start' } | { at: 'bill'; id: string } | { at: 'past' } | { at: 'note'; id: string; from: 'past' | 'saved' } | { at: 'nobill' }

/** Items a customer brings back: find the bill, tick what came back, choose how the money goes back. */
export function Returns({ session, onBack, billId }: { session: Session; onBack: () => void; billId?: string }) {
  const [view, setView] = useState<View>(billId ? { at: 'bill', id: billId } : { at: 'start' })
  const home = () => (billId ? onBack() : setView({ at: 'start' }))

  if (view.at === 'bill') return <ReturnForm session={session} billId={view.id} onClose={home} onSaved={(note) => setView({ at: 'note', id: note.id, from: 'saved' })} />
  if (view.at === 'note') return <CreditNote session={session} id={view.id} saved={view.from === 'saved'} onClose={() => (view.from === 'saved' ? home() : setView({ at: 'past' }))} />
  if (view.at === 'past') return <PastReturns session={session} onBack={() => setView({ at: 'start' })} onOpen={(id) => setView({ at: 'note', id, from: 'past' })} />
  if (view.at === 'nobill') return <WithoutBill session={session} onClose={home} onSaved={(note) => setView({ at: 'note', id: note.id, from: 'saved' })} />
  return <FindBill session={session} onBack={onBack} go={setView} />
}

function FindBill({ session, onBack, go }: { session: Session; onBack: () => void; go: (view: View) => void }) {
  const { t } = useLang()
  const { shop } = session
  const [number, setNumber] = useState('')
  const list = useLoad(async () => {
    const today = localDay(shop.ctx.now())
    const typed = number.trim()
    const bills = await listBills(shop.ctx, typed ? { number: typed, limit: 50 } : { from: today, to: today, limit: 200 })
    return { bills: bills.filter((bill) => bill.status !== 'cancelled'), typed: typed !== '' }
  }, [shop, number])

  return (
    <Screen title={t('Returns')} onBack={onBack} action={<button type="button" className="chip" onClick={() => go({ at: 'past' })}>{t('Past returns')}</button>}>
      <div className="find">
        <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder={t('Bill number')} aria-label={t('Bill number')} autoCapitalize="characters" autoCorrect="off" />
      </div>
      <p className="hint">{list.value?.typed ? t('Choose the bill the items were sold on.') : t("Type the bill number, or choose one of today's bills.")}</p>
      <Problem text={list.error} />
      <div className="list">
        {(list.value?.bills ?? []).map((bill) => (
          <button key={bill.id} type="button" className="row" onClick={() => go({ at: 'bill', id: bill.id })}>
            <span><strong>{bill.number}</strong><small>{shortTime(bill.billDate, list.value?.typed)} · {bill.customerName ?? t('Walk-in')}</small></span>
            <span className="right">{rupees(bill.total, true)}</span>
          </button>
        ))}
        {list.value && list.value.bills.length === 0 && <p className="hint center">{t('No bills.')}</p>}
      </div>
      <button type="button" className="quiet" onClick={() => go({ at: 'nobill' })}>{t('Return without a bill')}</button>
    </Screen>
  )
}

/** The Manager's username and password, asked when the person signed in may not do it alone. */
function Approval({ username, password, onUsername, onPassword }: { username: string; password: string; onUsername: (text: string) => void; onPassword: (text: string) => void }) {
  const { t } = useLang()
  return (
    <>
      <p className="hint">{t('A Manager must approve.')}</p>
      <label>{t('Manager’s username')}<input value={username} onChange={(e) => onUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
      <label>{t('Manager’s password')}<input type="password" value={password} onChange={(e) => onPassword(e.target.value)} required /></label>
    </>
  )
}

function MethodChoice({ method, onChange, account }: { method: RefundMethod; onChange: (method: RefundMethod) => void; account: boolean }) {
  const { t } = useLang()
  const methods: RefundMethod[] = account ? ['cash', 'upi', 'card', 'account'] : ['cash', 'upi', 'card']
  return (
    <div className="choice" role="group" aria-label={t('How does the money go back?')}>
      {methods.map((m) => <button key={m} type="button" className={method === m ? 'on' : ''} aria-pressed={method === m} onClick={() => onChange(m)}>{t(REFUND_NAMES[m])}</button>)}
    </div>
  )
}

function ReturnForm({ session, billId, onClose, onSaved }: { session: Session; billId: string; onClose: () => void; onSaved: (note: SalesReturn) => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const allowed = can(user, 'returns')
  const [picked, setPicked] = useState<Record<string, { quantity: string; damaged: boolean }>>({})
  const [method, setMethod] = useState<RefundMethod>('cash')
  const [reason, setReason] = useState('')
  const [reference, setReference] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, run } = useAction()
  const data = useLoad(async () => {
    const bill = await getBill(shop.ctx, billId)
    if (!bill) throw new ShopError('This bill no longer exists.')
    return { bill, lines: await returnableLines(shop.ctx, billId) }
  }, [shop, billId])

  const chosen = Object.entries(picked).map(([invoiceItemId, line]) => ({ invoiceItemId, quantity: toNumber(line.quantity), damaged: line.damaged })).filter((line) => line.quantity > 0)
  // What the ticked items are worth, asked again whenever a tick or a quantity changes.
  const value = useLoad(async () => (chosen.length > 0 ? valueOfReturn(shop.ctx, billId, chosen) : null), [shop, billId, JSON.stringify(chosen)])

  const bill = data.value?.bill
  if (!bill) return <Screen title={t('Return items')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : ''}</p></Screen>
  const cancelled = bill.status === 'cancelled'
  const lines = data.value?.lines ?? []
  const nothingLeft = lines.every((line) => line.returnable <= 0)

  function tick(id: string, returnable: number, on: boolean) {
    setPicked((now) => {
      const next = { ...now }
      if (on) next[id] = { quantity: String(returnable), damaged: false }
      else delete next[id]
      return next
    })
  }
  const change = (id: string, patch: Partial<{ quantity: string; damaged: boolean }>) => setPicked((now) => ({ ...now, [id]: { ...now[id], ...patch } }))

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (chosen.length === 0) throw new ShopError('Enter a quantity to return for at least one item.')
      const approvedById = allowed ? null : (await shop.users.approve(username, password, `return ${bill!.number}`)).id
      onSaved(await createSalesReturn(shop.ctx, actor, { invoiceId: billId, lines: chosen, refundMethod: method, reason, reference, approvedById }))
    })
  }

  return (
    <Screen title={t('Return items')} onBack={onClose}>
      <div className="tile">
        <span>{bill.number} · {shortTime(bill.billDate)}</span>
        <strong>{rupees(bill.total, true)}</strong>
        <small>{bill.customerName ?? t('Walk-in')}</small>
      </div>
      {cancelled && <p className="warn">{t('This bill is cancelled. Nothing can be returned on it.')}</p>}
      {!cancelled && nothingLeft && <p className="warn">{t('Everything on this bill was already returned.')}</p>}
      {!cancelled && !nothingLeft && (
        <form onSubmit={submit}>
          <p className="hint">{t('Tick what came back.')}</p>
          <div className="list">
            {lines.map((line) => {
              const mine = picked[line.invoiceItemId]
              const left = `${qty(line.returnable)}${line.unit ? ` ${line.unit}` : ''}`
              return (
                <div key={line.invoiceItemId} className="row plain">
                  {line.returnable <= 0
                    ? <span><strong>{line.name}</strong><small>{t('Returned')}</small></span>
                    : (
                      <span>
                        <label className="check"><input type="checkbox" checked={!!mine} onChange={(e) => tick(line.invoiceItemId, line.returnable, e.target.checked)} /><span>{line.name}</span></label>
                        <small>{t('{left} can come back', { left })} · {rupees(line.unitRefund, true)}{line.returned > 0 ? ` · ${t('{count} returned before', { count: qty(line.returned) })}` : ''}</small>
                        {mine && (
                          <div className="pair">
                            <NumberInput label={t('Quantity of {name}', { name: line.name })} value={mine.quantity} onChange={(v) => change(line.invoiceItemId, { quantity: v })} />
                            <label className="check"><input type="checkbox" checked={mine.damaged} onChange={(e) => change(line.invoiceItemId, { damaged: e.target.checked })} aria-label={t('{name} is damaged', { name: line.name })} /><span>{t('Damaged')}</span></label>
                          </div>
                        )}
                      </span>
                    )}
                </div>
              )
            })}
          </div>
          {chosen.some((line) => line.damaged) && <p className="hint">{t('Damaged items are written off. They do not go back into stock.')}</p>}
          <Problem text={chosen.length > 0 ? value.error : ''} />
          {value.value && chosen.length > 0 && !value.error && (
            <dl className="sums">
              <dt>{t('Value of the return')}</dt><dd>{rupees(value.value.total, true)}</dd>
              {value.value.dueAdjusted > 0 && <><dt>{t('Taken off what is unpaid on this bill')}</dt><dd>−{rupees(value.value.dueAdjusted, true)}</dd></>}
              <dt>{t('To give back')}</dt><dd><strong>{rupees(value.value.refund, true)}</strong></dd>
            </dl>
          )}
          {(value.value?.refund ?? 1) > 0 && (
            <>
              <MethodChoice method={method} onChange={setMethod} account={!!bill.customerId} />
              {method === 'account' && <p className="hint">{t('The amount comes off what the customer owes. Anything more stays as credit for later bills.')}</p>}
              {(method === 'upi' || method === 'card') && <label>{t('Reference (optional)')}<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
            </>
          )}
          <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></label>
          {!allowed && <Approval username={username} password={password} onUsername={setUsername} onPassword={setPassword} />}
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy || chosen.length === 0}>{busy ? t('Please wait…') : t('Save the return')}</button>
        </form>
      )}
    </Screen>
  )
}

/** One credit note. Right after saving it says what to hand back. */
function CreditNote({ session, id, saved, onClose }: { session: Session; id: string; saved: boolean; onClose: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const data = useLoad(() => getReturn(shop.ctx, id), [shop, id])
  const note = data.value
  if (!note) return <Screen title={t('Credit note')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : ''}</p></Screen>
  const handed = note.refundMethod === 'cash' || note.refundMethod === 'upi' || note.refundMethod === 'card'

  return (
    <Screen title={t('Credit note')} onBack={onClose}>
      {saved && <p role="status" className="hint">{t('Return saved')}</p>}
      <div className="tile">
        <span>{note.number}</span>
        <strong>{rupees(note.total, true)}</strong>
        <small>{shortTime(note.returnDate)} · {note.invoiceNumber ? t('Bill {number}', { number: note.invoiceNumber }) : t('Without a bill')} · {note.customerName ?? t('Walk-in')}</small>
      </div>
      {saved && note.refund > 0 && handed && <p className="warn">{t('Give back {amount} by {method}.', { amount: rupees(note.refund, true), method: t(REFUND_NAMES[note.refundMethod] ?? note.refundMethod) })}</p>}
      {saved && note.refund > 0 && note.refundMethod === 'account' && <p className="hint">{t("{amount} is kept on the customer's account.", { amount: rupees(note.refund, true) })}</p>}
      <div className="list">
        {note.lines.map((line) => (
          <div key={line.id} className="row plain">
            <span><strong>{line.name}</strong><small>{qty(line.quantity)}{line.unit ? ` ${line.unit}` : ''}{line.gstRate > 0 ? ` · GST ${line.gstRate}%` : ''}{line.damaged ? ` · ${t('Damaged')}` : ''}</small></span>
            <span>{rupees(line.total, true)}</span>
          </div>
        ))}
      </div>
      <dl className="sums">
        {note.tax > 0 && <><dt>{t('GST in the total')}</dt><dd>{rupees(note.tax, true)}</dd></>}
        {note.roundOff !== 0 && <><dt>{t('Round off')}</dt><dd>{rupees(note.roundOff, true)}</dd></>}
        <dt>{t('Total')}</dt><dd><strong>{rupees(note.total, true)}</strong></dd>
        {note.dueAdjusted > 0 && <><dt>{t('Taken off what is unpaid on this bill')}</dt><dd>{rupees(note.dueAdjusted, true)}</dd></>}
        {note.exchange > 0 && <><dt>{t('Used on bill {number}', { number: note.exchangeInvoiceNumber ?? '' })}</dt><dd>{rupees(note.exchange, true)}</dd></>}
        {note.refund > 0 && <><dt>{t(REFUND_NAMES[note.refundMethod] ?? note.refundMethod)}{note.reference ? ` (${note.reference})` : ''}</dt><dd>{rupees(note.refund, true)}</dd></>}
      </dl>
      {note.reason && <p className="hint">{t('Reason')}: {note.reason}</p>}
      {note.userName && <p className="hint">{note.userName}</p>}
      {saved && <button type="button" className="primary" onClick={onClose}>{t('Done')}</button>}
    </Screen>
  )
}

function PastReturns({ session, onBack, onOpen }: { session: Session; onBack: () => void; onOpen: (id: string) => void }) {
  const { t } = useLang()
  const { shop } = session
  const [day, setDay] = useState(() => localDay(shop.ctx.now()))
  const list = useLoad(async () => {
    const [returns, totals] = await Promise.all([listSalesReturns(shop.ctx, { from: day, to: day, limit: 500 }), returnTotals(shop.ctx, day, day)])
    return { returns, totals }
  }, [shop, day])

  return (
    <Screen title={t('Past returns')} onBack={onBack}>
      <div className="find">
        <input type="date" value={day} max={localDay(shop.ctx.now())} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={t('Day')} />
      </div>
      {list.value && (
        <p className="tile">{t('{count} returns', { count: list.value.totals.count })} · <strong>{rupees(list.value.totals.value, true)}</strong>
          <small>{Object.entries(list.value.totals.byMethod).map(([method, amount]) => `${t(REFUND_NAMES[method] ?? method)} ${rupees(amount)}`).join(' · ')}</small>
        </p>
      )}
      <Problem text={list.error} />
      <div className="list">
        {(list.value?.returns ?? []).map((note) => (
          <button key={note.id} type="button" className="row" onClick={() => onOpen(note.id)}>
            <span><strong>{note.number}</strong><small>{shortTime(note.returnDate, false)} · {note.invoiceNumber ?? t('Without a bill')} · {note.customerName ?? t('Walk-in')}</small></span>
            <span className="right">{rupees(note.total, true)}<small>{t(REFUND_NAMES[note.refundMethod] ?? note.refundMethod)}</small></span>
          </button>
        ))}
        {list.value && list.value.returns.length === 0 && <p className="hint center">{t('No returns.')}</p>}
      </div>
    </Screen>
  )
}

interface LooseLine { product: Product; quantity: string; price: string; damaged: boolean }

/** The customer lost the receipt: items are taken back at today's price or less, with a reason, by a Manager. */
function WithoutBill({ session, onClose, onSaved }: { session: Session; onClose: () => void; onSaved: (note: SalesReturn) => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const manager = user.role !== 'Cashier'
  const [lines, setLines] = useState<LooseLine[]>([])
  const [adding, setAdding] = useState(false)
  const [method, setMethod] = useState<RefundMethod>('cash')
  const [reason, setReason] = useState('')
  const [reference, setReference] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, run } = useAction()
  const total = lines.reduce((sum, line) => sum + Math.round(toNumber(line.quantity) * toNumber(line.price) * 100) / 100, 0)
  const change = (index: number, patch: Partial<LooseLine>) => setLines((now) => now.map((line, i) => (i === index ? { ...line, ...patch } : line)))

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (lines.length === 0) throw new ShopError('Add the items that came back.')
      if (!reason.trim()) throw new ShopError('Write why the items are taken back without a bill.')
      const approvedById = manager ? null : (await shop.users.approve(username, password, 'return without a bill')).id
      onSaved(await createReturnWithoutBill(shop.ctx, actor, {
        lines: lines.map((line) => ({ productId: line.product.id, quantity: toNumber(line.quantity), unitPrice: toNumber(line.price), damaged: line.damaged })), refundMethod: method, reason, reference, approvedById,
      }))
    })
  }

  return (
    <Screen title={t('Return without a bill')} onBack={onClose}>
      <p className="hint">{t("Items are taken back at today's price or less.")}</p>
      <form onSubmit={submit}>
        <div className="list">
          {lines.map((line, index) => (
            <div key={line.product.id} className="row plain">
              <span>
                <strong>{line.product.name}</strong>
                <div className="pair">
                  <NumberInput label={t('Quantity of {name}', { name: line.product.name })} value={line.quantity} onChange={(v) => change(index, { quantity: v })} />
                  <NumberInput label={t('Price paid back for one')} value={line.price} onChange={(v) => change(index, { price: v })} />
                </div>
                <div className="pair">
                  <label className="check"><input type="checkbox" checked={line.damaged} onChange={(e) => change(index, { damaged: e.target.checked })} aria-label={t('{name} is damaged', { name: line.product.name })} /><span>{t('Damaged')}</span></label>
                  <button type="button" className="quiet" onClick={() => setLines((now) => now.filter((_, i) => i !== index))}>{t('Remove')}</button>
                </div>
              </span>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => setAdding(true)}>{t('Add an item')}</button>
        {lines.length > 0 && <dl className="sums"><dt>{t('To give back')}</dt><dd><strong>{rupees(total, true)}</strong></dd></dl>}
        <MethodChoice method={method} onChange={setMethod} account={false} />
        {(method === 'upi' || method === 'card') && <label>{t('Reference (optional)')}<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
        <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required /></label>
        {!manager && <Approval username={username} password={password} onUsername={setUsername} onPassword={setPassword} />}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || lines.length === 0}>{busy ? t('Please wait…') : t('Save the return')}</button>
      </form>
      {adding && (
        <ProductPicker session={session} taken={lines.map((line) => line.product.id)} onClose={() => setAdding(false)}
          onPick={(product) => { setLines((now) => [...now, { product, quantity: '1', price: String(product.sellingPrice), damaged: false }]); setAdding(false) }} />
      )}
    </Screen>
  )
}

function ProductPicker({ session, taken, onPick, onClose }: { session: Session; taken: string[]; onPick: (product: Product) => void; onClose: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [search, setSearch] = useState('')
  const list = useLoad(() => listProducts(shop.ctx, { search, includeInactive: true, limit: 30 }), [shop, search])
  return (
    <Sheet title={t('Add an item')} onClose={onClose}>
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or code')} aria-label={t('Find a product')} autoCapitalize="none" autoCorrect="off" autoFocus />
      </div>
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).filter((product) => !taken.includes(product.id)).map((product) => (
          <button key={product.id} type="button" className="row" onClick={() => onPick(product)}>
            <span><strong>{product.name}</strong></span>
            <span className="right">{rupees(product.sellingPrice, true)}</span>
          </button>
        ))}
      </div>
    </Sheet>
  )
}
