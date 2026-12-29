import { useState, type FormEvent } from 'react'
import { cancelBill, getBill, getSettings, listBills, localDay, returnableLines, salesTotals, ShopError, valueOfReturn, type Bill } from '@shop/data'
import { isSeniorUser } from '../can'
import { setPendingExchange } from '../flows/exchange'
import { shareBillPdf, shareBillPicture } from '../flows/billShare'
import { billAsText, printBill, type PrintOutcome } from '../flows/print'
import { useLang } from '../lang'
import { NumberInput, Problem, qty, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../ui'
import { METHOD_NAMES } from './Customers'
import type { Session } from './Main'
import { Returns } from './Returns'

export const STATUS_NAMES: Record<string, string> = { paid: 'Paid', partial: 'Part paid', unpaid: 'On credit', cancelled: 'Cancelled' }

/** Bills of a day, newest first; open one to print it again, share it or cancel it. */
export function Bills({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [day, setDay] = useState(() => localDay(shop.ctx.now()))
  const [number, setNumber] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const list = useLoad(async () => {
    const byNumber = number.trim() !== ''
    const [bills, totals] = await Promise.all([
      listBills(shop.ctx, byNumber ? { number: number.trim(), limit: 50 } : { from: day, to: day, limit: 500 }),
      salesTotals(shop.ctx, day, day),
    ])
    return { bills, totals, byNumber }
  }, [shop, day, number, open])

  if (open) return <BillView session={session} id={open} onClose={() => setOpen(null)} />

  return (
    <Screen title={t('Bills')} onBack={onBack}>
      <div className="find">
        <input type="date" value={day} max={localDay(shop.ctx.now())} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={t('Day')} />
        <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder={t('Bill number')} aria-label={t('Bill number')} autoCapitalize="characters" autoCorrect="off" />
      </div>
      {list.value && !list.value.byNumber && (
        <p className="tile">{t('{count} bills', { count: list.value.totals.bills })} · <strong>{rupees(list.value.totals.total, true)}</strong>
          <small>{Object.entries(list.value.totals.byMethod).map(([method, amount]) => `${t(METHOD_NAMES[method] ?? method)} ${rupees(amount)}`).join(' · ')}{list.value.totals.credit > 0 ? ` · ${t('On credit')} ${rupees(list.value.totals.credit)}` : ''}</small>
        </p>
      )}
      <Problem text={list.error} />
      <div className="list">
        {(list.value?.bills ?? []).map((bill) => (
          <button key={bill.id} type="button" className={`row${bill.status === 'cancelled' ? ' off' : ''}`} onClick={() => setOpen(bill.id)}>
            <span><strong>{bill.number}</strong><small>{shortTime(bill.billDate, list.value?.byNumber)} · {bill.customerName ?? t('Walk-in')} · {t(METHOD_NAMES[bill.paymentMethod] ?? bill.paymentMethod)}</small></span>
            <span className="right">{rupees(bill.total, true)}{bill.status !== 'paid' && <small className={bill.status === 'cancelled' ? '' : 'owes'}>{t(STATUS_NAMES[bill.status] ?? bill.status)}</small>}</span>
          </button>
        ))}
        {list.value && list.value.bills.length === 0 && <p className="hint center">{t('No bills.')}</p>}
      </div>
    </Screen>
  )
}

function BillView({ session, id, onClose }: { session: Session; id: string; onClose: () => void }) {
  const { t, lang } = useLang()
  const { shop, user } = session
  const sending = useAction()
  const [cancelling, setCancelling] = useState(false)
  const [print, setPrint] = useState<PrintOutcome | 'printing' | null>(null)
  const [returning, setReturning] = useState<'return' | 'exchange' | null>(null)
  const data = useLoad(() => getBill(shop.ctx, id), [shop, id, cancelling, returning])
  const bill = data.value

  if (returning === 'return') return <Returns session={session} billId={id} onBack={() => setReturning(null)} />
  if (!bill) return <Screen title={t('Bill')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : ''}</p></Screen>

  function printAgain(which: Bill) {
    setPrint('printing')
    void printBill(shop, which, true).then(setPrint, () => setPrint({ state: 'failed', message: '' }))
  }

  async function share(which: Bill) {
    const settings = await getSettings(shop.ctx)
    await shop.platform.files.shareText(which.number, billAsText(which, settings)).catch(() => undefined)
  }

  return (
    <Screen title={bill.number} onBack={onClose}>
      <div className="tile">
        <span>{shortTime(bill.billDate)} · {bill.userName ?? ''}</span>
        <strong>{rupees(bill.total, true)}</strong>
        <small>{bill.customerName ?? t('Walk-in')} · {t(STATUS_NAMES[bill.status] ?? bill.status)}</small>
      </div>
      {bill.notes && <p className="hint">{bill.notes}</p>}
      <div className="list">
        {bill.lines.map((line) => (
          <div key={line.id} className="row plain">
            <span><strong>{line.name}</strong><small>{qty(line.quantity)}{line.unit ? ` ${line.unit}` : ''} × {rupees(line.unitPrice, true)}{line.discount > 0 ? ` · ${t('less {amount}', { amount: rupees(line.discount, true) })}` : ''}{line.gstRate > 0 ? ` · GST ${line.gstRate}%` : ''}</small></span>
            <span>{rupees(line.total, true)}</span>
          </div>
        ))}
      </div>
      <dl className="sums">
        {bill.discount > 0 && <><dt>{t('Discount')}</dt><dd>−{rupees(bill.discount, true)}</dd></>}
        {bill.tax > 0 && <><dt>{t('GST in the total')}</dt><dd>{rupees(bill.tax, true)}</dd></>}
        {bill.roundOff !== 0 && <><dt>{t('Round off')}</dt><dd>{rupees(bill.roundOff, true)}</dd></>}
        <dt>{t('Total')}</dt><dd><strong>{rupees(bill.total, true)}</strong></dd>
        {bill.payments.map((payment, index) => <div key={index} className="sum-row"><dt>{t(METHOD_NAMES[payment.method] ?? payment.method)}{payment.reference ? ` (${payment.reference})` : ''}</dt><dd>{rupees(payment.amount, true)}</dd></div>)}
        {bill.credit > 0 && <><dt>{t('On credit')}</dt><dd className="owes">{rupees(bill.credit, true)}</dd></>}
      </dl>
      {print && (
        <p role="status" className={print !== 'printing' && print.state === 'failed' ? 'error' : 'hint'}>
          {print === 'printing' ? t('Printing…') : print.state === 'printed' ? t('The receipt is printed.') : print.state === 'no-printer' ? t('No receipt printer is chosen. Choose one in More › Printer.') : `${t('The receipt did not print. The bill is saved; print it again when the printer is ready.')} ${print.message ? t(print.message) : ''}`}
        </p>
      )}
      <button type="button" className="primary" disabled={print === 'printing'} onClick={() => printAgain(bill)}>{t('Print the receipt')}</button>
      <button type="button" onClick={() => void share(bill)}>{t('Share')}</button>
      <div className="acts">
        <button type="button" disabled={sending.busy} onClick={() => void sending.run(() => shareBillPicture(shop, bill, lang))}>{t('Send as a picture')}</button>
        <button type="button" disabled={sending.busy} onClick={() => void sending.run(() => shareBillPdf(shop, bill, lang))}>{t('Print or save as PDF')}</button>
      </div>
      <Problem text={sending.error} />
      {bill.status !== 'cancelled' && <button type="button" onClick={() => setReturning('return')}>{t('Take items back')}</button>}
      {bill.status !== 'cancelled' && <button type="button" onClick={() => setReturning('exchange')}>{t('Exchange for other items')}</button>}
      {bill.status !== 'cancelled' && <button type="button" className="danger" onClick={() => setCancelling(true)}>{t('Cancel this bill')}</button>}
      {returning === 'exchange' && <ExchangeSheet session={session} bill={bill} onClose={() => setReturning(null)} />}
      {cancelling && <CancelSheet session={session} bill={bill} senior={isSeniorUser(user)} onClose={() => setCancelling(false)} />}
    </Screen>
  )
}

function CancelSheet({ session, bill, senior, onClose }: { session: Session; bill: Bill; senior: boolean; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [reason, setReason] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (!reason.trim()) throw new ShopError('Write the reason.')
      const approvedBy = senior ? null : (await shop.users.approve(username, password, `cancel ${bill.number}`)).id
      await cancelBill(shop.ctx, actor, bill.id, reason, approvedBy)
      onClose()
    })
  }

  return (
    <Sheet title={t('Cancel this bill')} onClose={onClose}>
      <p>{t('The bill stays in the list, marked cancelled. Its items go back into stock and {amount} is to be handed back.', { amount: rupees(bill.received, true) })}</p>
      <form onSubmit={submit}>
        <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus /></label>
        {!senior && (
          <>
            <p className="hint">{t('A Manager must approve.')}</p>
            <label>{t('Manager’s username')}<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
            <label>{t('Manager’s password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          </>
        )}
        <Problem text={error} />
        <button className="danger" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Cancel this bill')}</button>
      </form>
    </Sheet>
  )
}

/** Choose what comes back for an exchange; the new bill is then made on the Bill screen and both are saved together. */
function ExchangeSheet({ session, bill, onClose }: { session: Session; bill: Bill; onClose: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const lines = useLoad(() => returnableLines(shop.ctx, bill.id), [shop, bill.id])
  const [back, setBack] = useState<Record<string, string>>({})
  const { busy, error, run } = useAction()
  const chosen = (lines.value ?? []).map((line) => ({ invoiceItemId: line.invoiceItemId, quantity: toNumber(back[line.invoiceItemId] ?? ''), name: line.name })).filter((line) => line.quantity > 0)

  function start() {
    void run(async () => {
      const value = await valueOfReturn(shop.ctx, bill.id, chosen.map(({ invoiceItemId, quantity }) => ({ invoiceItemId, quantity })))
      setPendingExchange({ invoiceId: bill.id, number: bill.number, lines: chosen, credit: value.refund })
      session.go('sale')
    })
  }

  return (
    <Sheet title={t('Exchange for other items')} onClose={onClose}>
      <p className="hint">{t('Enter how many of each item come back. Then add the new items on the Bill screen.')}</p>
      {(lines.value ?? []).map((line) => (
        line.returnable > 0
          ? <NumberInput key={line.invoiceItemId} label={`${line.name} (${t('up to {count}', { count: qty(line.returnable) })})`} value={back[line.invoiceItemId] ?? ''} onChange={(text) => setBack({ ...back, [line.invoiceItemId]: text })} placeholder="0" />
          : <p key={line.invoiceItemId} className="hint">{t('{name} was already returned.', { name: line.name })}</p>
      ))}
      <Problem text={lines.error || error} />
      <button type="button" className="primary" disabled={busy || chosen.length === 0} onClick={start}>{busy ? t('Please wait…') : t('Go to the new bill')}</button>
    </Sheet>
  )
}
