import { useEffect, useState, type FormEvent } from 'react'
import { duesReminderText, REMINDER_LEVELS } from '@shop/core/customerDues'
import { isValidUpiId, upiPayLink } from '@shop/core/upi'
import {
  addPromise, closePromise, customerDues, customerLedger, customerPanel, customerTiles, duesMonths, duesOverview, duplicateCustomers, getCustomer, getSettings, listCustomers, mergeCustomers, noteReminder,
  receivePayment, reversePayment, saveCreditRules, setCreditLimits, setCustomerTerms, undoWriteOff, DUES_FILTERS, DUES_SORTS,
  type Ageing, type CreditRules, type Customer, type CustomerLedgerEntry, type CustomerPromise, type DueBill, type DuesFilter, type DuesMonth, type DuesRow, type DuesSort, type ReminderLevel,
} from '@shop/data'
import { isAdmin, isSeniorUser } from '../can'
import { useLang } from '../lang'
import { NumberInput, Problem, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../ui'
import type { Session } from './Main'

type Translate = (text: string, vars?: Record<string, string | number | null | undefined>) => string
type MessageLang = 'en' | 'ml'

const FILTER_NAMES: Record<DuesFilter, string> = { all: 'All', overdue: 'Overdue', followUp: 'Follow up today', promised: 'Promised', overLimit: 'Over the limit', stopped: 'Credit stopped' }
const SORT_NAMES: Record<DuesSort, string> = { owes: 'Owes most', oldest: 'Oldest bill', name: 'Name' }
const TAG_NAMES: Record<string, string> = { good: 'Good', slow: 'Slow', risky: 'Risky' }
const LEVEL_NAMES: Record<ReminderLevel, string> = { gentle: 'Gentle', firm: 'Firm', final: 'Final' }
const METHODS: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque' }
const KIND_NAMES: Record<string, string> = {
  opening: 'Owed from before', credit_sale: 'Bill on credit', payment: 'Paid', advance: 'Advance', refund: 'Advance paid back', return: 'Return', cancel: 'Bill cancelled', write_off: 'Written off', write_off_undone: 'Write-off undone',
}
const AGE_PARTS: Array<{ key: 'd30' | 'd60' | 'd90' | 'older'; name: string; colour: string }> = [
  { key: 'd30', name: '0–30 days', colour: '#16a34a' }, { key: 'd60', name: '31–60 days', colour: '#f59e0b' }, { key: 'd90', name: '61–90 days', colour: '#ea580c' }, { key: 'older', name: 'Over 90 days', colour: '#dc2626' },
]

/** 5 Jul 2026 from a stored day (YYYY-MM-DD). */
export function dayText(day: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day ?? ''))
  if (!match) return ''
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}
const monthText = (month: string): string => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })

/** The name of an account row; a payment that was taken back is a plus row of the kind "payment". */
export const ledgerName = (row: { kind: string; amount: number }): string => (row.kind === 'payment' && row.amount > 0 ? 'Payment taken back' : KIND_NAMES[row.kind] ?? row.kind)

// Words sent to the customer -------------------------------------------------------

const money = (amount: number): string => `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name.trim()

/** A short receipt for money paid on the account, for the share sheet. */
export function receiptMessage(language: MessageLang, input: { shopName: string; shopPhone?: string | null; customerName: string; amount: number; method: string; at: Date; balance: number }): string {
  const date = input.at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  const ml = language === 'ml'
  const method = ({ cash: ml ? 'പണമായി' : 'in cash', upi: ml ? 'UPI വഴി' : 'by UPI', card: ml ? 'കാർഡ് വഴി' : 'by card', cheque: ml ? 'ചെക്ക് വഴി' : 'by cheque' } as Record<string, string>)[input.method] ?? ''
  const lines = ml
    ? [
        `*${input.shopName}*`, `രസീത് · ${date}`,
        `${input.customerName}-ൽ നിന്ന് *${money(input.amount)}* ${method} ലഭിച്ചു. നന്ദി.`,
        input.balance < 0 ? `നിങ്ങളുടെ പേരിൽ മുൻകൂറായി ഉള്ളത്: ${money(-input.balance)}.` : input.balance > 0 ? `ഇനി അടയ്ക്കാനുള്ളത്: ${money(input.balance)}.` : 'നിങ്ങളുടെ അക്കൗണ്ടിൽ ഇനി ഒന്നും ബാക്കിയില്ല.',
      ]
    : [
        `*${input.shopName}*`, `Receipt · ${date}`,
        `Received with thanks from ${input.customerName}: *${money(input.amount)}* ${method}.`,
        input.balance < 0 ? `Advance kept for you: ${money(-input.balance)}.` : input.balance > 0 ? `Balance still due: ${money(input.balance)}.` : 'Your account is now clear.',
      ]
  if (input.shopPhone) lines.push(ml ? `ഫോൺ: ${input.shopPhone}` : `Ph: ${input.shopPhone}`)
  return lines.join('\n')
}

/** Birthday or anniversary wishes, for the share sheet. */
export function wishMessage(language: MessageLang, kind: 'birthday' | 'anniversary', customerName: string, shopName: string): string {
  const name = firstName(customerName)
  if (language === 'ml') return kind === 'birthday' ? `${name}, ജന്മദിനാശംസകൾ! 🎂 സന്തോഷം നിറഞ്ഞ ഒരു വർഷം ആശംസിക്കുന്നു. — ${shopName}` : `${name}, വിവാഹ വാർഷിക ആശംസകൾ! 💐 നിങ്ങൾക്ക് ഇരുവർക്കും എല്ലാ നന്മകളും നേരുന്നു. — ${shopName}`
  return kind === 'birthday' ? `Happy birthday, ${name}! 🎂 Wishing you a wonderful year. — ${shopName}` : `Happy anniversary, ${name}! 💐 Best wishes to you both. — ${shopName}`
}

// Pages for printing ----------------------------------------------------------------

/** Every value that goes into a printed page passes through here. */
export const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

function page(title: string, shopName: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
body{font-family:sans-serif;font-size:12px;color:#111;margin:16px}h1{font-size:18px;margin:0}h2{font-size:14px;margin:14px 0 4px}p{margin:2px 0}
table{width:100%;border-collapse:collapse;margin-top:6px}th,td{border-bottom:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}td.n,th.n{text-align:right;white-space:nowrap}tfoot td{font-weight:bold}
</style></head><body><h1>${escapeHtml(shopName)}</h1><h2>${escapeHtml(title)}</h2>${body}</body></html>`
}

export interface StatementInput {
  shopName: string
  shopPhone?: string | null
  customer: { name: string; phone: string | null; address?: string | null }
  printedOn: Date
  balance: number
  /** Oldest first. */
  ledger: CustomerLedgerEntry[]
  open: DueBill[]
}

/** A customer's account as a page: every row with the balance after it, then the unpaid bills with their due dates. */
export function statementHtml(t: Translate, input: StatementInput): string {
  const e = escapeHtml
  const rows = input.ledger.map((row) => `<tr><td>${e(shortTime(row.at))}</td><td>${e(t(ledgerName(row)))}${row.invoiceNumber ? ` ${e(row.invoiceNumber)}` : ''}${row.method ? ` · ${e(t(METHODS[row.method] ?? row.method))}` : ''}${row.note ? ` · ${e(row.note)}` : ''}</td>`
    + `<td class="n">${row.amount > 0 ? e(money(row.amount)) : ''}</td><td class="n">${row.amount < 0 ? e(money(-row.amount)) : ''}</td><td class="n">${e(money(row.balance))}</td></tr>`).join('')
  const open = input.open.map((bill) => `<tr><td>${e(bill.number ?? t(KIND_NAMES[bill.kind] ?? bill.kind))}</td><td>${e(dayText(bill.date))}</td><td>${e(dayText(bill.dueDate))}</td><td class="n">${e(bill.overdueDays > 0 ? t('{days} days late', { days: bill.overdueDays }) : '')}</td><td class="n">${e(money(bill.due))}</td></tr>`).join('')
  const body = `<p><strong>${e(input.customer.name)}</strong>${input.customer.phone ? ` · ${e(input.customer.phone)}` : ''}</p>${input.customer.address ? `<p>${e(input.customer.address)}</p>` : ''}
<p>${e(t('Printed on {date}', { date: dayText(localDayOf(input.printedOn)) }))}${input.shopPhone ? ` · ${e(input.shopPhone)}` : ''}</p>
<p><strong>${e(input.balance >= 0 ? t('Owes') : t('Advance with the shop'))}: ${e(money(Math.abs(input.balance)))}</strong></p>
<table><thead><tr><th>${e(t('Date'))}</th><th>${e(t('Details'))}</th><th class="n">${e(t('Added'))}</th><th class="n">${e(t('Paid'))}</th><th class="n">${e(t('Balance'))}</th></tr></thead><tbody>${rows}</tbody></table>
${input.open.length > 0 ? `<h2>${e(t('Unpaid bills, oldest first'))}</h2><table><thead><tr><th>${e(t('Bill'))}</th><th>${e(t('Date'))}</th><th>${e(t('Due on'))}</th><th class="n"></th><th class="n">${e(t('Unpaid'))}</th></tr></thead><tbody>${open}</tbody></table>` : ''}`
  return page(t('Account statement'), input.shopName, body)
}

const localDayOf = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The list of everyone who owes, with the age of what they owe, as a page. */
export function duesListHtml(t: Translate, input: { shopName: string; printedOn: Date; rows: DuesRow[]; totals: Ageing }): string {
  const e = escapeHtml
  const cells = (age: Ageing) => AGE_PARTS.map((part) => `<td class="n">${age[part.key] > 0 ? e(money(age[part.key])) : ''}</td>`).join('')
  const rows = input.rows.map((row) => `<tr><td>${e(row.name)}${row.area ? `<br>${e(row.area)}` : ''}</td><td>${e(row.phone ?? '')}</td>${cells(row.age)}<td class="n">${e(money(row.owes))}</td><td class="n">${row.age.oldestOverdueDays > 0 ? e(t('{days} days late', { days: row.age.oldestOverdueDays })) : ''}</td></tr>`).join('')
  const body = `<p>${e(t('Printed on {date}', { date: dayText(localDayOf(input.printedOn)) }))} · ${e(t('{count} customers', { count: input.rows.length }))}</p>
<table><thead><tr><th>${e(t('Customer'))}</th><th>${e(t('Phone'))}</th>${AGE_PARTS.map((part) => `<th class="n">${e(t(part.name))}</th>`).join('')}<th class="n">${e(t('Owes'))}</th><th class="n"></th></tr></thead>
<tbody>${rows}</tbody><tfoot><tr><td>${e(t('Total'))}</td><td></td>${cells(input.totals)}<td class="n">${e(money(input.totals.total))}</td><td></td></tr></tfoot></table>`
  return page(t('Money to collect'), input.shopName, body)
}

// Money to collect ------------------------------------------------------------------

/** Money to collect: everyone who owes, how old the debt is, and what to do about each. */
export function Dues({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<DuesFilter>('all')
  const [sort, setSort] = useState<DuesSort>('owes')
  const [sheet, setSheet] = useState<{ kind: 'collect' | 'promise'; row: DuesRow } | { kind: 'rules' } | null>(null)
  const [account, setAccount] = useState<string | null>(null)
  const data = useLoad(async () => {
    const [overview, months, settings] = await Promise.all([duesOverview(shop.ctx, { search, filter, sort }), duesMonths(shop.ctx, 6), getSettings(shop.ctx)])
    return { overview, months, settings }
  }, [shop, search, filter, sort, sheet, account])
  const { error, run } = useAction()

  if (account) return <CustomerCredit session={session} id={account} onClose={() => setAccount(null)} />

  const overview = data.value?.overview
  const totals = overview?.totals

  function print() {
    if (!data.value) return
    const { overview: all, settings } = data.value
    void run(() => shop.platform.files.printHtml(duesListHtml(t, { shopName: settings.storeName, printedOn: shop.ctx.now(), rows: all.rows, totals: all.totals }), t('Money to collect')))
  }

  return (
    <Screen title={t('Money to collect')} onBack={onBack} action={<button type="button" className="chip" onClick={print}>{t('Print')}</button>}>
      <Problem text={data.error || error} />
      {totals && (
        <>
          <div className="tiles">
            <div className={`tile ${totals.total > 0 ? 'warn-tile' : ''}`}><span>{t('Customers owe')}</span><strong>{rupees(totals.total)}</strong><small>{t('{count} customers', { count: totals.customers })}</small></div>
            <div className="tile"><span>{t('Past the due date')}</span><strong>{rupees(totals.overdue)}</strong><small>{totals.followUps > 0 ? t('{count} to follow up today', { count: totals.followUps }) : t('No follow-up today')}</small></div>
          </div>
          <AgeBar age={totals} />
        </>
      )}
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or phone')} aria-label={t('Find a customer')} />
        <select value={sort} onChange={(e) => setSort(e.target.value as DuesSort)} aria-label={t('Sort by')}>{DUES_SORTS.map((s) => <option key={s} value={s}>{t(SORT_NAMES[s])}</option>)}</select>
      </div>
      <div className="chips" role="group" aria-label={t('Show')}>
        {DUES_FILTERS.map((f) => <button key={f} type="button" className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>{t(FILTER_NAMES[f])}</button>)}
      </div>
      <div className="list">
        {(overview?.rows ?? []).map((row) => (
          <div key={row.customerId} role="group" aria-label={row.name} className="item">
            <div className="item-top">
              <i className="face" aria-hidden="true">{row.name.trim().charAt(0).toUpperCase()}</i>
              <span className="grow-text">
                <strong>{row.name}</strong>
                <small>{[row.phone, row.rating ? t(TAG_NAMES[row.rating]) : '', row.age.oldestOverdueDays > 0 ? t('{days} days late', { days: row.age.oldestOverdueDays }) : row.age.nextDue ? t('due {date}', { date: dayText(row.age.nextDue) }) : ''].filter(Boolean).join(' · ')}</small>
                {row.promise && <small>{promiseLine(t, row.promise)}</small>}
                {row.stopped && <small className="owes">{t('Credit stopped')}</small>}
              </span>
              <span className="right"><span className="owes">{rupees(row.owes, true)}</span>{row.overLimitBy > 0 && <small>{t('{amount} over the limit', { amount: rupees(row.overLimitBy) })}</small>}</span>
            </div>
            <div className="item-acts">
              <button type="button" className="soft-go" onClick={() => setSheet({ kind: 'collect', row })}><span aria-hidden="true">₹ </span>{t('Collect')}</button>
              <button type="button" className="soft-info" onClick={() => setSheet({ kind: 'promise', row })}><span aria-hidden="true">🗓 </span>{t('Promise')}</button>
              <button type="button" className="link" onClick={() => setAccount(row.customerId)}>{t('Account')}<span aria-hidden="true"> ›</span></button>
            </div>
          </div>
        ))}
        {overview && overview.rows.length === 0 && <p className="hint center">{totals && totals.customers === 0 ? t('Nobody owes anything now.') : t('Nothing found.')}</p>}
      </div>
      {data.value && <MonthTable months={data.value.months} />}
      {isSeniorUser(user) && <button type="button" className="row link" onClick={() => setSheet({ kind: 'rules' })}><span>{t('Credit rules')}</span><b aria-hidden="true">›</b></button>}
      {sheet?.kind === 'collect' && <CollectSheet session={session} customer={{ id: sheet.row.customerId, name: sheet.row.name, balance: sheet.row.owes }} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'promise' && <PromiseSheet session={session} customer={{ id: sheet.row.customerId, name: sheet.row.name, owes: sheet.row.owes }} promise={sheet.row.promise} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'rules' && overview && <RulesSheet session={session} rules={overview.rules} onClose={() => setSheet(null)} />}
    </Screen>
  )
}

function promiseLine(t: Translate, promise: CustomerPromise): string {
  const what = promise.amount > 0 ? t('Promised {amount} for {date}', { amount: rupees(promise.amount), date: dayText(promise.promiseDate) }) : t('Call again on {date}', { date: dayText(promise.promiseDate) })
  const state = promise.state === 'missed' ? t('Promise missed') : promise.state === 'today' ? t('Follow up today') : promise.state === 'kept' || promise.state === 'late' ? t('Paid') : ''
  return state ? `${what} · ${state}` : what
}

/** What is owed, as one bar cut by the age of the bills. */
function AgeBar({ age }: { age: Ageing }) {
  const { t } = useLang()
  const total = AGE_PARTS.reduce((sum, part) => sum + age[part.key], 0)
  return (
    <section aria-label={t('By age of the bill')}>
      {total > 0 && (
        <div style={{ display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', background: 'var(--line)' }} aria-hidden="true">
          {AGE_PARTS.filter((part) => age[part.key] > 0).map((part) => <div key={part.key} style={{ width: `${(age[part.key] / total) * 100}%`, background: part.colour }} />)}
        </div>
      )}
      <dl className="sums">
        {AGE_PARTS.map((part) => [
          <dt key={part.key}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, background: part.colour, marginRight: 6 }} aria-hidden="true" />{t(part.name)}</dt>,
          <dd key={`${part.key}-amount`}>{rupees(age[part.key])}</dd>,
        ])}
      </dl>
    </section>
  )
}

function MonthTable({ months }: { months: DuesMonth[] }) {
  const { t } = useLang()
  return (
    <section>
      <h2>{t('Month by month')}</h2>
      <div className="list">
        {[...months].reverse().map((month) => (
          <div key={month.month} className="row plain">
            <span><strong>{monthText(month.month)}</strong><small>{t('Given on credit {amount}', { amount: rupees(month.given) })}{month.writtenOff !== 0 ? ` · ${t('Written off {amount}', { amount: rupees(month.writtenOff) })}` : ''}</small></span>
            <span className="right"><span className="paid">{rupees(month.collected)}</span><small>{t('Collected')}</small></span>
          </div>
        ))}
      </div>
    </section>
  )
}

// Sheets ----------------------------------------------------------------------------

/** Money received on the account, and its receipt for the share sheet. */
export function CollectSheet({ session, customer, onClose }: { session: Session; customer: { id: string; name: string; balance: number }; onClose: () => void }) {
  const { t, lang } = useLang()
  const { shop, actor } = session
  const owes = Math.max(customer.balance, 0)
  const [amount, setAmount] = useState(owes > 0 ? String(owes) : '')
  const [method, setMethod] = useState('cash')
  const [reference, setReference] = useState('')
  const [saved, setSaved] = useState<{ amount: number; method: string; balance: number } | null>(null)
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const paid = toNumber(amount)
      const result = await receivePayment(shop.ctx, actor, customer.id, { amount: paid, method, reference: reference || null })
      setSaved({ amount: paid, method, balance: result.balance })
    })
  }

  function share() {
    if (!saved) return
    void run(async () => {
      const settings = await getSettings(shop.ctx)
      await shop.platform.files.shareText(t('Payment receipt'), receiptMessage(lang === 'ml' ? 'ml' : 'en', { shopName: settings.storeName, shopPhone: settings.phone, customerName: customer.name, amount: saved.amount, method: saved.method, at: shop.ctx.now(), balance: saved.balance }))
    })
  }

  if (saved) {
    return (
      <Sheet title={t('Money received')} onClose={onClose}>
        <p className="paid">{t('{amount} received from {name}.', { amount: rupees(saved.amount, true), name: customer.name })}</p>
        <p>{saved.balance > 0 ? t('Still owes {amount}.', { amount: rupees(saved.balance, true) }) : saved.balance < 0 ? t('advance {amount}', { amount: rupees(-saved.balance, true) }) : t('The account is clear.')}</p>
        <Problem text={error} />
        <button type="button" disabled={busy} onClick={share}>{t('Send the receipt')}</button>
        <button type="button" className="primary" onClick={onClose}>{t('Done')}</button>
      </Sheet>
    )
  }
  const over = toNumber(amount) > owes
  return (
    <Sheet title={t('Money received')} onClose={onClose}>
      <p>{customer.name} · {customer.balance >= 0 ? t('owes {amount}', { amount: rupees(owes, true) }) : t('advance {amount}', { amount: rupees(-customer.balance, true) })}</p>
      <form onSubmit={submit}>
        <NumberInput label={t('Amount (₹)')} value={amount} onChange={setAmount} autoFocus />
        <div className="choice" role="group" aria-label={t('How is it paid?')}>
          {Object.keys(METHODS).map((m) => <button key={m} type="button" className={method === m ? 'on' : ''} aria-pressed={method === m} onClick={() => setMethod(m)}>{t(METHODS[m])}</button>)}
        </div>
        {method !== 'cash' && <label>{t('Reference (optional)')}<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
        {over && <p className="hint">{t('{amount} more than is owed will be kept as an advance for later bills.', { amount: rupees(toNumber(amount) - owes, true) })}</p>}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

function PromiseSheet({ session, customer, promise, onClose }: { session: Session; customer: { id: string; name: string; owes: number }; promise: CustomerPromise | null; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [amount, setAmount] = useState('')
  const [day, setDay] = useState('')
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await addPromise(shop.ctx, actor, customer.id, { amount: toNumber(amount), promiseDate: day, note })
      onClose()
    })
  }
  const close = (status: 'done' | 'cancelled') => void run(async () => {
    if (promise) await closePromise(shop.ctx, actor, promise.id, status)
    onClose()
  })

  return (
    <Sheet title={t('Promise to pay')} onClose={onClose}>
      <p>{customer.name} · {t('owes {amount}', { amount: rupees(customer.owes, true) })}</p>
      {promise && (
        <>
          <p className="hint">{promiseLine(t, promise)}{promise.note ? ` · ${promise.note}` : ''}</p>
          <div className="pair">
            <button type="button" disabled={busy} onClick={() => close('done')}>{t('Mark done')}</button>
            <button type="button" disabled={busy} onClick={() => close('cancelled')}>{t('Cancel the promise')}</button>
          </div>
        </>
      )}
      <form onSubmit={submit}>
        <NumberInput label={t('Amount promised (₹, empty = only a day to call again)')} value={amount} onChange={setAmount} placeholder="0" />
        <label>{t('On which day')}<input type="date" value={day} onChange={(e) => setDay(e.target.value)} required /></label>
        <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : promise ? t('Save the new promise') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

function RulesSheet({ session, rules, onClose }: { session: Session; rules: CreditRules; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [defaultDays, setDefaultDays] = useState(String(rules.defaultDays))
  const [blockDays, setBlockDays] = useState(String(rules.blockDays))
  const [gap, setGap] = useState(String(rules.reminderGapDays))
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveCreditRules(shop.ctx, actor, { defaultDays: toNumber(defaultDays), blockDays: toNumber(blockDays), reminderGapDays: toNumber(gap) })
      onClose()
    })
  }
  return (
    <Sheet title={t('Credit rules')} onClose={onClose}>
      <form onSubmit={submit}>
        <NumberInput label={t('Days to pay a bill on credit')} value={defaultDays} onChange={setDefaultDays} step="1" />
        <NumberInput label={t('Stop new credit when a bill is this many days late (0 = never)')} value={blockDays} onChange={setBlockDays} step="1" />
        <NumberInput label={t('Days between two reminders')} value={gap} onChange={setGap} step="1" />
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

function ReminderSheet({ session, row, onClose }: { session: Session; row: DuesRow; onClose: () => void }) {
  const { t, lang } = useLang()
  const { shop, actor } = session
  const [level, setLevel] = useState<ReminderLevel>(row.nextReminder)
  const [language, setLanguage] = useState<MessageLang>(lang === 'ml' ? 'ml' : 'en')
  const settings = useLoad(() => getSettings(shop.ctx), [shop])
  const { busy, error, run } = useAction()
  const words = settings.value
    ? duesReminderText({ level, language, customerName: row.name, shopName: settings.value.storeName, shopPhone: settings.value.phone, owes: row.owes, overdue: row.age.overdue, oldestOverdueDays: row.age.oldestOverdueDays, upiId: isValidUpiId(settings.value.upiId) ? settings.value.upiId : null })
    : ''

  const send = () => void run(async () => {
    await shop.platform.files.shareText(t('Reminder'), words)
    await noteReminder(shop.ctx, actor, row.customerId, level, language)
    onClose()
  })

  return (
    <Sheet title={t('Send a reminder')} onClose={onClose}>
      {row.lastReminder && <p className={row.remindNow ? 'hint' : 'warn'}>{t('Last reminder: {level}, on {date}.', { level: t(LEVEL_NAMES[row.lastReminder.level]), date: dayText(row.lastReminder.date) })}</p>}
      <div className="choice" role="group" aria-label={t('How firm?')}>
        {REMINDER_LEVELS.map((l) => <button key={l} type="button" className={level === l ? 'on' : ''} aria-pressed={level === l} onClick={() => setLevel(l)}>{t(LEVEL_NAMES[l])}</button>)}
      </div>
      <div className="choice" role="group" aria-label={t('Language of the message')}>
        <button type="button" className={language === 'en' ? 'on' : ''} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</button>
        <button type="button" className={language === 'ml' ? 'on' : ''} aria-pressed={language === 'ml'} onClick={() => setLanguage('ml')}>മലയാളം</button>
      </div>
      <textarea readOnly rows={7} value={words} aria-label={t('The message')} />
      <Problem text={settings.error || error} />
      <button type="button" className="primary" disabled={busy || !words} onClick={send}>{t('Share')}</button>
    </Sheet>
  )
}

/** The shop's UPI QR with exactly what the customer owes filled in. Made on the phone; nothing is sent anywhere. */
function QrSheet({ session, name, amount, onClose }: { session: Session; name: string; amount: number; onClose: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [qr, setQr] = useState('')
  const settings = useLoad(() => getSettings(shop.ctx), [shop])
  const upiId = settings.value?.upiId ?? ''
  const payee = settings.value ? settings.value.upiName || settings.value.storeName : ''
  const ready = isValidUpiId(upiId)
  useEffect(() => {
    let live = true
    if (!ready) return undefined
    void import('qrcode').then((QRCode) => QRCode.toDataURL(upiPayLink(upiId, payee, amount, payee), { margin: 1, width: 240 })).then((url) => { if (live) setQr(url) }, () => undefined)
    return () => { live = false }
  }, [ready, upiId, payee, amount])
  return (
    <Sheet title={t('UPI QR code')} onClose={onClose}>
      <p>{name} · {t('owes {amount}', { amount: rupees(amount, true) })}</p>
      {ready
        ? (qr ? <img className="qr" src={qr} alt={t('UPI QR code for {amount}', { amount: rupees(amount, true) })} /> : <p className="hint">{t('Please wait…')}</p>)
        : settings.value && <p className="hint">{t('To show a QR code here, enter the shop’s UPI ID in More › Settings.')}</p>}
      {ready && <p className="hint center">{upiId}</p>}
    </Sheet>
  )
}

function TermsSheet({ session, row, rules, onClose }: { session: Session; row: DuesRow; rules: CreditRules; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [byDay, setByDay] = useState(row.payDay !== null)
  const [days, setDays] = useState(row.creditDays ? String(row.creditDays) : '')
  const [payDay, setPayDay] = useState(row.payDay ? String(row.payDay) : '')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await setCustomerTerms(shop.ctx, actor, row.customerId, byDay ? { payDay: toNumber(payDay) } : { creditDays: toNumber(days), payDay: null })
      onClose()
    })
  }
  return (
    <Sheet title={t('Payment terms')} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="choice" role="group" aria-label={t('Pays')}>
          <button type="button" className={byDay ? '' : 'on'} aria-pressed={!byDay} onClick={() => setByDay(false)}>{t('Some days after each bill')}</button>
          <button type="button" className={byDay ? 'on' : ''} aria-pressed={byDay} onClick={() => setByDay(true)}>{t('Monthly, by a day')}</button>
        </div>
        {byDay
          ? <NumberInput label={t('Day of the next month (1 to 28)')} value={payDay} onChange={setPayDay} min={1} step="1" />
          : <NumberInput label={t('Days to pay (0 = the shop’s usual {days} days)', { days: rules.defaultDays })} value={days} onChange={setDays} step="1" placeholder="0" />}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

/** Asks for the reason, then takes back a payment (Manager) or a write-off (owner) with an opposite row. */
function UndoSheet({ session, row, onClose }: { session: Session; row: CustomerLedgerEntry; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [reason, setReason] = useState('')
  const { busy, error, run } = useAction()
  const payment = row.kind === 'payment'

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (payment) await reversePayment(shop.ctx, actor, row.id, reason)
      else await undoWriteOff(shop.ctx, actor, row.id, reason)
      onClose()
    })
  }
  return (
    <Sheet title={payment ? t('Remove this payment') : t('Undo this write-off')} onClose={onClose}>
      <p>{shortTime(row.at)} · {rupees(-row.amount, true)}{row.method ? ` · ${t(METHODS[row.method] ?? row.method)}` : ''}</p>
      <p className="warn">{payment ? t('The customer will owe this money again. Cash goes out of today’s register.') : t('The customer will owe this money again.')}</p>
      <form onSubmit={submit}>
        <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} required={payment} autoFocus /></label>
        <Problem text={error} />
        <button className="danger" type="submit" disabled={busy}>{busy ? t('Please wait…') : payment ? t('Remove this payment') : t('Undo this write-off')}</button>
      </form>
    </Sheet>
  )
}

// One customer's credit -------------------------------------------------------------

type CreditSheet = 'none' | 'collect' | 'promise' | 'remind' | 'qr' | 'terms'

/** One customer's dues: open bills with due dates, payer tag, promise, reminder, QR, statement, buying so far, and the account with its corrections. */
export function CustomerCredit({ session, id, onClose }: { session: Session; id: string; onClose: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [sheet, setSheet] = useState<CreditSheet>('none')
  const [undo, setUndo] = useState<CustomerLedgerEntry | null>(null)
  const data = useLoad(async () => {
    const [customer, dues, ledger, panel, settings] = await Promise.all([getCustomer(shop.ctx, id), customerDues(shop.ctx, id), customerLedger(shop.ctx, id, 200), customerPanel(shop.ctx, id), getSettings(shop.ctx)])
    return { customer, dues, ledger, panel, settings }
  }, [shop, id, sheet, undo])
  const { error, run } = useAction()
  const customer = data.value?.customer
  const dues = data.value?.dues

  if (!customer || !dues || !data.value) return <Screen title={t('Customer')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : t('This customer no longer exists.')}</p></Screen>
  const { ledger, panel, settings } = data.value
  const row = dues.row

  function printStatement() {
    if (!customer) return
    void run(async () => {
      const all = await customerLedger(shop.ctx, id, 500)
      const html = statementHtml(t, { shopName: settings.storeName, shopPhone: settings.phone, customer, printedOn: shop.ctx.now(), balance: customer.balance, ledger: all.reverse(), open: row.open })
      await shop.platform.files.printHtml(html, t('Account statement'))
    })
  }

  const terms = row.payDay ? t('Pays by day {day} of the next month', { day: row.payDay }) : t('Pays within {days} days of a bill', { days: row.creditDays || dues.rules.defaultDays })
  return (
    <Screen title={customer.name} onBack={onClose}>
      <div className={`tile ${customer.balance > 0 ? 'warn-tile' : ''}`}>
        <span>{customer.balance >= 0 ? t('Owes') : t('Advance with the shop')}</span>
        <strong>{rupees(Math.abs(customer.balance), true)}</strong>
        <small>{[
          row.rating ? t(TAG_NAMES[row.rating]) : '',
          row.age.overdue > 0 ? t('{amount} past the due date, {days} days late', { amount: rupees(row.age.overdue), days: row.age.oldestOverdueDays }) : '',
          customer.creditLimit > 0 ? t('limit {amount}', { amount: rupees(customer.creditLimit) }) : '',
          row.suggestedLimit ? t('suggested limit {amount}', { amount: rupees(row.suggestedLimit) }) : '',
        ].filter(Boolean).join(' · ')}</small>
      </div>
      {row.stopped && <p className="warn">{t('New credit is stopped for this customer until the old bill is paid.')}</p>}
      <Problem text={data.error || error} />
      <button type="button" className="primary" onClick={() => setSheet('collect')}>{t('Money received')}</button>
      {row.owes > 0 && (
        <>
          <div className="pair">
            <button type="button" onClick={() => setSheet('promise')}>{t('Promise')}</button>
            <button type="button" onClick={() => setSheet('remind')}>{t('Send a reminder')}</button>
          </div>
          <div className="pair">
            <button type="button" onClick={() => setSheet('qr')}>{t('UPI QR code')}</button>
            <button type="button" onClick={printStatement}>{t('Print the statement')}</button>
          </div>
        </>
      )}
      {row.owes <= 0 && <button type="button" onClick={printStatement}>{t('Print the statement')}</button>}
      {row.promise && <p className="hint">{promiseLine(t, row.promise)}{row.promise.note ? ` · ${row.promise.note}` : ''}</p>}

      {row.open.length > 0 && (
        <section>
          <h2>{t('Unpaid bills, oldest first')}</h2>
          <div className="list">
            {row.open.map((bill, index) => (
              <div key={`${bill.invoiceId ?? 'open'}-${index}`} className="row plain">
                <span><strong>{bill.number ?? t(KIND_NAMES[bill.kind] ?? bill.kind)}</strong><small>{dayText(bill.date)} · {bill.overdueDays > 0 ? t('{days} days late', { days: bill.overdueDays }) : t('due {date}', { date: dayText(bill.dueDate) })}</small></span>
                <span className="owes">{rupees(bill.due, true)}</span>
              </div>
            ))}
          </div>
          <AgeBar age={row.age} />
        </section>
      )}

      <section>
        <h2>{t('Payment terms')}</h2>
        <div className="row plain">
          <span><strong>{terms}</strong>{row.avgDaysToPay !== null && <small>{t('Takes {days} days to pay, on average', { days: row.avgDaysToPay })}</small>}</span>
          {isSeniorUser(user) && <button type="button" className="chip" onClick={() => setSheet('terms')}>{t('Change')}</button>}
        </div>
      </section>

      <section>
        <h2>{t('Buying so far')}</h2>
        <dl className="sums">
          <dt>{t('Bills')}</dt><dd>{panel.bills}</dd>
          <dt>{t('Bought in all')}</dt><dd>{rupees(panel.bought)}</dd>
          <dt>{t('Average bill')}</dt><dd>{rupees(panel.averageBill)}</dd>
          <dt>{t('Last bill')}</dt><dd>{panel.lastBill ? dayText(panel.lastBill) : '—'}</dd>
        </dl>
        {panel.months.length > 0 && <h2>{t('Bills by month')}</h2>}
        <div className="list">
          {panel.months.map((month) => <div key={month.month} className="row plain"><span><strong>{monthText(month.month)}</strong><small>{t('{count} bills', { count: month.bills })}</small></span><span>{rupees(month.total)}</span></div>)}
        </div>
      </section>

      <section>
        <h2>{t('Account')}</h2>
        <div className="list">
          {ledger.map((entry) => {
            const mark = dues.undone[entry.id]
            const mayRemove = !mark && entry.amount < 0 && ((entry.kind === 'payment' && isSeniorUser(user)) || (entry.kind === 'write_off' && isAdmin(user)))
            return (
              <div key={entry.id} className={`row plain ${mark === 'undone' ? 'off' : ''}`}>
                <span>
                  <strong>{t(ledgerName(entry))}{entry.invoiceNumber ? ` ${entry.invoiceNumber}` : ''}</strong>
                  <small>{shortTime(entry.at)}{entry.method ? ` · ${t(METHODS[entry.method] ?? entry.method)}` : ''}{entry.note ? ` · ${entry.note}` : ''}{mark === 'undone' ? ` · ${t('Taken back')}` : ''}</small>
                  {mayRemove && <button type="button" className="quiet" onClick={() => setUndo(entry)}>{entry.kind === 'payment' ? t('Remove this payment') : t('Undo this write-off')}</button>}
                </span>
                <span className="right"><span className={entry.amount > 0 ? 'owes' : 'paid'}>{entry.amount > 0 ? '+' : '−'}{rupees(Math.abs(entry.amount), true)}</span><small>{rupees(entry.balance, true)}</small></span>
              </div>
            )
          })}
          {ledger.length === 0 && <p className="hint">{t('Nothing on the account yet.')}</p>}
        </div>
      </section>

      {sheet === 'collect' && <CollectSheet session={session} customer={customer} onClose={() => setSheet('none')} />}
      {sheet === 'promise' && <PromiseSheet session={session} customer={{ id, name: customer.name, owes: row.owes }} promise={row.promise} onClose={() => setSheet('none')} />}
      {sheet === 'remind' && <ReminderSheet session={session} row={row} onClose={() => setSheet('none')} />}
      {sheet === 'qr' && <QrSheet session={session} name={customer.name} amount={row.owes} onClose={() => setSheet('none')} />}
      {sheet === 'terms' && <TermsSheet session={session} row={row} rules={dues.rules} onClose={() => setSheet('none')} />}
      {undo && <UndoSheet session={session} row={undo} onClose={() => setUndo(null)} />}
    </Screen>
  )
}

// Tiles and work on several customers ------------------------------------------------

type ToolTab = 'owing' | 'overLimit' | 'days' | 'notSeen' | 'limit' | 'merge'

/** The customer tiles (who owes, over the limit, birthdays this week, not seen in 60 days), one credit limit for several, and merging duplicates. */
export function CustomerTools({ session, onBack, onOpen }: { session: Session; onBack: () => void; onOpen: (customerId: string) => void }) {
  const { t, lang } = useLang()
  const { shop, user, actor } = session
  const [tab, setTab] = useState<ToolTab>('owing')
  const [turn, setTurn] = useState(0)
  const [ticked, setTicked] = useState<string[]>([])
  const [limit, setLimit] = useState('')
  const [keep, setKeep] = useState<Record<number, string>>({})
  const [done, setDone] = useState('')
  const data = useLoad(async () => {
    const [tiles, owing, settings] = await Promise.all([customerTiles(shop.ctx), listCustomers(shop.ctx, { owing: true, sort: 'owes', limit: 500 }), getSettings(shop.ctx)])
    const everyone = tab === 'limit' ? await listCustomers(shop.ctx, { limit: 500 }) : []
    const groups = tab === 'merge' ? await duplicateCustomers(shop.ctx) : []
    return { tiles, owing, settings, everyone, groups }
  }, [shop, tab, turn])
  const { busy, error, run } = useAction()
  const tiles = data.value?.tiles

  const saveLimit = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const changed = await setCreditLimits(shop.ctx, actor, ticked, toNumber(limit))
      setDone(t('Credit limit set for {count} customers.', { count: changed }))
      setTicked([])
      setTurn((n) => n + 1)
    })
  }
  const merge = (kept: Customer, others: Customer[]) => {
    if (!window.confirm(t('Merge {count} records into {name}? Their bills and accounts move to {name}. This cannot be undone.', { count: others.length, name: kept.name }))) return
    void run(async () => {
      await mergeCustomers(shop.ctx, actor, kept.id, others.map((other) => other.id))
      setDone(t('Merged into {name}.', { name: kept.name }))
      setTurn((n) => n + 1)
    })
  }
  const wish = (name: string, kind: 'birthday' | 'anniversary') => void run(() => shop.platform.files.shareText(t('Wishes'), wishMessage(lang === 'ml' ? 'ml' : 'en', kind, name, data.value?.settings.storeName ?? '')))
  const tile = (id: ToolTab, label: string, count: number, small?: string) => (
    <button type="button" className={`tile ${tab === id ? 'warn-tile' : ''}`} aria-pressed={tab === id} onClick={() => { setTab(id); setDone('') }}><span>{label}</span><strong>{count}</strong>{small && <small>{small}</small>}</button>
  )
  const person = (id: string, name: string, small: string, right?: string) => (
    <button key={id} type="button" className="row" onClick={() => onOpen(id)}><span><strong>{name}</strong><small>{small}</small></span>{right && <span className="owes">{right}</span>}</button>
  )
  const nothing = <p className="hint center">{t('Nothing found.')}</p>

  return (
    <Screen title={t('About the customers')} onBack={onBack}>
      <Problem text={data.error || error} />
      {done && <p className="paid">{done}</p>}
      {tiles && (
        <div className="tiles">
          {tile('owing', t('Who owes'), tiles.owing.count, rupees(tiles.owing.amount))}
          {tile('overLimit', t('Over the limit'), tiles.overLimit.length)}
          {tile('days', t('Birthdays this week'), tiles.specialDays.length)}
          {tile('notSeen', t('Not seen in 60 days'), tiles.notSeen.length)}
        </div>
      )}
      <div className="pair">
        {isSeniorUser(user) && <button type="button" className={tab === 'limit' ? 'on' : ''} onClick={() => { setTab('limit'); setDone('') }}>{t('Credit limit for several')}</button>}
        {isAdmin(user) && <button type="button" className={tab === 'merge' ? 'on' : ''} onClick={() => { setTab('merge'); setDone('') }}>{t('Merge duplicates')}</button>}
      </div>

      {tiles && tab === 'owing' && <div className="list">{(data.value?.owing ?? []).map((c) => person(c.id, c.name, [c.phone, c.area].filter(Boolean).join(' · '), rupees(c.balance, true)))}{data.value?.owing.length === 0 && nothing}</div>}
      {tiles && tab === 'overLimit' && <div className="list">{tiles.overLimit.map((c) => person(c.id, c.name, t('{amount} over the limit', { amount: rupees(c.overBy) }), rupees(c.balance, true)))}{tiles.overLimit.length === 0 && nothing}</div>}
      {tiles && tab === 'notSeen' && <div className="list">{tiles.notSeen.map((c) => person(c.id, c.name, t('Last bill {days} days ago', { days: c.days }), c.balance > 0 ? rupees(c.balance, true) : undefined))}{tiles.notSeen.length === 0 && nothing}</div>}
      {tiles && tab === 'days' && (
        <div className="list">
          {tiles.specialDays.map((day) => (
            <div key={`${day.id}-${day.kind}`} className="row plain">
              <span><strong>{day.name}</strong><small>{day.kind === 'birthday' ? t('Birthday') : t('Anniversary')} · {day.days === 0 ? t('Today') : day.days === 1 ? t('Tomorrow') : t('in {days} days', { days: day.days })}</small></span>
              <button type="button" className="chip" disabled={busy} onClick={() => wish(day.name, day.kind)}>{t('Send wishes')}</button>
            </div>
          ))}
          {tiles.specialDays.length === 0 && nothing}
        </div>
      )}

      {tab === 'limit' && (
        <form onSubmit={saveLimit}>
          <NumberInput label={t('Credit limit (₹, 0 = no limit)')} value={limit} onChange={setLimit} placeholder="0" />
          <div className="list">
            {(data.value?.everyone ?? []).map((c) => (
              <label key={c.id} className="check"><input type="checkbox" checked={ticked.includes(c.id)} onChange={(e) => setTicked(e.target.checked ? [...ticked, c.id] : ticked.filter((x) => x !== c.id))} /><span>{c.name}{c.creditLimit > 0 ? ` · ${t('limit {amount}', { amount: rupees(c.creditLimit) })}` : ''}</span></label>
            ))}
          </div>
          <button className="primary" type="submit" disabled={busy || ticked.length === 0}>{t('Set the limit for {count} customers', { count: ticked.length })}</button>
        </form>
      )}

      {tab === 'merge' && (
        <div className="list">
          {(data.value?.groups ?? []).map((group, index) => {
            const keptId = keep[index] ?? group.customers[0].id
            const kept = group.customers.find((c) => c.id === keptId) ?? group.customers[0]
            return (
              <section key={group.customers.map((c) => c.id).join(' ')} role="group" aria-label={kept.name}>
                <p className="hint">{group.same === 'phone' ? t('The same phone number. Tick the record to keep.') : t('The same name. Tick the record to keep.')}</p>
                {group.customers.map((c) => (
                  <label key={c.id} className="check"><input type="radio" name={`keep-${index}`} checked={c.id === kept.id} onChange={() => setKeep({ ...keep, [index]: c.id })} /><span>{c.name}{c.phone ? ` · ${c.phone}` : ''}{c.area ? ` · ${c.area}` : ''}{c.balance > 0 ? ` · ${t('owes {amount}', { amount: rupees(c.balance, true) })}` : ''}</span></label>
                ))}
                <button type="button" className="danger" disabled={busy} onClick={() => merge(kept, group.customers.filter((c) => c.id !== kept.id))}>{t('Merge into {name}', { name: kept.name })}</button>
              </section>
            )
          })}
          {data.value && data.value.groups.length === 0 && <p className="hint center">{t('No two records look like the same person.')}</p>}
        </div>
      )}
    </Screen>
  )
}
