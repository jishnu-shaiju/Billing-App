import { useState, type FormEvent } from 'react'
import {
  createCustomer, customerDues, customerLedger, customerTotals, deleteCustomer, getBill, getCustomer, getSettings, listBills, listCustomers, localDay, receivePayment, refundAdvance, updateCustomer, writeOffDues,
  type Customer,
} from '@shop/data'
import { can } from '../can'
import { useLang } from '../lang'
import { Group, NumberInput, Problem, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../ui'
import { CustomerCredit, CustomerTools, dayText, ledgerName } from './Dues'
import type { Session } from './Main'

/** Customers and what they owe (കടം). */
export function Customers({ session }: { session: Session }) {
  const { t } = useLang()
  const { shop } = session
  const [search, setSearch] = useState('')
  const [owing, setOwing] = useState(false)
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const [tools, setTools] = useState(false)
  const totals = useLoad(() => customerTotals(shop.ctx), [shop, open])
  const list = useLoad(() => listCustomers(shop.ctx, { search, owing, sort: owing ? 'owes' : 'name', limit: 200 }), [shop, search, owing, open])

  if (open === 'new') return <CustomerEdit session={session} customer={null} onClose={() => setOpen(null)} />
  if (open) return <CustomerView session={session} id={open} onClose={() => setOpen(null)} />
  if (tools) return <CustomerTools session={session} onBack={() => setTools(false)} onOpen={(id) => setOpen(id)} />

  return (
    <Screen title={t('Customers')} action={<button type="button" className="chip" onClick={() => setOpen('new')}>{t('Add')}</button>}>
      {totals.value && (
        <div className={`tile across${totals.value.owed > 0 ? ' info' : ''}`}>
          <span>{t('Customers owe')}</span>
          <strong>{rupees(totals.value.owed)}</strong>
          <small>{t('{count} customers', { count: totals.value.owing })}</small>
        </div>
      )}
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or phone')} aria-label={t('Find a customer')} />
      </div>
      <div className="chips">
        <button type="button" className={owing ? '' : 'on'} aria-pressed={!owing} onClick={() => setOwing(false)}>{t('All')}</button>
        <button type="button" className={owing ? 'on' : ''} aria-pressed={owing} onClick={() => setOwing(true)}>{t('Owing only')}</button>
      </div>
      <Problem text={list.error} />
      <button type="button" className="row link" onClick={() => setTools(true)}><span>{t('Over the limit, birthdays, not seen, duplicates')}</span><b aria-hidden="true">›</b></button>
      <div className="list">
        {(list.value ?? []).map((customer) => (
          <button key={customer.id} type="button" className="row" onClick={() => setOpen(customer.id)}>
            <i className="face" aria-hidden="true">{customer.name.trim().charAt(0).toUpperCase()}</i>
            <span className="grow-text"><strong>{customer.name}</strong><small>{[customer.phone, customer.area].filter(Boolean).join(' · ')}</small></span>
            {customer.balance > 0 && <span className="badge bad">{rupees(customer.balance)}</span>}
            {customer.balance < 0 && <span className="badge good">{t('advance {amount}', { amount: rupees(-customer.balance) })}</span>}
          </button>
        ))}
        {list.value && list.value.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
      </div>
    </Screen>
  )
}

function CustomerView({ session, id, onClose }: { session: Session; id: string; onClose: () => void }) {
  const { t, lang } = useLang()
  const { shop, user } = session
  const [sheet, setSheet] = useState<'none' | 'pay' | 'refund' | 'writeoff'>('none')
  const [editing, setEditing] = useState(false)
  const [credit, setCredit] = useState(false)
  const data = useLoad(async () => {
    const [customer, ledger, dues, settings] = await Promise.all([getCustomer(shop.ctx, id), customerLedger(shop.ctx, id, 100), customerDues(shop.ctx, id), getSettings(shop.ctx)])
    // Open bills with their due dates; a payment that was taken back does not make the debt look new.
    // What this customer bought before: the last bills with their items, newest first.
    const recent = await listBills(shop.ctx, { customerId: id, limit: 8 })
    const bought = (await Promise.all(recent.filter((bill) => bill.status !== 'cancelled').map((bill) => getBill(shop.ctx, bill.id)))).filter((bill) => bill !== null)
    return { customer, ledger, open: dues?.row.open ?? [], settings, bought }
  }, [shop, id, sheet, editing, credit])
  const customer = data.value?.customer

  if (editing && customer) return <CustomerEdit session={session} customer={customer} onClose={() => setEditing(false)} onRemoved={onClose} />
  if (credit && customer) return <CustomerCredit session={session} id={id} onClose={() => setCredit(false)} />
  if (!customer) return <Screen title={t('Customer')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : t('This customer no longer exists.')}</p></Screen>

  function remind() {
    if (!customer || !data.value) return
    const shopName = data.value.settings.storeName
    const text = lang === 'ml'
      ? `${customer.name}, ${shopName}-ൽ നിങ്ങൾ നൽകാനുള്ള തുക ${rupees(customer.balance, true)} ആണ്. ദയവായി അടയ്ക്കുക. നന്ദി.`
      : `${customer.name}, you have ${rupees(customer.balance, true)} to pay at ${shopName}. Please pay when you can. Thank you.`
    void shop.platform.files.shareText(t('Reminder'), text).catch(() => undefined)
  }

  /** A greeting to send on the customer’s birthday, with the shop's name. The shopkeeper adds any offer in their own words. */
  function greet() {
    if (!customer || !data.value) return
    const shopName = data.value.settings.storeName
    const text = lang === 'ml'
      ? `${customer.name}, ജന്മദിനാശംസകൾ! 🎂 ${shopName}-ന്റെ സ്നേഹാശംസകൾ. ഈ ആഴ്ച കടയിൽ വരുമ്പോൾ നിങ്ങൾക്കായി ഒരു സമ്മാനം കാത്തിരിക്കുന്നു.`
      : `Happy birthday, ${customer.name}! 🎂 Warm wishes from ${shopName}. A small gift is waiting for you when you visit us this week.`
    void shop.platform.files.shareText(t('Birthday greeting'), text).catch(() => undefined)
  }
  const today = localDay(shop.ctx.now())
  const birthdayToday = !!customer.birthday && customer.birthday.slice(5) === today.slice(5)

  return (
    <Screen title={customer.name} onBack={onClose} action={<button type="button" className="chip" onClick={() => setEditing(true)}>{t('Change')}</button>}>
      <div className={`tile across ${customer.balance > 0 ? 'bad' : customer.balance < 0 ? 'good' : ''}`}>
        <span>{customer.balance >= 0 ? t('Owes') : t('Advance with the shop')}</span>
        <strong>{rupees(Math.abs(customer.balance), true)}</strong>
        <small>{[customer.phone, customer.area, customer.creditLimit > 0 ? t('limit {amount}', { amount: rupees(customer.creditLimit) }) : ''].filter(Boolean).join(' · ')}</small>
      </div>
      {birthdayToday && <button type="button" className="alert info" onClick={greet}>🎂 {t('Birthday today. Tap to send a greeting.')}</button>}
      <button type="button" className="primary" onClick={() => setSheet('pay')}>{t('Money received')}</button>
      <div className="acts">
        {customer.birthday && !birthdayToday && <button type="button" onClick={greet}>{t('Birthday greeting')}</button>}
        <button type="button" onClick={() => setCredit(true)}>{t('Dues and follow-up')}</button>
        {customer.balance > 0 && <button type="button" className="soft-info" onClick={remind}>{t('Send a reminder')}</button>}
        {customer.balance > 0 && user.role !== 'Cashier' && <button type="button" className="danger" onClick={() => setSheet('writeoff')}>{t('Write off')}</button>}
        {customer.balance < 0 && can(user, 'customers') && <button type="button" onClick={() => setSheet('refund')}>{t('Pay the advance back')}</button>}
      </div>
      {(data.value?.open.length ?? 0) > 0 && (
        <section>
          <h2>{t('Unpaid bills, oldest first')}</h2>
          <div className="list">{data.value?.open.map((bill, index) => <div key={bill.invoiceId ?? `open-${index}`} className="row plain"><span><strong>{bill.number ?? t(LEDGER_NAMES[bill.kind] ?? 'Owed from before')}</strong><small>{dayText(bill.date)} · {bill.overdueDays > 0 ? t('{days} days late', { days: bill.overdueDays }) : t('due {date}', { date: dayText(bill.dueDate) })}</small></span><span className="owes">{rupees(bill.due, true)}</span></div>)}</div>
        </section>
      )}
      {(data.value?.bought.length ?? 0) > 0 && (
        <section>
          <h2>{t('Bought before')}</h2>
          <div className="list">
            {data.value?.bought.map((bill) => (
              <div key={bill.id} className="row plain">
                <span><strong>{bill.lines.map((line) => `${line.name}${line.quantity === 1 ? '' : ` × ${line.quantity}`}`).join(', ')}</strong><small>{bill.number} · {dayText(bill.billDate.slice(0, 10))}</small></span>
                <span className="right">{rupees(bill.total)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2>{t('Account')}</h2>
        <div className="list">
          {(data.value?.ledger ?? []).map((row) => (
            <div key={row.id} className="row plain">
              <span><strong>{t(ledgerName(row))}{row.invoiceNumber ? ` ${row.invoiceNumber}` : ''}</strong><small>{shortTime(row.at)}{row.method ? ` · ${t(METHOD_NAMES[row.method] ?? row.method)}` : ''}{row.note ? ` · ${row.note}` : ''}</small></span>
              <span className="right"><span className={row.amount > 0 ? 'owes' : 'paid'}>{row.amount > 0 ? '+' : '−'}{rupees(Math.abs(row.amount), true)}</span><small>{rupees(row.balance, true)}</small></span>
            </div>
          ))}
          {data.value && data.value.ledger.length === 0 && <p className="hint">{t('Nothing on the account yet.')}</p>}
        </div>
      </section>
      {sheet !== 'none' && <MoneySheet session={session} customer={customer} kind={sheet} onClose={() => setSheet('none')} />}
    </Screen>
  )
}

export const LEDGER_NAMES: Record<string, string> = {
  opening: 'Owed from before', credit_sale: 'Bill on credit', payment: 'Paid', advance: 'Advance', refund: 'Advance paid back', return: 'Return', cancel: 'Bill cancelled', write_off: 'Written off', write_off_undone: 'Write-off undone',
}
export const METHOD_NAMES: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', credit: 'On credit', split: 'Split' }

function MoneySheet({ session, customer, kind, onClose }: { session: Session; customer: Customer; kind: 'pay' | 'refund' | 'writeoff'; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const owes = Math.max(customer.balance, 0)
  const [amount, setAmount] = useState(kind === 'pay' ? (owes > 0 ? String(owes) : '') : kind === 'refund' ? String(-customer.balance) : '')
  const [method, setMethod] = useState('cash')
  const [reference, setReference] = useState('')
  const [reason, setReason] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (kind === 'pay') await receivePayment(shop.ctx, actor, customer.id, { amount: toNumber(amount), method, reference: reference || null })
      else if (kind === 'refund') await refundAdvance(shop.ctx, actor, customer.id, toNumber(amount), reason)
      else await writeOffDues(shop.ctx, actor, customer.id, toNumber(amount), reason)
      onClose()
    })
  }

  const over = kind === 'pay' && toNumber(amount) > owes
  return (
    <Sheet title={kind === 'pay' ? t('Money received') : kind === 'refund' ? t('Pay the advance back') : t('Write off')} onClose={onClose}>
      <p>{customer.name} · {customer.balance >= 0 ? t('owes {amount}', { amount: rupees(owes, true) }) : t('advance {amount}', { amount: rupees(-customer.balance, true) })}</p>
      <form onSubmit={submit}>
        <NumberInput label={t('Amount (₹)')} value={amount} onChange={setAmount} autoFocus />
        {kind === 'pay' && (
          <>
            <div className="choice" role="group" aria-label={t('How is it paid?')}>
              {(['cash', 'upi', 'card', 'cheque'] as const).map((m) => <button key={m} type="button" className={method === m ? 'on' : ''} aria-pressed={method === m} onClick={() => setMethod(m)}>{t(METHOD_NAMES[m])}</button>)}
            </div>
            {method !== 'cash' && <label>{t('Reference (optional)')}<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
            {over && <p className="hint">{t('{amount} more than is owed will be kept as an advance for later bills.', { amount: rupees(toNumber(amount) - owes, true) })}</p>}
          </>
        )}
        {kind === 'writeoff' && <p className="warn">{t('Written-off money is given up: the customer no longer owes it.')}</p>}
        {kind !== 'pay' && <label>{kind === 'writeoff' ? t('Reason') : t('Note (optional)')}<input value={reason} onChange={(e) => setReason(e.target.value)} required={kind === 'writeoff'} /></label>}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

/** A stored day and month (MM-DD) as a date for the date field; the year is only there to fill the field (2000 has a 29 February). */
const asDate = (value: string | null | undefined): string => { const found = /(\d{2})-(\d{2})$/.exec(String(value ?? '')); return found ? `2000-${found[0]}` : '' }

function CustomerEdit({ session, customer, onClose, onRemoved }: { session: Session; customer: Customer | null; onClose: () => void; onRemoved?: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [name, setName] = useState(customer?.name ?? '')
  const [phone, setPhone] = useState(customer?.phone ?? '')
  const [area, setArea] = useState(customer?.area ?? '')
  const [address, setAddress] = useState(customer?.address ?? '')
  const [gstin, setGstin] = useState(customer?.gstin ?? '')
  const [creditLimit, setCreditLimit] = useState(customer?.creditLimit ? String(customer.creditLimit) : '')
  const [opening, setOpening] = useState('')
  const [notes, setNotes] = useState(customer?.notes ?? '')
  const [birthday, setBirthday] = useState(asDate(customer?.birthday))
  const [anniversary, setAnniversary] = useState(asDate(customer?.anniversary))
  const { busy, error, run } = useAction()
  const mayLimit = user.role !== 'Cashier' || !customer

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const input = { name, phone, area, address, gstin, notes, birthday: birthday.slice(5) || null, anniversary: anniversary.slice(5) || null, ...(mayLimit ? { creditLimit: toNumber(creditLimit) } : {}) }
      if (customer) await updateCustomer(shop.ctx, actor, customer.id, input)
      else await createCustomer(shop.ctx, actor, { ...input, openingBalance: toNumber(opening) })
      onClose()
    })
  }

  function remove() {
    if (!customer || !window.confirm(t('Remove this customer from the list? Their past bills stay.'))) return
    void run(async () => {
      await deleteCustomer(shop.ctx, actor, customer.id)
      ;(onRemoved ?? onClose)()
    })
  }

  return (
    <Screen title={customer ? t('Change customer') : t('New customer')} onBack={onClose}>
      <form onSubmit={submit}>
        <Group title={t('Name and phone')}>
          <label>{t('Name')}<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <label>{t('Phone')}<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
        </Group>
        <Group title={t('Address and GST')}>
          <label>{t('Area')}<input value={area} onChange={(e) => setArea(e.target.value)} /></label>
          <label>{t('Address')}<textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} /></label>
          <label>{t('GST number (optional)')}<input value={gstin} onChange={(e) => setGstin(e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>
        </Group>
        {(mayLimit || !customer) && (
          <Group title={t('Credit')}>
            {mayLimit && <NumberInput label={t('Credit limit (₹, 0 = no limit)')} value={creditLimit} onChange={setCreditLimit} placeholder="0" />}
            {!customer && <NumberInput label={t('Already owes (₹)')} value={opening} onChange={setOpening} placeholder="0" />}
          </Group>
        )}
        <Group title={t('Notes and special days')}>
          <label>{t('Notes')}<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          <div className="pair">
            <label>{t('Birthday')}<input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} /></label>
            <label>{t('Anniversary')}<input type="date" value={anniversary} onChange={(e) => setAnniversary(e.target.value)} /></label>
          </div>
          <p className="hint">{t('Only the day and the month are kept.')}</p>
        </Group>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
        {customer && user.role !== 'Cashier' && <button type="button" className="danger" disabled={busy} onClick={remove}>{t('Remove this customer')}</button>}
      </form>
    </Screen>
  )
}
