import { useState, type FormEvent } from 'react'
import { costChange } from '@shop/core/priceChange'
import {
  cancelSupplierPayment, createSupplier, deleteSupplier, getSupplier, listPurchases, listSuppliers, paySupplier, supplierLedger, supplierOpenPurchases, supplierProducts, suppliersDue, supplierTotals, updateSupplier,
  SUPPLIER_PAYMENT_METHODS,
  type Supplier, type SupplierDueRow, type SupplierLedgerEntry,
} from '@shop/data'
import { can, isSeniorUser } from '../can'
import { useLang } from '../lang'
import { Group, NumberInput, Problem, qty, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../ui'
import type { Session } from './Main'

export const SUPPLIER_METHOD_NAMES: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card' }
export const SUPPLIER_LEDGER_NAMES: Record<string, string> = { opening: 'Owed from before', purchase: 'Purchase', payment: 'Paid', return: 'Goods sent back' }

/** 29 Dec 2026 from 2026-12-29. */
export function dayText(day: string | null): string {
  if (!day) return ''
  const date = new Date(`${day.slice(0, 10)}T00:00:00`)
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

type Translate = ReturnType<typeof useLang>['t']

/** When the oldest unpaid bill falls due, in a few words. */
function dueText(t: Translate, due: SupplierDueRow | undefined): string {
  if (!due) return ''
  if (due.oldest === 'opening') return t('Owed from before')
  if (due.days === null) return t('Oldest bill: {date}', { date: dayText(due.oldest) })
  if (due.days < 0) return t('{days} days late', { days: -due.days })
  if (due.days === 0) return t('Due today')
  return t('Due in {days} days', { days: due.days })
}

/** Suppliers and what the shop owes them. */
export function Suppliers({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [search, setSearch] = useState('')
  const [owing, setOwing] = useState(false)
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const allowed = can(user, 'suppliers')
  const data = useLoad(async () => {
    if (!allowed) return null
    const [totals, due, list] = await Promise.all([supplierTotals(shop.ctx), suppliersDue(shop.ctx), listSuppliers(shop.ctx, { search, owing, sort: owing ? 'owed' : 'name', includeInactive: true, limit: 300 })])
    return { totals, due: new Map(due.map((d) => [d.supplierId, d])), list }
  }, [shop, search, owing, open, allowed])

  if (!allowed) return <Screen title={t('Suppliers')} onBack={onBack}><p className="warn">{t('You are not allowed to open this. Ask the owner.')}</p></Screen>
  if (open === 'new') return <SupplierEdit session={session} supplier={null} onClose={() => setOpen(null)} />
  if (open) return <SupplierView session={session} id={open} onClose={() => setOpen(null)} />

  const totals = data.value?.totals
  return (
    <Screen title={t('Suppliers')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setOpen('new')}>{t('Add')}</button>}>
      {totals && (
        <div className="tiles">
          <div className="tile"><span>{t('The shop owes')}</span><strong>{rupees(totals.owed)}</strong><small>{t('{count} suppliers', { count: totals.owing })}</small></div>
          <div className={`tile ${totals.overdueCount > 0 ? 'warn-tile' : ''}`}><span>{t('Late')}</span><strong>{rupees(totals.overdue)}</strong><small>{t('Due this week: {amount}', { amount: rupees(totals.dueThisWeek) })}</small></div>
        </div>
      )}
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or phone')} aria-label={t('Find a supplier')} />
        <label className="check"><input type="checkbox" checked={owing} onChange={(e) => setOwing(e.target.checked)} /><span>{t('Owed only')}</span></label>
      </div>
      <Problem text={data.error} />
      <div className="list">
        {(data.value?.list ?? []).map((supplier) => {
          const due = data.value?.due.get(supplier.id)
          return (
            <button key={supplier.id} type="button" className={`row${supplier.active ? '' : ' off'}`} onClick={() => setOpen(supplier.id)}>
              <span><strong>{supplier.name}</strong><small>{[supplier.contactPerson, supplier.phone, dueText(t, due)].filter(Boolean).join(' · ')}</small></span>
              {supplier.balance > 0 && <span className="owes">{rupees(supplier.balance)}</span>}
              {supplier.balance < 0 && <span className="hint">{t('owes the shop {amount}', { amount: rupees(-supplier.balance) })}</span>}
            </button>
          )
        })}
        {data.value && data.value.list.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
      </div>
    </Screen>
  )
}

function SupplierView({ session, id, onClose }: { session: Session; id: string; onClose: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [paying, setPaying] = useState(false)
  const [editing, setEditing] = useState(false)
  const [undo, setUndo] = useState<SupplierLedgerEntry | null>(null)
  const data = useLoad(async () => {
    const [supplier, ledger, open, purchases, products, due] = await Promise.all([
      getSupplier(shop.ctx, id), supplierLedger(shop.ctx, id, 100), supplierOpenPurchases(shop.ctx, id), listPurchases(shop.ctx, { supplierId: id, limit: 20 }), supplierProducts(shop.ctx, id, 30), suppliersDue(shop.ctx),
    ])
    return { supplier, ledger, open, purchases, products, due: due.find((d) => d.supplierId === id) }
  }, [shop, id, paying, editing, undo])
  const supplier = data.value?.supplier

  if (editing && supplier) return <SupplierEdit session={session} supplier={supplier} onClose={() => setEditing(false)} onRemoved={onClose} />
  if (!supplier) return <Screen title={t('Supplier')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : t('This supplier no longer exists.')}</p></Screen>

  const late = data.value?.due?.state === 'late'
  return (
    <Screen title={supplier.name} onBack={onClose} action={<button type="button" className="chip" onClick={() => setEditing(true)}>{t('Change')}</button>}>
      <div className={`tile ${late ? 'warn-tile' : ''}`}>
        <span>{supplier.balance >= 0 ? t('The shop owes') : t('Owes the shop')}</span>
        <strong>{rupees(Math.abs(supplier.balance), true)}</strong>
        <small>{[supplier.contactPerson, supplier.phone, supplier.paymentDays > 0 ? t('{days} days to pay', { days: supplier.paymentDays }) : '', dueText(t, data.value?.due)].filter(Boolean).join(' · ')}</small>
        {supplier.gstin && <small>GST {supplier.gstin}</small>}
      </div>
      {supplier.balance > 0 && <button type="button" className="primary" onClick={() => setPaying(true)}>{t('Pay the supplier')}</button>}
      {(data.value?.open.length ?? 0) > 0 && (
        <section>
          <h2>{t('Unpaid bills, oldest first')}</h2>
          <div className="list">{data.value?.open.map((bill, index) => (
            <div key={bill.purchaseId ?? `open-${index}`} className="row plain">
              <span><strong>{bill.purchaseId ? (bill.billNumber ?? t('Purchase')) : t('Owed from before')}</strong><small>{dayText(bill.date)}</small></span>
              <span className="owes">{rupees(bill.due, true)}</span>
            </div>
          ))}</div>
        </section>
      )}
      <section>
        <h2>{t('Purchases')}</h2>
        <div className="list">
          {(data.value?.purchases ?? []).map((purchase) => (
            <div key={purchase.id} className={`row plain${purchase.status === 'cancelled' ? ' off' : ''}`}>
              <span><strong>{purchase.billNumber ?? t('No bill number')}</strong><small>{dayText(purchase.receivedDate)}{purchase.status === 'cancelled' ? ` · ${t('Cancelled')}` : ''}</small></span>
              <span>{rupees(purchase.total, true)}</span>
            </div>
          ))}
          {data.value && data.value.purchases.length === 0 && <p className="hint">{t('No purchases yet.')}</p>}
        </div>
      </section>
      <section>
        <h2>{t('Account')}</h2>
        <div className="list">
          {(data.value?.ledger ?? []).map((row) => {
            const mayUndo = isSeniorUser(user) && row.kind === 'payment' && row.amount < 0 && !row.purchaseId && !!row.paymentId && !row.paymentCancelled
            return (
              <div key={row.id} className="row plain">
                <span>
                  <strong>{t(row.kind === 'payment' && row.amount > 0 ? 'Money back' : SUPPLIER_LEDGER_NAMES[row.kind] ?? row.kind)}{row.billNumber ? ` ${row.billNumber}` : ''}</strong>
                  <small>{shortTime(row.at)}{row.method ? ` · ${t(SUPPLIER_METHOD_NAMES[row.method] ?? row.method)}` : ''}{row.reference && row.reference !== row.billNumber ? ` · ${row.reference}` : ''}{row.note ? ` · ${row.note}` : ''}{row.paymentCancelled ? ` · ${t('Cancelled')}` : ''}</small>
                  {mayUndo && <button type="button" className="quiet" onClick={() => setUndo(row)}>{t('Cancel this payment')}</button>}
                </span>
                <span className="right"><span className={row.amount > 0 ? 'owes' : 'paid'}>{row.amount > 0 ? '+' : '−'}{rupees(Math.abs(row.amount), true)}</span><small>{rupees(row.balance, true)}</small></span>
              </div>
            )
          })}
          {data.value && data.value.ledger.length === 0 && <p className="hint">{t('Nothing on the account yet.')}</p>}
        </div>
      </section>
      {(data.value?.products.length ?? 0) > 0 && (
        <section>
          <h2>{t('Products bought from them')}</h2>
          <div className="list">
            {data.value?.products.map((product) => {
              const change = costChange(product.previousCost, product.lastCost)
              return (
                <div key={product.productId} className="row plain">
                  <span><strong>{product.name}</strong><small>{dayText(product.lastDate)} · {t('in stock {stock}', { stock: `${qty(product.stock)} ${product.unit}` })}</small></span>
                  <span className="right"><span>{rupees(product.lastCost, true)}</span>{change && <small className={change.pct > 0 ? 'owes' : 'paid'}>{change.pct > 0 ? '▲' : '▼'} {Math.abs(change.pct)}%</small>}</span>
                </div>
              )
            })}
          </div>
        </section>
      )}
      {paying && <PaySheet session={session} supplier={supplier} onClose={() => setPaying(false)} />}
      {undo && undo.paymentId && <ReasonSheet title={t('Cancel this payment')} warning={t('{amount} goes back on what the shop owes {name}.', { amount: rupees(-undo.amount, true), name: supplier.name })} onClose={() => setUndo(null)} onDone={(reason) => cancelSupplierPayment(shop.ctx, session.actor, undo.paymentId as string, reason).then(() => undefined)} />}
    </Screen>
  )
}

/** Asks why, then does something that cannot be done twice (cancelling a payment, a purchase, a return). */
export function ReasonSheet({ title, warning, onClose, onDone }: { title: string; warning: string; onClose: () => void; onDone: (reason: string) => Promise<void> }) {
  const { t } = useLang()
  const [reason, setReason] = useState('')
  const { busy, error, run } = useAction()
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await onDone(reason)
      onClose()
    })
  }
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="warn">{warning}</p>
      <form onSubmit={submit}>
        <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus /></label>
        <Problem text={error} />
        <button className="danger" type="submit" disabled={busy}>{busy ? t('Please wait…') : title}</button>
      </form>
    </Sheet>
  )
}

function PaySheet({ session, supplier, onClose }: { session: Session; supplier: Supplier; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [amount, setAmount] = useState(String(supplier.balance))
  const [method, setMethod] = useState('cash')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await paySupplier(shop.ctx, actor, supplier.id, { amount: toNumber(amount), method, reference: reference || null, note: note || null })
      onClose()
    })
  }

  return (
    <Sheet title={t('Pay the supplier')} onClose={onClose}>
      <p>{supplier.name} · {t('the shop owes {amount}', { amount: rupees(supplier.balance, true) })}</p>
      <form onSubmit={submit}>
        <NumberInput label={t('Amount (₹)')} value={amount} onChange={setAmount} autoFocus />
        <div className="choice" role="group" aria-label={t('How is it paid?')}>
          {SUPPLIER_PAYMENT_METHODS.map((m) => <button key={m} type="button" className={method === m ? 'on' : ''} aria-pressed={method === m} onClick={() => setMethod(m)}>{t(SUPPLIER_METHOD_NAMES[m])}</button>)}
        </div>
        {method !== 'cash' && <label>{t('Reference (optional)')}<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
        <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

/** Add or change a supplier. Also opened from the purchase screen for a supplier who is not in the list yet. */
export function SupplierEdit({ session, supplier, onClose, onRemoved, onSaved }: { session: Session; supplier: Supplier | null; onClose: () => void; onRemoved?: () => void; onSaved?: (id: string) => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [name, setName] = useState(supplier?.name ?? '')
  const [contactPerson, setContactPerson] = useState(supplier?.contactPerson ?? '')
  const [phone, setPhone] = useState(supplier?.phone ?? '')
  const [address, setAddress] = useState(supplier?.address ?? '')
  const [gstin, setGstin] = useState(supplier?.gstin ?? '')
  const [paymentDays, setPaymentDays] = useState(supplier?.paymentDays ? String(supplier.paymentDays) : '')
  const [opening, setOpening] = useState('')
  const [active, setActive] = useState(supplier?.active ?? true)
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const input = { name, contactPerson, phone, address, gstin, paymentDays: toNumber(paymentDays) }
      if (supplier) {
        await updateSupplier(shop.ctx, actor, supplier.id, { ...input, active })
        onSaved?.(supplier.id)
      } else {
        // Not written as onSaved?.(await …): without onSaved that would skip saving altogether.
        const id = await createSupplier(shop.ctx, actor, { ...input, openingBalance: toNumber(opening) })
        onSaved?.(id)
      }
      onClose()
    })
  }

  function remove() {
    if (!supplier || !window.confirm(t('Remove this supplier from the list? Their past purchases stay.'))) return
    void run(async () => {
      await deleteSupplier(shop.ctx, actor, supplier.id)
      ;(onRemoved ?? onClose)()
    })
  }

  return (
    <Screen title={supplier ? t('Change supplier') : t('New supplier')} onBack={onClose}>
      <form onSubmit={submit}>
        <Group title={t('Name and phone')}>
          <label>{t('Name')}<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <label>{t('Person to talk to')}<input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} /></label>
          <label>{t('Phone')}<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
        </Group>
        <Group title={t('Address and GST')}>
          <label>{t('Address')}<textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} /></label>
          <label>{t('GST number (optional)')}<input value={gstin} onChange={(e) => setGstin(e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>
        </Group>
        <Group title={t('Buying and paying')}>
          <NumberInput label={t('Days to pay a bill (0 = not agreed)')} value={paymentDays} onChange={setPaymentDays} placeholder="0" step="1" />
          {!supplier && <NumberInput label={t('The shop already owes (₹)')} value={opening} onChange={setOpening} placeholder="0" />}
          {supplier && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /><span>{t('We still buy from this supplier')}</span></label>}
        </Group>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
        {supplier && user.role !== 'Cashier' && <button type="button" className="danger" disabled={busy} onClick={remove}>{t('Remove this supplier')}</button>}
      </form>
    </Screen>
  )
}
