/*
 * Money customers owe: which bills are still open and how old they are, when
 * each is due under the customer's payment terms, promises to pay, a simple
 * rating, and the words of reminders and payment receipts.
 *
 * What a customer owes in all is kept on the customer. Payments are not tied
 * to bills (except money collected for one bill on delivery), so the open
 * bills are worked out here: a payment clears the oldest bill first, which
 * leaves the balance sitting on the newest bills.
 */

const DAY = 86_400_000
const round = (value: number) => Math.round((Number(value) || 0) * 100) / 100
const pad = (n: number) => String(n).padStart(2, '0')

/** "YYYY-MM-DD" of a local date. */
export const dayKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const utcOf = (day: string | null | undefined) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day ?? ''))
  if (!match) return null
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(time) ? null : time
}
/** Whole days from one day to another (negative when `to` is earlier). */
export function daysFrom(from: string, to: string): number {
  const a = utcOf(from)
  const b = utcOf(to)
  return a === null || b === null ? 0 : Math.round((b - a) / DAY)
}
export function addDays(day: string, days: number): string {
  const time = utcOf(day)
  if (time === null) return day
  return new Date(time + days * DAY).toISOString().slice(0, 10)
}
export function isDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && utcOf(value) !== null && new Date(utcOf(value) as number).toISOString().slice(0, 10) === value
}

// ---------- Rules and terms ----------

export interface CreditRules {
  /** Days a customer has to pay a credit bill when they have no terms of their own. */
  defaultDays: number
  /** New credit needs a Manager once the oldest overdue bill is this many days late (0 = never stopped). */
  blockDays: number
  /** A customer reminded within this many days is not ticked for another reminder. */
  reminderGapDays: number
}
export const DEFAULT_CREDIT_RULES: CreditRules = { defaultDays: 30, blockDays: 0, reminderGapDays: 7 }
export const MAX_CREDIT_DAYS = 365

export interface CreditTerms {
  /** Days to pay; 0 = the shop's usual days. */
  creditDays: number
  /** Pays by this day of the following month (1–28); null = by days. */
  payDay: number | null
}

export function cleanCreditRules(input: Partial<Record<keyof CreditRules, unknown>>, current: CreditRules = DEFAULT_CREDIT_RULES): CreditRules {
  const whole = (value: unknown, fallback: number) => (value === undefined || value === null || value === '' ? fallback : Number(value))
  const next = { defaultDays: whole(input.defaultDays, current.defaultDays), blockDays: whole(input.blockDays, current.blockDays), reminderGapDays: whole(input.reminderGapDays, current.reminderGapDays) }
  if (!Number.isInteger(next.defaultDays) || next.defaultDays < 1 || next.defaultDays > MAX_CREDIT_DAYS) throw new Error(`Days to pay must be a whole number from 1 to ${MAX_CREDIT_DAYS}.`)
  if (!Number.isInteger(next.blockDays) || next.blockDays < 0 || next.blockDays > MAX_CREDIT_DAYS) throw new Error(`Days late before credit is stopped must be from 0 (never) to ${MAX_CREDIT_DAYS}.`)
  if (!Number.isInteger(next.reminderGapDays) || next.reminderGapDays < 0 || next.reminderGapDays > 60) throw new Error('Days between reminders must be from 0 to 60.')
  return next
}

export function cleanCreditTerms(input: { creditDays?: unknown; payDay?: unknown }): CreditTerms {
  const payDay = input.payDay === null || input.payDay === undefined || input.payDay === '' || Number(input.payDay) === 0 ? null : Number(input.payDay)
  if (payDay !== null && (!Number.isInteger(payDay) || payDay < 1 || payDay > 28)) throw new Error('The pay day must be a day of the month from 1 to 28.')
  const creditDays = payDay !== null || input.creditDays === undefined || input.creditDays === null || input.creditDays === '' ? 0 : Number(input.creditDays)
  if (!Number.isInteger(creditDays) || creditDays < 0 || creditDays > MAX_CREDIT_DAYS) throw new Error(`Days to pay must be a whole number from 0 (the shop's usual days) to ${MAX_CREDIT_DAYS}.`)
  return { creditDays, payDay }
}

/** The day a credit bill of `billDay` is due. */
export function dueDay(billDay: string, terms: CreditTerms | null | undefined, rules: CreditRules = DEFAULT_CREDIT_RULES): string {
  if (terms?.payDay) {
    const match = /^(\d{4})-(\d{2})/.exec(billDay)
    if (match) {
      const next = new Date(Date.UTC(Number(match[1]), Number(match[2]), terms.payDay)) // month index + 1 = the month after
      return next.toISOString().slice(0, 10)
    }
  }
  const days = terms?.creditDays && terms.creditDays > 0 ? terms.creditDays : rules.defaultDays
  return addDays(billDay, days)
}

/** The days used for a customer, to compare with how long they take. */
export const termDays = (terms: CreditTerms | null | undefined, rules: CreditRules = DEFAULT_CREDIT_RULES) => (terms?.payDay ? 30 : terms?.creditDays && terms.creditDays > 0 ? terms.creditDays : rules.defaultDays)

// ---------- Open bills and their age ----------

export interface DueBillInput {
  id: number
  ref: string
  /** Bill day, "YYYY-MM-DD". */
  date: string
  /** What the bill itself still shows as unpaid. */
  due: number
}

export interface OpenBill {
  /** null = a balance with no bill behind it (set by hand, or older than the bills kept). */
  id: number | null
  ref: string
  date: string | null
  open: number
  dueDate: string | null
  ageDays: number | null
  /** Days past the due date (0 = not late). */
  overdueDays: number
}

export interface Ageing {
  total: number
  /** By the age of the bill: 0–30, 31–60, 61–90, over 90 days, and a balance with no bill. */
  d30: number
  d60: number
  d90: number
  older: number
  noBill: number
  /** Past its due date. */
  overdue: number
  oldestDays: number | null
  oldestOverdueDays: number
  /** The next due date among bills not yet late. */
  nextDue: string | null
}

/**
 * The bills the balance sits on, oldest first. The newest bills are taken
 * first, each up to what it still shows unpaid; anything left has no bill.
 */
export function openBills(owes: number, bills: DueBillInput[], terms: CreditTerms | null | undefined, rules: CreditRules, today: string): OpenBill[] {
  let left = Math.max(0, round(owes))
  const newestFirst = bills.filter((bill) => round(bill.due) > 0.004 && utcOf(bill.date) !== null).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
  const open: OpenBill[] = []
  for (const bill of newestFirst) {
    if (left <= 0.004) break
    const amount = Math.min(round(bill.due), left)
    left = round(left - amount)
    const date = bill.date.slice(0, 10)
    const dueDate = dueDay(date, terms, rules)
    open.push({ id: bill.id, ref: bill.ref, date, open: amount, dueDate, ageDays: Math.max(0, daysFrom(date, today)), overdueDays: Math.max(0, daysFrom(dueDate, today)) })
  }
  open.reverse()
  if (left > 0.004) open.unshift({ id: null, ref: '', date: null, open: left, dueDate: null, ageDays: null, overdueDays: 0 })
  return open
}

export function ageing(open: OpenBill[]): Ageing {
  const result: Ageing = { total: 0, d30: 0, d60: 0, d90: 0, older: 0, noBill: 0, overdue: 0, oldestDays: null, oldestOverdueDays: 0, nextDue: null }
  for (const bill of open) {
    result.total += bill.open
    if (bill.ageDays === null) result.noBill += bill.open
    else if (bill.ageDays <= 30) result.d30 += bill.open
    else if (bill.ageDays <= 60) result.d60 += bill.open
    else if (bill.ageDays <= 90) result.d90 += bill.open
    else result.older += bill.open
    if (bill.ageDays !== null && (result.oldestDays === null || bill.ageDays > result.oldestDays)) result.oldestDays = bill.ageDays
    if (bill.overdueDays > 0) {
      result.overdue += bill.open
      result.oldestOverdueDays = Math.max(result.oldestOverdueDays, bill.overdueDays)
    } else if (bill.dueDate && (!result.nextDue || bill.dueDate < result.nextDue)) result.nextDue = bill.dueDate
  }
  for (const key of ['total', 'd30', 'd60', 'd90', 'older', 'noBill', 'overdue'] as const) result[key] = round(result[key])
  return result
}

/** New credit needs a Manager: the oldest overdue bill is later than the shop allows. */
export const creditStopped = (age: Pick<Ageing, 'oldestOverdueDays'>, rules: CreditRules) => rules.blockDays > 0 && age.oldestOverdueDays > rules.blockDays

// ---------- Promises to pay and follow-ups ----------

export type PromiseStored = 'open' | 'done' | 'cancelled' | 'replaced'
/** open = date not reached; today; missed = date passed, not paid; kept = paid by the date; late = paid after it. */
export type PromiseState = 'open' | 'today' | 'missed' | 'kept' | 'late' | 'done' | 'cancelled' | 'replaced'

export interface PromiseInput {
  /** 0 = only a day to call again. */
  amount: number
  promiseDate: string
  status: PromiseStored
  /** Day it was written down. */
  createdDay: string
}

/** `payments`: the customer's payments, each with its day. */
export function promiseState(promise: PromiseInput, payments: Array<{ date: string; amount: number }>, today: string): PromiseState {
  if (promise.status !== 'open') return promise.status
  if (promise.amount > 0.004) {
    const since = payments.filter((payment) => payment.date >= promise.createdDay)
    const byDate = since.filter((payment) => payment.date <= promise.promiseDate).reduce((sum, payment) => sum + payment.amount, 0)
    if (byDate + 0.004 >= promise.amount) return 'kept'
    if (since.reduce((sum, payment) => sum + payment.amount, 0) + 0.004 >= promise.amount) return 'late'
  }
  if (promise.promiseDate < today) return 'missed'
  return promise.promiseDate === today ? 'today' : 'open'
}

/** Still needs someone to act today. */
export const needsFollowUp = (state: PromiseState | null | undefined) => state === 'today' || state === 'missed'

export const MAX_PROMISE_NOTE = 200

export function cleanPromise(input: { amount?: unknown; promiseDate?: unknown; note?: unknown }, owes: number, today: string): { amount: number; promiseDate: string; note: string } {
  const amount = input.amount === undefined || input.amount === null || input.amount === '' ? 0 : round(Number(input.amount))
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter the amount promised, or leave it empty for a day to call again.')
  if (amount > round(owes) + 0.004) throw new Error(`The amount promised is more than the customer owes (₹${round(owes).toFixed(2)}).`)
  if (!isDay(input.promiseDate)) throw new Error('Choose the day.')
  if (input.promiseDate < today) throw new Error('The day cannot be in the past.')
  if (daysFrom(today, input.promiseDate) > 366) throw new Error('The day can be at most one year from today.')
  return { amount, promiseDate: input.promiseDate, note: String(input.note ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_PROMISE_NOTE) }
}

// ---------- Rating ----------

export type CreditRating = 'good' | 'slow' | 'risky'

export interface RatingInput {
  /** Credit bills ever taken. */
  creditBills: number
  avgDaysToPay: number | null
  oldestOverdueDays: number
  /** Promises not paid by their day, in the last six months. */
  brokenPromises: number
  termDays: number
}

/** null = never bought on credit, so nothing to judge. */
export function creditRating(input: RatingInput): CreditRating | null {
  if (!input.creditBills && input.oldestOverdueDays <= 0 && !input.brokenPromises) return null
  if (input.oldestOverdueDays > 60 || input.brokenPromises >= 2 || (input.avgDaysToPay !== null && input.avgDaysToPay > Math.max(60, input.termDays * 2))) return 'risky'
  if (input.oldestOverdueDays > 0 || input.brokenPromises === 1 || (input.avgDaysToPay !== null && input.avgDaysToPay > input.termDays)) return 'slow'
  return 'good'
}

/** A credit limit to suggest from what they buy in a month (rounded to ₹500); null when there is nothing to go on. */
export function suggestedLimit(rating: CreditRating | null, monthlySpend: number): number | null {
  const spend = Number(monthlySpend) || 0
  if (!rating || spend <= 0) return null
  const factor = rating === 'good' ? 1.5 : rating === 'slow' ? 1 : 0.5
  return Math.max(500, Math.round((spend * factor) / 500) * 500)
}

// ---------- Ledger (khata) ----------

export type LedgerKind = 'bill' | 'payment' | 'return' | 'writeoff'
export interface LedgerEntry {
  date: string
  kind: LedgerKind
  ref: string
  amount: number
  /** For a payment: how it was paid. */
  method?: string
  note?: string
}
export interface LedgerLine extends LedgerEntry {
  /** What they owe after this line; below zero = advance held for them. */
  balance: number
}
export interface Ledger {
  from: string
  to: string
  opening: number
  lines: LedgerLine[]
  closing: number
  billed: number
  paid: number
}

const KIND_ORDER: Record<LedgerKind, number> = { bill: 0, return: 1, payment: 2, writeoff: 3 }

/**
 * Lines of `from`..`to` with a running balance. `balanceNow` is what they owe
 * today less any advance; the balances are worked back from it, so a balance
 * set by hand is still counted.
 */
export function buildLedger(balanceNow: number, entries: LedgerEntry[], from: string, to: string): Ledger {
  const signed = (entry: LedgerEntry) => (entry.kind === 'bill' ? entry.amount : -entry.amount)
  const sorted = entries
    .filter((entry) => entry.date >= from && round(entry.amount) > 0)
    .map((entry) => ({ ...entry, amount: round(entry.amount) }))
    .sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
  const after = sorted.filter((entry) => entry.date > to)
  const within = sorted.filter((entry) => entry.date <= to)
  const closing = round(round(balanceNow) - after.reduce((sum, entry) => sum + signed(entry), 0))
  const opening = round(closing - within.reduce((sum, entry) => sum + signed(entry), 0))
  let balance = opening
  const lines = within.map((entry) => {
    balance = round(balance + signed(entry))
    return { ...entry, balance }
  })
  return {
    from, to, opening, lines, closing,
    billed: round(within.filter((entry) => entry.kind === 'bill').reduce((sum, entry) => sum + entry.amount, 0)),
    paid: round(within.filter((entry) => entry.kind === 'payment').reduce((sum, entry) => sum + entry.amount, 0)),
  }
}

// ---------- Payments: advance ----------

/** How a payment is split when the customer may pay more than they owe: the extra is kept as advance. */
export function splitPayment(amount: number, owes: number): { toDues: number; toAdvance: number } {
  const paid = Math.max(0, round(amount))
  const toDues = Math.min(paid, Math.max(0, round(owes)))
  return { toDues: round(toDues), toAdvance: round(paid - toDues) }
}

export const MAX_ADVANCE = 200_000

// ---------- Write-off ----------

export const MAX_WRITEOFF_REASON = 200
export function cleanWriteOff(input: { amount?: unknown; reason?: unknown }, owes: number): { amount: number; reason: string } {
  const amount = round(Number(input.amount))
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter the amount to write off (more than ₹0).')
  if (amount > round(owes) + 0.004) throw new Error(`The customer owes ₹${round(owes).toFixed(2)}. Write off that much or less.`)
  const reason = String(input.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_WRITEOFF_REASON)
  if (reason.length < 3) throw new Error('Give the reason for writing this off.')
  return { amount, reason }
}

// ---------- Words sent to the customer ----------

export type ReminderLevel = 'gentle' | 'firm' | 'final'
export type ReminderLanguage = 'en' | 'ml'
export const REMINDER_LEVELS: ReminderLevel[] = ['gentle', 'firm', 'final']

const rupees = (value: number) => `₹${round(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name.trim()

export interface ReminderInput {
  level: ReminderLevel
  language: ReminderLanguage
  customerName: string
  shopName: string
  shopPhone?: string | null
  owes: number
  overdue: number
  oldestOverdueDays: number
  upiId?: string | null
}

/** The next reminder to offer after the ones already sent for this debt. */
export function nextReminderLevel(last: ReminderLevel | null | undefined, oldestOverdueDays: number): ReminderLevel {
  if (!last) return oldestOverdueDays > 60 ? 'firm' : 'gentle'
  return last === 'gentle' ? 'firm' : 'final'
}

export function duesReminderText(input: ReminderInput): string {
  const name = firstName(input.customerName)
  const late = input.overdue > 0.004 && input.oldestOverdueDays > 0
  const lines: string[] = []
  if (input.language === 'ml') {
    lines.push(`നമസ്കാരം ${name},`)
    if (input.level === 'gentle') {
      lines.push(`${input.shopName}-ൽ നിന്നുള്ള ഓർമ്മപ്പെടുത്തൽ: നിങ്ങളുടെ അക്കൗണ്ടിൽ *${rupees(input.owes)}* അടയ്ക്കാനുണ്ട്${late ? ` (ഇതിൽ ${rupees(input.overdue)} അടയ്ക്കേണ്ട തീയതി കഴിഞ്ഞു)` : ''}.`)
    } else if (input.level === 'firm') {
      lines.push(`${input.shopName}-ലെ നിങ്ങളുടെ അക്കൗണ്ടിൽ *${rupees(input.owes)}* ബാക്കിയുണ്ട്${late ? `; ${rupees(input.overdue)} അടയ്ക്കേണ്ട തീയതി കഴിഞ്ഞ് ${input.oldestOverdueDays} ദിവസമായി` : ''}. ഈ ആഴ്ച തന്നെ അടയ്ക്കാൻ അഭ്യർത്ഥിക്കുന്നു.`)
    } else {
      lines.push(`${input.shopName}-ലെ നിങ്ങളുടെ അക്കൗണ്ടിൽ *${rupees(input.owes)}* ഇപ്പോഴും ബാക്കിയാണ്${late ? ` (${input.oldestOverdueDays} ദിവസം വൈകി)` : ''}. ഇത് അടയ്ക്കുന്നതുവരെ കടമായി സാധനം നൽകാൻ കഴിയില്ല. ദയവായി ഉടൻ അടയ്ക്കുക.`)
    }
    lines.push(input.upiId ? `UPI വഴി ${input.upiId} എന്നതിലേക്കോ കടയിൽ നേരിട്ടോ അടയ്ക്കാം.` : 'കടയിൽ വരുമ്പോൾ അടയ്ക്കാം.')
    lines.push(`നന്ദി!${input.shopPhone ? ` സംശയങ്ങൾക്ക് വിളിക്കുക: ${input.shopPhone}.` : ''}`)
    return lines.join('\n')
  }
  lines.push(`Hello ${name},`)
  if (input.level === 'gentle') {
    lines.push(`This is a reminder from ${input.shopName}: your account shows *${rupees(input.owes)}* due${late ? ` (${rupees(input.overdue)} of it is past its due date)` : ''}.`)
  } else if (input.level === 'firm') {
    lines.push(`Your account at ${input.shopName} still shows *${rupees(input.owes)}* due${late ? `; ${rupees(input.overdue)} is ${input.oldestOverdueDays} day${input.oldestOverdueDays === 1 ? '' : 's'} past its due date` : ''}. Please pay it this week.`)
  } else {
    lines.push(`Your account at ${input.shopName} still shows *${rupees(input.owes)}* due${late ? `, ${input.oldestOverdueDays} day${input.oldestOverdueDays === 1 ? '' : 's'} late` : ''}. We cannot give more goods on credit until it is paid. Please pay it now.`)
  }
  lines.push(input.upiId ? `You can pay by UPI to ${input.upiId}, or at the counter.` : 'You can pay at the counter on your next visit.')
  lines.push(`Thank you!${input.shopPhone ? ` For any question, call ${input.shopPhone}.` : ''}`)
  return lines.join('\n')
}

const METHOD_WORDS: Record<string, string> = { cash: 'cash', upi: 'UPI', card: 'card', cheque: 'cheque' }

/** A short receipt for money paid towards dues, to send on WhatsApp. */
export function paymentReceiptText(input: { shopName: string; shopPhone?: string | null; customerName: string; amount: number; method?: string | null; date: string; receiptNo: number; owesAfter: number; advanceAfter: number }): string {
  const method = METHOD_WORDS[String(input.method ?? '').toLowerCase()]
  const lines = [
    `*${input.shopName}*`,
    `Receipt R-${input.receiptNo} · ${input.date}`,
    `Received with thanks from ${input.customerName}: *${rupees(input.amount)}*${method ? ` by ${method}` : ''}.`,
    input.advanceAfter > 0.004 ? `Advance kept for you: ${rupees(input.advanceAfter)}.` : input.owesAfter > 0.004 ? `Balance still due: ${rupees(input.owesAfter)}.` : 'Your account is now clear.',
  ]
  if (input.shopPhone) lines.push(`Ph: ${input.shopPhone}`)
  return lines.join('\n')
}

// ---------- Month by month ----------

export interface DuesMonth {
  /** "YYYY-MM" */
  month: string
  /** Put on credit in bills of the month. */
  credit: number
  collected: number
  returned: number
  writtenOff: number
}

/** The last `count` months, oldest first, ending with the month of `today`. */
export function lastMonths(today: string, count: number): string[] {
  const match = /^(\d{4})-(\d{2})/.exec(today)
  if (!match) return []
  const year = Number(match[1])
  const month = Number(match[2]) - 1
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - (count - 1 - index), 1))
    return date.toISOString().slice(0, 7)
  })
}

// ---------- What the screens are given ----------

export interface DuesPromise {
  id: number
  amount: number
  promiseDate: string
  note: string
  state: PromiseState
  createdBy: string
  createdDay: string
}

export interface DuesRow {
  customerId: number
  name: string
  phone: string
  area: string
  active: boolean
  owes: number
  advance: number
  creditLimit: number
  creditDays: number
  payDay: number | null
  age: Ageing
  lastPayment: { date: string; amount: number } | null
  promise: DuesPromise | null
  lastReminder: { date: string; level: ReminderLevel } | null
  rating: CreditRating | null
  suggestedLimit: number | null
  /** New credit needs a Manager. */
  stopped: boolean
}

export interface DuesOverview {
  today: string
  rules: CreditRules
  rows: DuesRow[]
  totals: Ageing & { customers: number; followUps: number; advance: number }
  months: DuesMonth[]
}

export interface CustomerLedgerView {
  row: DuesRow
  rules: CreditRules
  today: string
  ledger: Ledger
  open: OpenBill[]
  promises: DuesPromise[]
  reminders: Array<{ id: number; date: string; level: ReminderLevel; amount: number; by: string }>
  writeOffs: Array<{ id: number; date: string; amount: number; reason: string; by: string }>
  avgDaysToPay: number | null
  upiId: string
}

/** For the till: what to warn about when this customer buys on credit. */
export interface DuesBrief {
  customerId: number
  owes: number
  advance: number
  overdue: number
  oldestOverdueDays: number
  stopped: boolean
  blockDays: number
  promise: { amount: number; promiseDate: string; state: PromiseState } | null
}
