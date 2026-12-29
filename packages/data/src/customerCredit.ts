import {
  addDays, ageing, creditRating, creditStopped, daysFrom, DEFAULT_CREDIT_RULES, dueDay, isDay, lastMonths, MAX_CREDIT_DAYS, MAX_PROMISE_NOTE, needsFollowUp, nextReminderLevel, promiseState, REMINDER_LEVELS,
  suggestedLimit, termDays,
  type Ageing, type CreditRating, type CreditRules, type CreditTerms, type PromiseState, type PromiseStored, type ReminderLevel,
} from '@shop/core/customerDues'
import { upcomingSpecialDays, type SpecialDayKind } from '@shop/core/customerDates'
import { looseKey } from '@shop/core/productSearch'
import { logActivity } from './activity'
import { isSenior, localDay, openCashSessionId } from './bills'
import { inTransaction, insertRow, ShopError, softDelete, text, updateRow, type Actor, type Ctx } from './context'
import { addLedgerRow, customerBalance, getCustomer, updateCustomer, type Customer } from './customers'
import type { SqlValue } from './driver'
import { fromPaise, toPaise } from './units'

/*
 * Following up the money customers owe. Nothing here stores a balance: the
 * open bills, their age and their due dates are worked out from the rows of
 * customer_ledger every time, with everything the customer paid, returned or
 * was let off set against the oldest debt first.
 *
 * A payment entered by mistake and a write-off that is taken back are never
 * removed: an opposite ledger row is added and the pair is noted in
 * customer_ledger_undos, so that ageing can leave both rows out (the debt
 * keeps the age it had before the mistake).
 */

export type { Ageing, CreditRating, CreditRules, CreditTerms, PromiseState, ReminderLevel }

// The shop's credit rules ----------------------------------------------------------

export async function creditRules(ctx: Ctx): Promise<CreditRules> {
  const row = await ctx.db.get<{ default_days: number; block_days: number; reminder_gap_days: number }>(
    'SELECT default_days, block_days, reminder_gap_days FROM credit_rules WHERE deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1',
  )
  return row ? { defaultDays: row.default_days, blockDays: row.block_days, reminderGapDays: row.reminder_gap_days } : { ...DEFAULT_CREDIT_RULES }
}

const wholeNumber = (value: unknown): number => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN)

async function needSenior(ctx: Ctx, actor: Actor, sentence: string): Promise<void> {
  if (!(await isSenior(ctx, actor.id))) throw new ShopError(sentence)
}

async function isOwner(ctx: Ctx, userId: string | null): Promise<boolean> {
  if (!userId) return false
  return !!(await ctx.db.get("SELECT 1 AS yes FROM users WHERE id = ? AND role = 'Admin' AND active = 1 AND deleted_at IS NULL", [userId]))
}

/** Saves the rules that were given; the others stay. Manager or owner only. */
export async function saveCreditRules(ctx: Ctx, actor: Actor, rules: Partial<CreditRules>): Promise<CreditRules> {
  return inTransaction(ctx, async (tx) => {
    await needSenior(tx, actor, 'Only a Manager or the owner can change the credit rules.')
    const before = await creditRules(tx)
    const next: CreditRules = {
      defaultDays: rules.defaultDays === undefined ? before.defaultDays : wholeNumber(rules.defaultDays),
      blockDays: rules.blockDays === undefined ? before.blockDays : wholeNumber(rules.blockDays),
      reminderGapDays: rules.reminderGapDays === undefined ? before.reminderGapDays : wholeNumber(rules.reminderGapDays),
    }
    if (!Number.isInteger(next.defaultDays) || next.defaultDays < 1 || next.defaultDays > MAX_CREDIT_DAYS) throw new ShopError('Days to pay must be between 1 and 365.')
    if (!Number.isInteger(next.blockDays) || next.blockDays < 0 || next.blockDays > MAX_CREDIT_DAYS) throw new ShopError('Days late before credit is stopped must be between 0 and 365.')
    if (!Number.isInteger(next.reminderGapDays) || next.reminderGapDays < 0 || next.reminderGapDays > 60) throw new ShopError('Days between reminders must be between 0 and 60.')
    const values = { default_days: next.defaultDays, block_days: next.blockDays, reminder_gap_days: next.reminderGapDays }
    const existing = await tx.db.get<{ id: string }>('SELECT id FROM credit_rules WHERE deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1')
    if (existing) await updateRow(tx, 'credit_rules', existing.id, values)
    else await insertRow(tx, 'credit_rules', values)
    await logActivity(tx, actor, 'credit:rules', { from: before, to: next }, true)
    return next
  })
}

/** A customer's own payment terms: days after each bill, or a day of the following month. Both empty: the shop's usual days. */
export async function setCustomerTerms(ctx: Ctx, actor: Actor, customerId: string, terms: { creditDays?: number | null; payDay?: number | null }): Promise<CreditTerms> {
  return inTransaction(ctx, async (tx) => {
    await needSenior(tx, actor, 'Only a Manager or the owner can change payment terms.')
    const payDay = terms.payDay === null || terms.payDay === undefined || Number(terms.payDay) === 0 ? null : Number(terms.payDay)
    if (payDay !== null && (!Number.isInteger(payDay) || payDay < 1 || payDay > 28)) throw new ShopError('The pay day must be between 1 and 28.')
    // Paying by a day of the month takes the place of days after the bill.
    const creditDays = payDay !== null || terms.creditDays === null || terms.creditDays === undefined ? 0 : Number(terms.creditDays)
    if (!Number.isInteger(creditDays) || creditDays < 0 || creditDays > MAX_CREDIT_DAYS) throw new ShopError('Days to pay must be between 0 and 365.')
    await updateCustomer(tx, actor, customerId, { creditDays, payDay })
    return { creditDays, payDay }
  })
}

// Open bills, their age and due dates ------------------------------------------------

export interface DueBill {
  /** Null for a debt with no bill behind it (owed from before, a write-off taken back). */
  invoiceId: string | null
  number: string | null
  /** The kind of the ledger row the debt came from. */
  kind: string
  /** Local day of the bill, YYYY-MM-DD. */
  date: string
  /** What went on the account. */
  credit: number
  /** What is still unpaid of it. */
  due: number
  dueDate: string
  ageDays: number
  /** Days past the due date; 0 when not late. */
  overdueDays: number
}

export interface CustomerPromise {
  id: string
  customerId: string
  /** 0: only a day to call again. */
  amount: number
  promiseDate: string
  note: string | null
  status: PromiseStored
  /** open, today, missed (day passed, not paid), kept (paid by the day), late (paid after it), or the stored status. */
  state: PromiseState
  by: string | null
  at: string
}

export interface DuesRow {
  customerId: string
  name: string
  phone: string | null
  area: string | null
  owes: number
  creditLimit: number
  /** How far above the credit limit (0 when within it or no limit is set). */
  overLimitBy: number
  creditDays: number
  payDay: number | null
  /** By the age of each unpaid bill: d30 is 0–30 days, d60 31–60, d90 61–90, older over 90. */
  age: Ageing
  open: DueBill[]
  lastPayment: { date: string; amount: number } | null
  /** The promise that is still open, if any. */
  promise: CustomerPromise | null
  lastReminder: { date: string; level: ReminderLevel } | null
  /** The reminder to offer next. */
  nextReminder: ReminderLevel
  /** False when a reminder went out within the shop's days between reminders. */
  remindNow: boolean
  /** Good, Slow or Risky; null when the customer never bought on credit. */
  rating: CreditRating | null
  suggestedLimit: number | null
  avgDaysToPay: number | null
  /** New credit is stopped under the shop's rule. */
  stopped: boolean
}

interface LedgerRow { id: string; customer_id: string; amount_paise: number; kind: string; invoice_id: string | null; number: string | null; at: string }
interface PromiseRow { id: string; customer_id: string; amount_paise: number; promise_date: string; note: string | null; status: PromiseStored; user_name: string | null; at: string; closed_at: string | null }
interface CustomerRow { id: string; name: string; phone: string | null; area: string | null; credit_limit_paise: number; credit_days: number; pay_day: number | null; total: number | null }

const dayOf = (stamp: string): string => localDay(new Date(stamp))

interface Paid { date: string; amount: number; at: string }

interface Worked {
  open: Array<{ invoiceId: string | null; number: string | null; kind: string; day: string; credit: number; left: number }>
  creditBills: number
  avgDaysToPay: number | null
  /** Payments that still stand, oldest first, in rupees. */
  payments: Paid[]
}

/**
 * Sets every minus row against the oldest debt that is still open. Money
 * paid when nothing is owed waits as an advance and is used by the next debt.
 * Rows in `skip` (a mistaken payment and its opposite, a write-off and its
 * undo) are left out as if they were never written.
 */
function workOut(rows: LedgerRow[], skip: Set<string>): Worked {
  const debts: Worked['open'] = []
  const payments: Worked['payments'] = []
  let advance = 0
  let next = 0
  let weighted = 0
  let paidOff = 0
  let creditBills = 0
  for (const row of rows) {
    if (skip.has(row.id)) continue
    const day = dayOf(row.at)
    if (row.amount_paise > 0) {
      if (row.kind === 'credit_sale') creditBills += 1
      const used = Math.min(advance, row.amount_paise)
      advance -= used
      debts.push({ invoiceId: row.invoice_id, number: row.number, kind: row.kind, day, credit: row.amount_paise, left: row.amount_paise - used })
      continue
    }
    let amount = -row.amount_paise
    const payment = row.kind === 'payment'
    if (payment) payments.push({ date: day, amount: fromPaise(amount), at: row.at })
    while (amount > 0 && next < debts.length) {
      const debt = debts[next]
      if (debt.left === 0) { next += 1; continue }
      const used = Math.min(amount, debt.left)
      // How long they take to pay counts money paid only, not returns or write-offs.
      if (payment) { weighted += used * Math.max(0, daysFrom(debt.day, day)); paidOff += used }
      debt.left -= used
      amount -= used
    }
    advance += amount
  }
  return { open: debts.filter((debt) => debt.left > 0), creditBills, avgDaysToPay: paidOff > 0 ? Math.round(weighted / paidOff) : null, payments }
}

/** Only money paid after the promise was written counts towards it (a payment earlier the same day does not). */
const paidSince = (payments: Paid[], at: string): Paid[] => payments.filter((payment) => payment.at >= at)

function toPromise(row: PromiseRow, paid: Paid[], today: string): CustomerPromise {
  const amount = fromPaise(row.amount_paise)
  const payments = paidSince(paid, row.at)
  return {
    id: row.id, customerId: row.customer_id, amount, promiseDate: row.promise_date, note: row.note, status: row.status, by: row.user_name, at: row.at,
    state: promiseState({ amount, promiseDate: row.promise_date, status: row.status, createdDay: dayOf(row.at) }, payments, today),
  }
}

/** Promises of the last six months that were not paid by their day (judged on the day they were closed, if they were). */
function brokenPromises(rows: PromiseRow[], payments: Paid[], today: string): number {
  const since = addDays(today, -180)
  return rows.filter((row) => {
    const createdDay = dayOf(row.at)
    if (row.amount_paise <= 0 || row.status === 'cancelled' || createdDay < since) return false
    const closedDay = row.closed_at ? dayOf(row.closed_at) : null
    const judgedOn = closedDay && closedDay < today ? closedDay : today
    const state = promiseState({ amount: fromPaise(row.amount_paise), promiseDate: row.promise_date, status: 'open', createdDay }, paidSince(payments, row.at), judgedOn)
    return state === 'missed' || state === 'late'
  }).length
}

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    const list = map.get(key(row))
    if (list) list.push(row)
    else map.set(key(row), [row])
  }
  return map
}

interface Built { today: string; rules: CreditRules; rows: DuesRow[]; promises: Map<string, PromiseRow[]>; payments: Map<string, Paid[]> }

/** The dues rows of one customer, or of everyone who owes. */
async function build(ctx: Ctx, customerId: string | null): Promise<Built> {
  const today = localDay(ctx.now())
  const rules = await creditRules(ctx)
  const one = customerId !== null
  const params: SqlValue[] = one ? [customerId] : []
  const who = (column: string) => (one ? `${column} = ?` : `${column} IN (SELECT customer_id FROM customer_balances WHERE total > 0)`)

  const customers = await ctx.db.all<CustomerRow>(
    `SELECT c.id, c.name, c.phone, c.area, c.credit_limit_paise, c.credit_days, c.pay_day, b.total FROM customers c LEFT JOIN customer_balances b ON b.customer_id = c.id
     WHERE c.deleted_at IS NULL AND ${one ? 'c.id = ?' : 'b.total > 0'} ORDER BY c.name, c.id`,
    params,
  )
  const ledger = await ctx.db.all<LedgerRow>(
    `SELECT l.id, l.customer_id, l.amount_paise, l.kind, l.invoice_id, i.number, l.at FROM customer_ledger l LEFT JOIN invoices i ON i.id = l.invoice_id
     WHERE l.deleted_at IS NULL AND ${who('l.customer_id')} ORDER BY l.at, l.id`,
    params,
  )
  const undos = await ctx.db.all<{ ledger_id: string; undo_ledger_id: string }>(`SELECT ledger_id, undo_ledger_id FROM customer_ledger_undos WHERE deleted_at IS NULL AND ${who('customer_id')}`, params)
  const promises = await ctx.db.all<PromiseRow>(
    `SELECT id, customer_id, amount_paise, promise_date, note, status, user_name, at, closed_at FROM customer_promises WHERE deleted_at IS NULL AND ${who('customer_id')} ORDER BY at DESC, id DESC`,
    params,
  )
  const reminders = await ctx.db.all<{ customer_id: string; level: string; at: string }>(`SELECT customer_id, level, at FROM customer_reminders WHERE deleted_at IS NULL AND ${who('customer_id')} ORDER BY at DESC, id DESC`, params)
  // What they buy in a month, over the last six months, for the suggested limit.
  const spend = await ctx.db.all<{ customer_id: string; total: number }>(
    `SELECT customer_id, SUM(total_paise) AS total FROM invoices WHERE deleted_at IS NULL AND status <> 'cancelled' AND substr(bill_date, 1, 10) >= ? AND ${who('customer_id')} GROUP BY customer_id`,
    [addDays(today, -182), ...params],
  )

  const skip = new Set<string>()
  for (const undo of undos) { skip.add(undo.ledger_id); skip.add(undo.undo_ledger_id) }
  const ledgerOf = groupBy(ledger, (row) => row.customer_id)
  const promisesOf = groupBy(promises, (row) => row.customer_id)
  const reminderOf = new Map<string, { level: string; at: string }>()
  for (const row of reminders) if (!reminderOf.has(row.customer_id)) reminderOf.set(row.customer_id, row)
  const spendOf = new Map(spend.map((row) => [row.customer_id, fromPaise(row.total / 6)]))
  const paymentsOf = new Map<string, Paid[]>()

  const rows = customers.map((customer): DuesRow => {
    const terms: CreditTerms = { creditDays: customer.credit_days || 0, payDay: customer.pay_day || null }
    const worked = workOut(ledgerOf.get(customer.id) ?? [], skip)
    paymentsOf.set(customer.id, worked.payments)
    const open: DueBill[] = worked.open.map((debt) => {
      const dueDate = dueDay(debt.day, terms, rules)
      return {
        invoiceId: debt.invoiceId, number: debt.number, kind: debt.kind, date: debt.day, credit: fromPaise(debt.credit), due: fromPaise(debt.left), dueDate,
        ageDays: Math.max(0, daysFrom(debt.day, today)), overdueDays: Math.max(0, daysFrom(dueDate, today)),
      }
    })
    const age = ageing(open.map((bill) => ({ id: null, ref: bill.number ?? '', date: bill.date, open: bill.due, dueDate: bill.dueDate, ageDays: bill.ageDays, overdueDays: bill.overdueDays })))
    const owes = fromPaise(Math.max(customer.total ?? 0, 0))
    const limit = fromPaise(customer.credit_limit_paise)
    const own = promisesOf.get(customer.id) ?? []
    const current = own.find((row) => row.status === 'open')
    const rating = creditRating({ creditBills: worked.creditBills, avgDaysToPay: worked.avgDaysToPay, oldestOverdueDays: age.oldestOverdueDays, brokenPromises: brokenPromises(own, worked.payments, today), termDays: termDays(terms, rules) })
    const reminder = reminderOf.get(customer.id)
    const lastReminder = reminder && (REMINDER_LEVELS as string[]).includes(reminder.level) ? { date: dayOf(reminder.at), level: reminder.level as ReminderLevel } : null
    // A reminder from long ago belongs to an older debt: the words start gently again.
    const recent = lastReminder && daysFrom(lastReminder.date, today) <= 90 ? lastReminder : null
    const lastPaid = worked.payments.length > 0 ? worked.payments[worked.payments.length - 1] : null
    const last = lastPaid ? { date: lastPaid.date, amount: lastPaid.amount } : null
    return {
      customerId: customer.id, name: customer.name, phone: customer.phone, area: customer.area, owes, creditLimit: limit, overLimitBy: limit > 0 && owes > limit ? fromPaise(toPaise(owes) - toPaise(limit)) : 0,
      creditDays: terms.creditDays, payDay: terms.payDay, age, open, lastPayment: last,
      promise: current ? toPromise(current, worked.payments, today) : null,
      lastReminder, nextReminder: nextReminderLevel(recent?.level, age.oldestOverdueDays),
      remindNow: !lastReminder || daysFrom(lastReminder.date, today) >= rules.reminderGapDays,
      rating, suggestedLimit: suggestedLimit(rating, spendOf.get(customer.id) ?? 0), avgDaysToPay: worked.avgDaysToPay,
      stopped: owes > 0 && creditStopped(age, rules),
    }
  })
  return { today, rules, rows, promises: promisesOf, payments: paymentsOf }
}

export const DUES_FILTERS = ['all', 'overdue', 'followUp', 'promised', 'overLimit', 'stopped'] as const
export type DuesFilter = (typeof DUES_FILTERS)[number]
export const DUES_SORTS = ['owes', 'oldest', 'name'] as const
export type DuesSort = (typeof DUES_SORTS)[number]

export interface DuesQuery {
  /** Part of a name, phone number or area. */
  search?: string
  filter?: DuesFilter
  sort?: DuesSort
}

export interface DuesOverview {
  today: string
  rules: CreditRules
  /** After the search and the filter. */
  rows: DuesRow[]
  /** Of everyone who owes, whatever the filter. */
  totals: Ageing & { customers: number; followUps: number; overLimit: number; stopped: number }
}

/** Money to collect: everyone who owes, with the age of what they owe. */
export async function duesOverview(ctx: Ctx, query: DuesQuery = {}): Promise<DuesOverview> {
  const { today, rules, rows } = await build(ctx, null)
  // Added up in paise so that many customers do not leave a stray fraction.
  const sum = { total: 0, d30: 0, d60: 0, d90: 0, older: 0, noBill: 0, overdue: 0 }
  let oldestDays: number | null = null
  let oldestOverdueDays = 0
  let nextDue: string | null = null
  for (const row of rows) {
    for (const key of Object.keys(sum) as Array<keyof typeof sum>) sum[key] += toPaise(row.age[key])
    if (row.age.oldestDays !== null && (oldestDays === null || row.age.oldestDays > oldestDays)) oldestDays = row.age.oldestDays
    oldestOverdueDays = Math.max(oldestOverdueDays, row.age.oldestOverdueDays)
    if (row.age.nextDue && (!nextDue || row.age.nextDue < nextDue)) nextDue = row.age.nextDue
  }
  const totals = {
    total: fromPaise(sum.total), d30: fromPaise(sum.d30), d60: fromPaise(sum.d60), d90: fromPaise(sum.d90), older: fromPaise(sum.older), noBill: fromPaise(sum.noBill), overdue: fromPaise(sum.overdue),
    oldestDays, oldestOverdueDays, nextDue,
    customers: rows.length, followUps: rows.filter((row) => needsFollowUp(row.promise?.state)).length, overLimit: rows.filter((row) => row.overLimitBy > 0).length, stopped: rows.filter((row) => row.stopped).length,
  }

  const search = String(query.search ?? '').trim().toLowerCase()
  const digits = search.replace(/\D/g, '')
  const filter = query.filter ?? 'all'
  const shown = rows.filter((row) => {
    if (search && !(row.name.toLowerCase().includes(search) || (row.area ?? '').toLowerCase().includes(search) || (digits.length >= 3 && (row.phone ?? '').includes(digits)))) return false
    if (filter === 'overdue') return row.age.overdue > 0
    if (filter === 'followUp') return needsFollowUp(row.promise?.state)
    if (filter === 'promised') return row.promise !== null
    if (filter === 'overLimit') return row.overLimitBy > 0
    if (filter === 'stopped') return row.stopped
    return true
  })
  const sort = query.sort ?? 'owes'
  if (sort === 'owes') shown.sort((a, b) => b.owes - a.owes || a.name.localeCompare(b.name))
  else if (sort === 'oldest') shown.sort((a, b) => (b.age.oldestDays ?? -1) - (a.age.oldestDays ?? -1) || b.owes - a.owes)
  else shown.sort((a, b) => a.name.localeCompare(b.name))
  return { today, rules, rows: shown, totals }
}

export interface CustomerDues {
  today: string
  rules: CreditRules
  row: DuesRow
  /** Every promise, newest first. */
  promises: CustomerPromise[]
  /** Ledger rows that were taken back ('undone') and the opposite rows that did it ('undo'), by ledger row id. */
  undone: Record<string, 'undone' | 'undo'>
}

/** One customer's open bills with due dates, payer tag, promises and which account rows were taken back. Null when there is no such customer. */
export async function customerDues(ctx: Ctx, customerId: string): Promise<CustomerDues | null> {
  const built = await build(ctx, customerId)
  const row = built.rows[0]
  if (!row) return null
  const payments = built.payments.get(customerId) ?? []
  const undone: Record<string, 'undone' | 'undo'> = {}
  for (const undo of await ctx.db.all<{ ledger_id: string; undo_ledger_id: string }>('SELECT ledger_id, undo_ledger_id FROM customer_ledger_undos WHERE customer_id = ? AND deleted_at IS NULL', [customerId])) {
    undone[undo.ledger_id] = 'undone'
    undone[undo.undo_ledger_id] = 'undo'
  }
  return { today: built.today, rules: built.rules, row, promises: (built.promises.get(customerId) ?? []).map((promise) => toPromise(promise, payments, built.today)), undone }
}

/**
 * Why this customer may not be given more credit now, as an English sentence
 * for a ShopError, or null when credit is fine. Credit is stopped when the
 * shop's rule is on (days late above 0) and the customer's oldest unpaid bill
 * is more than that many days past its due date.
 */
export async function creditStopReason(ctx: Ctx, customerId: string): Promise<string | null> {
  const row = (await build(ctx, customerId)).rows[0]
  return row?.stopped ? 'This customer has an old bill that is long overdue. Collect it before giving more on credit.' : null
}

// Taking back a payment or a write-off -----------------------------------------------

interface UndoTarget { id: string; customer_id: string; amount_paise: number; kind: string; method: string | null; reference: string | null }

async function undoTarget(ctx: Ctx, ledgerId: string, kind: 'payment' | 'write_off', gone: string, already: string): Promise<UndoTarget> {
  const row = await ctx.db.get<UndoTarget>('SELECT id, customer_id, amount_paise, kind, method, reference FROM customer_ledger WHERE id = ? AND deleted_at IS NULL', [ledgerId])
  if (!row || row.kind !== kind || row.amount_paise >= 0) throw new ShopError(gone)
  if (await ctx.db.get('SELECT 1 AS yes FROM customer_ledger_undos WHERE ledger_id = ? AND deleted_at IS NULL', [ledgerId])) throw new ShopError(already)
  return row
}

/**
 * Takes back a payment that was entered by mistake. The payment row stays;
 * an opposite row is added, so the customer owes that money again. Cash goes
 * out of the register day that is open now. Manager or owner only.
 * Returns the balance afterwards.
 */
export async function reversePayment(ctx: Ctx, actor: Actor, ledgerId: string, reason: string): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    await needSenior(tx, actor, 'Only a Manager or the owner can remove a payment.')
    const row = await undoTarget(tx, ledgerId, 'payment', 'This payment no longer exists.', 'This payment is already cancelled.')
    const why = text(reason)
    if (!why) throw new ShopError('Write the reason.')
    const amount = fromPaise(-row.amount_paise)
    const undoId = await addLedgerRow(tx, actor, { customerId: row.customer_id, amount, kind: 'payment', method: row.method, reference: row.reference, note: why, cashSessionId: await openCashSessionId(tx) })
    await insertRow(tx, 'customer_ledger_undos', { customer_id: row.customer_id, ledger_id: row.id, undo_ledger_id: undoId, kind: 'payment', reason: why, user_id: actor.id, user_name: actor.name, at: tx.now().toISOString() })
    const balance = await customerBalance(tx, row.customer_id)
    await logActivity(tx, actor, 'customer:payment_removed', { customerId: row.customer_id, ledgerId: row.id, amount, method: row.method, reason: why, balance }, true)
    return balance
  })
}

/** Takes back a write-off: the customer owes that money again, with the age it had. Owner only. Returns the balance afterwards. */
export async function undoWriteOff(ctx: Ctx, actor: Actor, ledgerId: string, reason?: string | null): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    if (!(await isOwner(tx, actor.id))) throw new ShopError('Only the owner can undo a write-off.')
    const row = await undoTarget(tx, ledgerId, 'write_off', 'This write-off no longer exists.', 'This write-off is already undone.')
    const amount = fromPaise(-row.amount_paise)
    const undoId = await addLedgerRow(tx, actor, { customerId: row.customer_id, amount, kind: 'write_off_undone', note: reason })
    await insertRow(tx, 'customer_ledger_undos', { customer_id: row.customer_id, ledger_id: row.id, undo_ledger_id: undoId, kind: 'write_off', reason: text(reason), user_id: actor.id, user_name: actor.name, at: tx.now().toISOString() })
    const balance = await customerBalance(tx, row.customer_id)
    await logActivity(tx, actor, 'customer:write_off_undone', { customerId: row.customer_id, ledgerId: row.id, amount, reason: text(reason), balance }, true)
    return balance
  })
}

// Promises to pay and reminders ------------------------------------------------------

export interface PromiseInput {
  /** Empty or 0: only a day to call again. */
  amount?: number | null
  /** Local day, YYYY-MM-DD. */
  promiseDate: string
  note?: string | null
}

/** Writes down that the customer said they will pay on a day. An earlier open promise is replaced. */
export async function addPromise(ctx: Ctx, actor: Actor, customerId: string, input: PromiseInput): Promise<string> {
  return inTransaction(ctx, async (tx) => {
    const customer = await getCustomer(tx, customerId)
    if (!customer) throw new ShopError('This customer no longer exists.')
    const today = localDay(tx.now())
    const paise = toPaise(Number(input.amount ?? 0))
    if (!Number.isFinite(paise) || paise < 0) throw new ShopError('Enter the amount promised, or leave it empty for a day to call again.')
    const owes = Math.max(toPaise(customer.balance), 0)
    if (owes === 0) throw new ShopError('{name} does not owe anything now.', { name: customer.name })
    if (paise > owes) throw new ShopError('{name} owes only ₹{balance}.', { name: customer.name, balance: fromPaise(owes).toFixed(2) })
    if (!isDay(input.promiseDate)) throw new ShopError('Choose the day.')
    if (input.promiseDate < today) throw new ShopError('The day cannot be in the past.')
    if (daysFrom(today, input.promiseDate) > 366) throw new ShopError('The day can be at most one year from today.')
    const at = tx.now().toISOString()
    for (const old of await tx.db.all<{ id: string }>("SELECT id FROM customer_promises WHERE customer_id = ? AND status = 'open' AND deleted_at IS NULL", [customerId])) {
      await updateRow(tx, 'customer_promises', old.id, { status: 'replaced', closed_at: at })
    }
    const note = text(String(input.note ?? '').replace(/\s+/g, ' ').slice(0, MAX_PROMISE_NOTE))
    const id = await insertRow(tx, 'customer_promises', { customer_id: customerId, amount_paise: paise, promise_date: input.promiseDate, note, status: 'open', user_id: actor.id, user_name: actor.name, at })
    await logActivity(tx, actor, 'customer:promise', { customerId, name: customer.name, amount: fromPaise(paise), promiseDate: input.promiseDate, note })
    return id
  })
}

/** Marks a promise done (followed up) or cancelled. */
export async function closePromise(ctx: Ctx, actor: Actor, promiseId: string, status: 'done' | 'cancelled' = 'done'): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const row = await tx.db.get<{ customer_id: string; status: string }>('SELECT customer_id, status FROM customer_promises WHERE id = ? AND deleted_at IS NULL', [promiseId])
    if (!row) throw new ShopError('This promise no longer exists.')
    if (row.status !== 'open') throw new ShopError('This promise is already closed.')
    await updateRow(tx, 'customer_promises', promiseId, { status: status === 'cancelled' ? 'cancelled' : 'done', closed_at: tx.now().toISOString() })
    await logActivity(tx, actor, 'customer:promise_closed', { customerId: row.customer_id, promiseId, status })
  })
}

/** Notes that a dues reminder was sent, so the next one is firmer and is not offered again too soon. */
export async function noteReminder(ctx: Ctx, actor: Actor, customerId: string, level: ReminderLevel, language: 'en' | 'ml'): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const customer = await getCustomer(tx, customerId)
    if (!customer) throw new ShopError('This customer no longer exists.')
    if (!REMINDER_LEVELS.includes(level)) throw new ShopError('Choose the kind of reminder.')
    await insertRow(tx, 'customer_reminders', { customer_id: customerId, level, language: language === 'ml' ? 'ml' : 'en', owed_paise: Math.max(toPaise(customer.balance), 0), user_id: actor.id, user_name: actor.name, at: tx.now().toISOString() })
    await logActivity(tx, actor, 'customer:reminder', { customerId, name: customer.name, level, language, owes: Math.max(customer.balance, 0) })
  })
}

// Month by month ---------------------------------------------------------------------

export interface DuesMonth {
  /** YYYY-MM */
  month: string
  /** Put on credit by bills of the month (a cancelled bill takes its credit back in the month it was cancelled). */
  given: number
  /** Payments received, less payments taken back. */
  collected: number
  /** Returns set against what was owed. */
  returned: number
  /** Written off, less write-offs undone. */
  writtenOff: number
}

/** The last `count` months, oldest first, ending with this month. */
export async function duesMonths(ctx: Ctx, count = 6): Promise<DuesMonth[]> {
  const months = lastMonths(localDay(ctx.now()), Math.min(Math.max(Math.floor(count), 1), 24))
  const [year, month] = months[0].split('-').map(Number)
  const rows = await ctx.db.all<{ kind: string; amount_paise: number; at: string }>(
    "SELECT kind, amount_paise, at FROM customer_ledger WHERE deleted_at IS NULL AND at >= ? AND kind IN ('credit_sale', 'cancel', 'payment', 'return', 'write_off', 'write_off_undone')",
    [new Date(year, month - 1, 1).toISOString()],
  )
  const sums = new Map(months.map((key) => [key, { given: 0, collected: 0, returned: 0, writtenOff: 0 }]))
  for (const row of rows) {
    const sum = sums.get(dayOf(row.at).slice(0, 7))
    if (!sum) continue
    if (row.kind === 'credit_sale' || row.kind === 'cancel') sum.given += row.amount_paise
    else if (row.kind === 'payment') sum.collected -= row.amount_paise
    else if (row.kind === 'return') sum.returned -= row.amount_paise
    else sum.writtenOff -= row.amount_paise
  }
  return months.map((key) => {
    const sum = sums.get(key) ?? { given: 0, collected: 0, returned: 0, writtenOff: 0 }
    return { month: key, given: fromPaise(sum.given), collected: fromPaise(sum.collected), returned: fromPaise(sum.returned), writtenOff: fromPaise(sum.writtenOff) }
  })
}

// The customer panel and the tiles ---------------------------------------------------

export interface CustomerPanel {
  /** Bills that were not cancelled. */
  bills: number
  bought: number
  averageBill: number
  firstBill: string | null
  lastBill: string | null
  daysSinceLastBill: number | null
  /** Months with a bill, newest first. */
  months: Array<{ month: string; bills: number; total: number }>
}

export async function customerPanel(ctx: Ctx, customerId: string): Promise<CustomerPanel> {
  const where = "customer_id = ? AND deleted_at IS NULL AND status <> 'cancelled'"
  const all = await ctx.db.get<{ bills: number; total: number | null; first: string | null; last: string | null }>(`SELECT COUNT(*) AS bills, SUM(total_paise) AS total, MIN(bill_date) AS first, MAX(bill_date) AS last FROM invoices WHERE ${where}`, [customerId])
  const months = await ctx.db.all<{ month: string; bills: number; total: number }>(`SELECT substr(bill_date, 1, 7) AS month, COUNT(*) AS bills, SUM(total_paise) AS total FROM invoices WHERE ${where} GROUP BY 1 ORDER BY 1 DESC LIMIT 24`, [customerId])
  const bills = all?.bills ?? 0
  const total = all?.total ?? 0
  const lastBill = all?.last ? all.last.slice(0, 10) : null
  return {
    bills, bought: fromPaise(total), averageBill: bills > 0 ? fromPaise(total / bills) : 0, firstBill: all?.first ? all.first.slice(0, 10) : null, lastBill,
    daysSinceLastBill: lastBill ? Math.max(0, daysFrom(lastBill, localDay(ctx.now()))) : null,
    months: months.map((row) => ({ month: row.month, bills: row.bills, total: fromPaise(row.total) })),
  }
}

export const NOT_SEEN_DAYS = 60

export interface CustomerTiles {
  owing: { count: number; amount: number }
  overLimit: Array<{ id: string; name: string; phone: string | null; balance: number; creditLimit: number; overBy: number }>
  /** Birthdays and anniversaries in the coming seven days, soonest first. */
  specialDays: Array<{ id: string; name: string; phone: string | null; kind: SpecialDayKind; days: number }>
  /** Customers who bought before and have had no bill for over 60 days, longest away first. */
  notSeen: Array<{ id: string; name: string; phone: string | null; balance: number; lastBill: string; days: number }>
}

/** The day and month of a stored birthday ("MM-DD", or a full date whose year is ignored). */
const dayMonth = (value: string | null): string | null => /(\d{2})-(\d{2})$/.exec(String(value ?? '').trim())?.[0] ?? null

export async function customerTiles(ctx: Ctx): Promise<CustomerTiles> {
  const now = ctx.now()
  const today = localDay(now)
  const rows = await ctx.db.all<{ id: string; name: string; phone: string | null; credit_limit_paise: number; birthday: string | null; anniversary: string | null; total: number | null; last: string | null }>(
    `SELECT c.id, c.name, c.phone, c.credit_limit_paise, c.birthday, c.anniversary, b.total,
            (SELECT MAX(i.bill_date) FROM invoices i WHERE i.customer_id = c.id AND i.deleted_at IS NULL AND i.status <> 'cancelled') AS last
     FROM customers c LEFT JOIN customer_balances b ON b.customer_id = c.id WHERE c.deleted_at IS NULL AND c.active = 1 ORDER BY c.name, c.id`,
  )
  const tiles: CustomerTiles = { owing: { count: 0, amount: 0 }, overLimit: [], specialDays: [], notSeen: [] }
  let owed = 0
  for (const row of rows) {
    const balance = row.total ?? 0
    if (balance > 0) { tiles.owing.count += 1; owed += balance }
    if (row.credit_limit_paise > 0 && balance > row.credit_limit_paise) {
      tiles.overLimit.push({ id: row.id, name: row.name, phone: row.phone, balance: fromPaise(balance), creditLimit: fromPaise(row.credit_limit_paise), overBy: fromPaise(balance - row.credit_limit_paise) })
    }
    for (const day of upcomingSpecialDays({ birthday: dayMonth(row.birthday), anniversary: dayMonth(row.anniversary) }, now)) tiles.specialDays.push({ id: row.id, name: row.name, phone: row.phone, kind: day.kind, days: day.days })
    const days = row.last ? daysFrom(row.last.slice(0, 10), today) : 0
    if (row.last && days > NOT_SEEN_DAYS) tiles.notSeen.push({ id: row.id, name: row.name, phone: row.phone, balance: fromPaise(balance), lastBill: row.last.slice(0, 10), days })
  }
  tiles.owing.amount = fromPaise(owed)
  tiles.overLimit.sort((a, b) => b.overBy - a.overBy)
  tiles.specialDays.sort((a, b) => a.days - b.days)
  tiles.notSeen.sort((a, b) => b.days - a.days)
  return tiles
}

// Several customers at once ----------------------------------------------------------

/** One credit limit for several customers (0 = no limit). Manager or owner only. Returns how many were changed. */
export async function setCreditLimits(ctx: Ctx, actor: Actor, customerIds: string[], creditLimit: number): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    await needSenior(tx, actor, 'Only a Manager or the owner can change credit limits.')
    const paise = toPaise(Number(creditLimit))
    if (!Number.isFinite(paise) || paise < 0) throw new ShopError('The credit limit cannot be below zero.')
    const ids = Array.from(new Set(customerIds))
    if (ids.length === 0) throw new ShopError('Tick at least one customer.')
    let changed = 0
    for (const id of ids) if (await updateRow(tx, 'customers', id, { credit_limit_paise: paise })) changed += 1
    await logActivity(tx, actor, 'customer:bulk_limit', { customerIds: ids, creditLimit: fromPaise(paise), changed }, true)
    return changed
  })
}

export interface DuplicateGroup {
  /** What they share. */
  same: 'phone' | 'name'
  customers: Customer[]
}

/** Customers that look like the same person: the same phone number, or the same name loosely spelled. */
export async function duplicateCustomers(ctx: Ctx): Promise<DuplicateGroup[]> {
  const ids = await ctx.db.all<{ id: string; name: string; phone: string | null }>('SELECT id, name, phone FROM customers WHERE deleted_at IS NULL ORDER BY name, id')
  const byPhone = groupBy(ids.filter((row) => row.phone), (row) => String(row.phone))
  const byName = groupBy(ids.filter((row) => looseKey(row.name)), (row) => looseKey(row.name))
  const groups: DuplicateGroup[] = []
  const seen = new Set<string>()
  for (const [same, map] of [['phone', byPhone], ['name', byName]] as const) {
    for (const rows of map.values()) {
      if (rows.length < 2) continue
      const key = rows.map((row) => row.id).sort().join(' ')
      if (seen.has(key)) continue
      seen.add(key)
      const customers: Customer[] = []
      for (const row of rows) {
        const customer = await getCustomer(ctx, row.id)
        if (customer) customers.push(customer)
      }
      groups.push({ same, customers })
    }
  }
  return groups
}

/** Tables whose rows point at a customer and simply follow them to the kept record. */
const FOLLOW_CUSTOMER = ['invoices', 'sales_returns', 'held_bills', 'customer_promises', 'customer_reminders'] as const
const FILL_WHEN_EMPTY = ['phone', 'email', 'gstin', 'address', 'area', 'city', 'state', 'pincode', 'birthday', 'anniversary'] as const

/**
 * Folds duplicate records into one. The bills, returns, promises and every
 * account row of the others move to the kept customer, so what the kept
 * customer owes is the sum and each debt keeps its own date. A ledger row is
 * never changed: each row of the others is written again for the kept
 * customer (same amount, time, bill and register day) and the old row is
 * marked deleted, which takes it out of the old balance. The others are then
 * marked deleted. Owner only. Returns the kept customer's balance.
 */
export async function mergeCustomers(ctx: Ctx, actor: Actor, keepId: string, otherIds: string[]): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    if (!(await isOwner(tx, actor.id))) throw new ShopError('Only the owner can merge customers.')
    const keep = await getCustomer(tx, keepId)
    if (!keep) throw new ShopError('Choose the customer to keep.')
    const ids = Array.from(new Set(otherIds))
    if (ids.length === 0) throw new ShopError('Choose at least two customers to merge.')
    if (ids.includes(keepId)) throw new ShopError('The kept customer is also in the list to merge.')
    const others: Customer[] = []
    for (const id of ids) {
      const other = await getCustomer(tx, id)
      if (!other) throw new ShopError('This customer no longer exists.')
      others.push(other)
    }
    const at = tx.now().toISOString()
    const stamp: SqlValue[] = [at, tx.device.id]
    for (const other of others) {
      const rows = await tx.db.all<{ id: string; amount_paise: number; kind: string; invoice_id: string | null; method: string | null; reference: string | null; note: string | null; cash_session_id: string | null; user_id: string | null; at: string }>(
        'SELECT id, amount_paise, kind, invoice_id, method, reference, note, cash_session_id, user_id, at FROM customer_ledger WHERE customer_id = ? AND deleted_at IS NULL ORDER BY at, id',
        [other.id],
      )
      const moved = new Map<string, string>()
      for (const row of rows) {
        const copy = await insertRow(tx, 'customer_ledger', {
          customer_id: keepId, amount_paise: row.amount_paise, kind: row.kind, invoice_id: row.invoice_id, method: row.method, reference: row.reference, note: row.note, cash_session_id: row.cash_session_id, user_id: row.user_id, at: row.at,
        })
        await softDelete(tx, 'customer_ledger', row.id)
        moved.set(row.id, copy)
      }
      for (const undo of await tx.db.all<{ id: string; ledger_id: string; undo_ledger_id: string }>('SELECT id, ledger_id, undo_ledger_id FROM customer_ledger_undos WHERE customer_id = ? AND deleted_at IS NULL', [other.id])) {
        await updateRow(tx, 'customer_ledger_undos', undo.id, { customer_id: keepId, ledger_id: moved.get(undo.ledger_id) ?? undo.ledger_id, undo_ledger_id: moved.get(undo.undo_ledger_id) ?? undo.undo_ledger_id })
      }
      for (const table of FOLLOW_CUSTOMER) await tx.db.run(`UPDATE ${table} SET customer_id = ?, updated_at = ?, device_id = ? WHERE customer_id = ?`, [keepId, ...stamp, other.id])
    }
    // Two open promises would both ask for a follow-up: the newest stays.
    const open = await tx.db.all<{ id: string }>("SELECT id FROM customer_promises WHERE customer_id = ? AND status = 'open' AND deleted_at IS NULL ORDER BY at DESC, id DESC", [keepId])
    for (const extra of open.slice(1)) await updateRow(tx, 'customer_promises', extra.id, { status: 'replaced', closed_at: at })

    const fill: Record<string, SqlValue> = {}
    for (const field of FILL_WHEN_EMPTY) {
      if (keep[field]) continue
      const found = others.map((other) => other[field]).find(Boolean)
      if (found) fill[field] = found
    }
    // The highest limit any of them had; every note, once.
    fill.credit_limit_paise = toPaise(Math.max(keep.creditLimit, ...others.map((other) => other.creditLimit)))
    fill.notes = Array.from(new Set([keep, ...others].map((customer) => (customer.notes ?? '').trim()).filter(Boolean))).join('\n') || null
    for (const other of others) await softDelete(tx, 'customers', other.id)
    await updateRow(tx, 'customers', keepId, fill)
    const balance = await customerBalance(tx, keepId)
    await logActivity(tx, actor, 'customer:merge', { keepId, name: keep.name, merged: others.map((other) => ({ id: other.id, name: other.name, phone: other.phone, balance: other.balance })), balance }, true)
    return balance
  })
}
