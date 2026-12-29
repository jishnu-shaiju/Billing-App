import { voucherSalesOfDay } from './offers/vouchers'
import { cleanCounts, closeReminderDue, countsTotal, type NoteCounts } from '@shop/core/cashRegister'
import { isSafeDrop } from '@shop/core/voids'
import { logActivity } from './activity'
import { isSenior } from './bills'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx } from './context'
import type { SqlValue } from './driver'
import { getSettings } from './settings'
import { fromPaise, toPaise } from './units'

/*
 * The cash register. A "day" is the time between counting the drawer in the
 * morning and counting it at night. It belongs to the phone that opened it,
 * and a phone has at most one open day.
 *
 * While a day is open nothing about it is added up and stored: the figures
 * are worked out from the rows written during the day (bill payments,
 * customers' payments, cash in and out, suppliers paid). At close they are
 * frozen into the day's row, so a past day always shows what was true when
 * it was closed.
 *
 * Expected cash = opening cash + cash sales + cash received from customers
 *   − cash handed back − suppliers paid in cash + cash in − cash out − moved to the safe.
 * An expense paid from the drawer is one of the cash out rows (see expenses.ts).
 */

const MAX_CASH = 10_000_000
const MAX_REASON = 200

/** Reasons offered on the screen; any other reason can be typed. "Safe drop" has its own line in the drawer sum. */
export const CASH_REASONS: Record<'in' | 'out', readonly string[]> = {
  in: ['Change from bank', 'Added by owner', 'From safe'],
  out: ['Safe drop', 'Taken by owner', 'Tea & snacks', 'Transport', 'Salary advance'],
}

export interface CashDay {
  id: string
  status: 'open' | 'closed'
  openedAt: string
  openedBy: string | null
  openingCash: number
  /** What the day before left in the drawer; null on the first day. */
  openingExpected: number | null
  openingCounts: NoteCounts | null
  closedAt: string | null
  closedBy: string | null
  /** The three below are set when the day is closed. */
  expectedCash: number | null
  countedCash: number | null
  /** counted − expected (negative = short). */
  difference: number | null
  closingCounts: NoteCounts | null
  /** Cash left in the drawer for the next day, and where the rest went. */
  floatLeft: number | null
  restTo: 'safe' | 'owner' | null
  /** UPI app and card machine totals typed at close. */
  upiReported: number | null
  cardReported: number | null
  /** The Manager or Admin who let the day close with a large difference. */
  differenceApprovedBy: string | null
  notes: string | null
}

export interface CashMovement {
  id: string
  sessionId: string
  kind: 'in' | 'out'
  amount: number
  reason: string
  note: string | null
  createdBy: string | null
  createdAt: string
  cancelledAt: string | null
  cancelledBy: string | null
  cancelReason: string | null
  /** Set when this cash out is an expense: it is changed and removed under Expenses. */
  expenseId: string | null
}

/**
 * One day's figures, in rupees. It has every field of the printed day report
 * (RegisterReportData in @shop/printing), so it can be passed to it as it is.
 */
export interface CashDaySummary {
  session: CashDay
  from: string
  to: string
  /** Bills made in the day and not cancelled. */
  invoiceCount: number
  totalSales: number
  /** Money received on the day's bills, per method. */
  salesByMethod: Record<string, number>
  /** Left unpaid on the day's bills (customer credit). */
  creditSales: number
  /** Customers' payments on their accounts, in cash. */
  dueCollectedCash: number
  /** The same by UPI, card or cheque. */
  collectedByMethod: Record<string, number>
  /** Bills cancelled in the day, whenever they were made. */
  cancelledCount: number
  /** Returns (credit notes) made in the day: how many, and what the returned items were worth. */
  returnsCount: number
  returnsTotal: number
  /** Cash handed back: for returned items, for an earlier day's bill cancelled, and advances paid back to customers. */
  cashRefunds: number
  /** Suppliers paid in cash from the drawer. */
  supplierPaymentsCash: number
  /** Cash taken for gift vouchers sold in the day. */
  voucherSalesCash: number
  cashIn: number
  /** Cash out without what went to the safe; expenses paid from the drawer are inside it. */
  cashOut: number
  /** The part of cashOut that is expenses. */
  expensesCash: number
  safeDrops: number
  movements: CashMovement[]
  expectedCash: number
  countedCash: number | null
  difference: number | null
}

interface SessionRow {
  id: string; status: string; opened_at: string; opened_by: string | null; opening_cash_paise: number; opening_expected_paise: number | null; opening_counts: string | null
  closed_at: string | null; closed_by: string | null; expected_cash_paise: number | null; counted_cash_paise: number | null; closing_counts: string | null; float_left_paise: number | null
  rest_to: string | null; upi_reported_paise: number | null; card_reported_paise: number | null; difference_approved_by: string | null; summary_json: string | null; notes: string | null
}

const money = (paise: number | null): number | null => (paise === null ? null : fromPaise(paise))
const rupees = (paise: number) => `₹${fromPaise(paise).toFixed(2)}`

function counts(json: string | null): NoteCounts | null {
  if (!json) return null
  try {
    const cleaned = cleanCounts(JSON.parse(json))
    return Object.keys(cleaned).length ? cleaned : null
  } catch {
    return null
  }
}

const toDay = (r: SessionRow): CashDay => ({
  id: r.id, status: r.status === 'closed' ? 'closed' : 'open', openedAt: r.opened_at, openedBy: r.opened_by, openingCash: fromPaise(r.opening_cash_paise), openingExpected: money(r.opening_expected_paise),
  openingCounts: counts(r.opening_counts), closedAt: r.closed_at, closedBy: r.closed_by, expectedCash: money(r.expected_cash_paise), countedCash: money(r.counted_cash_paise),
  difference: r.counted_cash_paise === null || r.expected_cash_paise === null ? null : fromPaise(r.counted_cash_paise - r.expected_cash_paise),
  closingCounts: counts(r.closing_counts), floatLeft: money(r.float_left_paise), restTo: r.rest_to === 'safe' || r.rest_to === 'owner' ? r.rest_to : null,
  upiReported: money(r.upi_reported_paise), cardReported: money(r.card_reported_paise), differenceApprovedBy: r.difference_approved_by, notes: r.notes,
})

const sessionRow = (ctx: Ctx, id: string) => ctx.db.get<SessionRow>('SELECT * FROM cash_sessions WHERE id = ? AND deleted_at IS NULL', [id])

/** An amount typed by a person, as paise; null when it is not a sensible amount of money. */
function amountPaise(value: unknown, zeroAllowed: boolean): number | null {
  const number = Number(value)
  if (value === null || value === undefined || value === '' || !Number.isFinite(number) || number < 0 || number > MAX_CASH) return null
  const paise = toPaise(number)
  return paise === 0 && !zeroAllowed ? null : paise
}

/** This phone's open day, or null. */
export async function getOpenCashDay(ctx: Ctx): Promise<CashDay | null> {
  const row = await ctx.db.get<SessionRow>("SELECT * FROM cash_sessions WHERE device_id = ? AND status = 'open' AND deleted_at IS NULL", [ctx.device.id])
  return row ? toDay(row) : null
}

export async function getCashDay(ctx: Ctx, id: string): Promise<CashDay | null> {
  const row = await sessionRow(ctx, id)
  return row ? toDay(row) : null
}

/** What this phone's last closed day left in the drawer, to compare with the first count of the new day. */
export async function openingSuggestion(ctx: Ctx): Promise<{ left: number; closedAt: string; closedBy: string | null } | null> {
  const row = await ctx.db.get<{ left_paise: number | null; closed_at: string; closed_by: string | null }>(
    `SELECT COALESCE(float_left_paise, counted_cash_paise) AS left_paise, closed_at, closed_by FROM cash_sessions
     WHERE device_id = ? AND status = 'closed' AND counted_cash_paise IS NOT NULL AND deleted_at IS NULL ORDER BY closed_at DESC, id DESC LIMIT 1`,
    [ctx.device.id],
  )
  return row && row.left_paise !== null ? { left: fromPaise(row.left_paise), closedAt: row.closed_at, closedBy: row.closed_by } : null
}

export interface OpenDayInput {
  /** The cash in the drawer, typed as one amount. Not needed when notes are counted. */
  openingCash?: number
  /** Notes and coins counted: { 500: 3, 100: 5 }. When given, their total is the opening cash. */
  counts?: unknown
  note?: string | null
}

/** Opens the day with the cash counted in the drawer. */
export async function openCashDay(ctx: Ctx, actor: Actor, input: OpenDayInput): Promise<CashDay> {
  return inTransaction(ctx, async (tx) => {
    if (await getOpenCashDay(tx)) throw new ShopError('The day is already open on this phone. Close it before opening a new one.')
    const counted = cleanCounts(input.counts)
    const hasCounts = Object.keys(counted).length > 0
    const paise = amountPaise(hasCounts ? countsTotal(counted) : input.openingCash, true)
    if (paise === null) throw new ShopError('Enter the cash in the drawer.')
    const expected = await openingSuggestion(tx)
    const expectedPaise = expected ? toPaise(expected.left) : null
    const id = await insertRow(tx, 'cash_sessions', {
      status: 'open', opened_at: tx.now().toISOString(), opened_by: actor.name, opening_cash_paise: paise, opening_expected_paise: expectedPaise,
      opening_counts: hasCounts ? JSON.stringify(counted) : null, notes: text(input.note),
    })
    // A drawer that does not hold what last night left in it is worth a look.
    const differs = expectedPaise !== null && expectedPaise !== paise
    await logActivity(tx, actor, 'cash:open', { id, openingCash: fromPaise(paise), expected: expected?.left ?? null }, differs)
    return toDay((await sessionRow(tx, id)) as SessionRow)
  })
}

// Cash in and cash out --------------------------------------------------------------

interface MovementRow {
  id: string; session_id: string; kind: string; amount_paise: number; reason: string; note: string | null; user_name: string | null; at: string
  cancelled_at: string | null; cancelled_by: string | null; cancel_reason: string | null; expense_id: string | null
}
const MOVEMENTS = `SELECT m.id, m.session_id, m.kind, m.amount_paise, m.reason, m.note, m.user_name, m.at, m.cancelled_at, m.cancelled_by, m.cancel_reason,
  (SELECT e.id FROM expenses e WHERE e.cash_movement_id = m.id AND e.deleted_at IS NULL LIMIT 1) AS expense_id FROM cash_movements m`
const toMovement = (r: MovementRow): CashMovement => ({
  id: r.id, sessionId: r.session_id, kind: r.kind === 'in' ? 'in' : 'out', amount: fromPaise(r.amount_paise), reason: r.reason, note: r.note, createdBy: r.user_name, createdAt: r.at,
  cancelledAt: r.cancelled_at, cancelledBy: r.cancelled_by, cancelReason: r.cancel_reason, expenseId: r.expense_id,
})

/** The cash that should be in the open day's drawer now, in paise. */
async function expectedPaiseNow(ctx: Ctx, sessionId: string): Promise<number> {
  const row = (await sessionRow(ctx, sessionId)) as SessionRow
  return toPaise((await workOut(ctx, row)).expectedCash)
}

export interface CashMovementInput {
  kind: 'in' | 'out'
  amount: number
  reason: string
  note?: string | null
}

/**
 * One cash in / out row of the open day, as part of a larger change (an
 * expense paid from the drawer). Does not write to the activity log.
 */
export async function addCashMovementRow(ctx: Ctx, actor: Actor, input: CashMovementInput): Promise<{ id: string; sessionId: string }> {
  const session = await getOpenCashDay(ctx)
  if (!session) throw new ShopError('Open the day before recording cash in or out.')
  if (input.kind !== 'in' && input.kind !== 'out') throw new ShopError('Choose cash in or cash out.')
  const reason = text(input.reason)
  if (!reason) throw new ShopError('Write the reason.')
  if (reason.length > MAX_REASON) throw new ShopError('Keep the reason under {max} characters.', { max: MAX_REASON })
  const paise = amountPaise(input.amount, false)
  if (paise === null) throw new ShopError('Enter the amount.')
  if (input.kind === 'out') {
    // More cannot leave the drawer than is in it: a typing mistake, or the day's figures are wrong.
    const expected = await expectedPaiseNow(ctx, session.id)
    if (paise > expected) throw new ShopError('Only {amount} should be in the drawer.', { amount: rupees(Math.max(expected, 0)) })
  }
  const id = await insertRow(ctx, 'cash_movements', { session_id: session.id, kind: input.kind, amount_paise: paise, reason, note: text(input.note), user_id: actor.id, user_name: actor.name, at: ctx.now().toISOString() })
  return { id, sessionId: session.id }
}

/** Cash put into or taken out of the drawer that is not a sale. */
export async function addCashMovement(ctx: Ctx, actor: Actor, input: CashMovementInput): Promise<CashMovement> {
  return inTransaction(ctx, async (tx) => {
    const { id } = await addCashMovementRow(tx, actor, input)
    const movement = toMovement((await tx.db.get<MovementRow>(`${MOVEMENTS} WHERE m.id = ?`, [id])) as MovementRow)
    // Money leaving the drawer without a sale is always worth seeing in the log.
    await logActivity(tx, actor, input.kind === 'in' ? 'cash:in' : 'cash:out', { id, amount: movement.amount, reason: movement.reason, note: movement.note }, input.kind === 'out')
    return movement
  })
}

/**
 * A wrong cash in / out of the open day is cancelled with a reason by a
 * Manager: it stays in the list, marked cancelled, and is left out of the sums.
 */
export async function cancelCashMovement(ctx: Ctx, actor: Actor, id: string, reason: string, approvedById?: string | null): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const row = await tx.db.get<MovementRow>(`${MOVEMENTS} WHERE m.id = ? AND m.deleted_at IS NULL`, [id])
    if (!row) throw new ShopError('This entry no longer exists.')
    if (row.cancelled_at) throw new ShopError('This entry is already cancelled.')
    const session = await getOpenCashDay(tx)
    if (!session || session.id !== row.session_id) throw new ShopError('Only entries of the open day can be cancelled. Past days stay as they were closed.')
    if (row.expense_id) throw new ShopError('This entry is an expense. Change or remove it under Expenses.')
    const why = text(reason)
    if (!why) throw new ShopError('Write the reason.')
    if (!(await isSenior(tx, actor.id)) && !(await isSenior(tx, approvedById))) throw new ShopError("Cancelling a cash entry needs a Manager's approval.")
    // Taking back a cash in must not leave less than nothing in the drawer.
    if (row.kind === 'in' && row.amount_paise > (await expectedPaiseNow(tx, session.id))) throw new ShopError('Cancelling this would leave less than nothing in the drawer.')
    await updateRow(tx, 'cash_movements', id, { cancelled_at: tx.now().toISOString(), cancelled_by: actor.name, cancel_reason: why.slice(0, MAX_REASON) })
    await logActivity(tx, actor, 'cash:cancel_entry', { id, kind: row.kind, amount: fromPaise(row.amount_paise), reason: row.reason, why, approvedById: approvedById ?? null }, true)
  })
}

// The day's figures -----------------------------------------------------------------

/** Suppliers paid in cash in this day. The table comes with purchases; before it exists the answer is 0. */
async function supplierCashPaise(ctx: Ctx, sessionId: string): Promise<number> {
  const columns = new Set((await ctx.db.all<{ name: string }>("SELECT name FROM pragma_table_info('supplier_payments')")).map((c) => c.name))
  for (const needed of ['amount_paise', 'method', 'cash_session_id', 'deleted_at']) if (!columns.has(needed)) return 0
  const row = await ctx.db.get<{ paid: number | null }>("SELECT SUM(amount_paise) AS paid FROM supplier_payments WHERE cash_session_id = ? AND method = 'cash' AND deleted_at IS NULL", [sessionId])
  return row?.paid ?? 0
}

/**
 * Items customers brought back in this day. Money handed back for a return
 * against a bill is a minus payment row on that bill, which the day already
 * reads; a return without a bill has no such row, so its refund is read here.
 * The table comes with returns; before it exists there are none.
 */
async function returnsIn(ctx: Ctx, sessionId: string): Promise<{ count: number; total: number; withoutBill: Array<{ method: string; amount: number }> }> {
  const columns = new Set((await ctx.db.all<{ name: string }>("SELECT name FROM pragma_table_info('sales_returns')")).map((c) => c.name))
  for (const needed of ['invoice_id', 'refund_method', 'refund_paise', 'total_paise', 'cash_session_id', 'deleted_at']) if (!columns.has(needed)) return { count: 0, total: 0, withoutBill: [] }
  const all = await ctx.db.get<{ count: number; total: number | null }>('SELECT COUNT(*) AS count, SUM(total_paise) AS total FROM sales_returns WHERE cash_session_id = ? AND deleted_at IS NULL', [sessionId])
  const withoutBill = await ctx.db.all<{ method: string; amount: number }>(
    "SELECT refund_method AS method, SUM(refund_paise) AS amount FROM sales_returns WHERE invoice_id IS NULL AND cash_session_id = ? AND refund_method IN ('cash', 'upi', 'card') AND deleted_at IS NULL GROUP BY refund_method",
    [sessionId],
  )
  return { count: all?.count ?? 0, total: all?.total ?? 0, withoutBill }
}

/** Adds up a day from its rows. */
async function workOut(ctx: Ctx, session: SessionRow): Promise<CashDaySummary> {
  const id = session.id
  const sales = await ctx.db.get<{ bills: number | null; total: number | null; credit: number | null }>(
    "SELECT COUNT(*) AS bills, SUM(total_paise) AS total, SUM(credit_paise) AS credit FROM invoices WHERE cash_session_id = ? AND status <> 'cancelled' AND deleted_at IS NULL",
    [id],
  )
  // IS, not =: a bill made while no day was open has no day, and must still count as "not this day's".
  // Money received on the day's own bills. A bill made and cancelled in the same day has a plus and a minus row, which leave nothing.
  const OWN = "i.cash_session_id IS p.cash_session_id AND (p.amount_paise > 0 OR i.status = 'cancelled')"
  const own = await ctx.db.all<{ method: string; amount: number }>(
    `SELECT p.method, SUM(p.amount_paise) AS amount FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
     WHERE p.cash_session_id = ? AND ${OWN} AND p.deleted_at IS NULL AND i.deleted_at IS NULL GROUP BY p.method`,
    [id],
  )
  // Money handed back in this day: for items returned, and for a cancelled bill of an earlier day (or one made while no day was open).
  const back = await ctx.db.all<{ method: string; amount: number }>(
    `SELECT p.method, SUM(p.amount_paise) AS amount FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
     WHERE p.cash_session_id = ? AND NOT (${OWN}) AND p.deleted_at IS NULL AND i.deleted_at IS NULL GROUP BY p.method`,
    [id],
  )
  const returned = await returnsIn(ctx, id)
  // Cancelled in this day: a bill of this day that is now cancelled, or an earlier bill whose money was handed back in this day.
  const cancelled = await ctx.db.get<{ bills: number }>(
    `SELECT COUNT(*) AS bills FROM invoices i WHERE i.status = 'cancelled' AND i.deleted_at IS NULL
       AND (i.cash_session_id = ? OR EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id AND p.cash_session_id = ? AND p.amount_paise < 0 AND p.deleted_at IS NULL))`,
    [id, id],
  )
  const ledger = await ctx.db.all<{ kind: string; method: string; amount: number }>(
    "SELECT kind, LOWER(COALESCE(method, 'cash')) AS method, SUM(amount_paise) AS amount FROM customer_ledger WHERE cash_session_id = ? AND kind IN ('payment', 'refund') AND deleted_at IS NULL GROUP BY 1, 2",
    [id],
  )
  const movementRows = await ctx.db.all<MovementRow>(`${MOVEMENTS} WHERE m.session_id = ? AND m.deleted_at IS NULL ORDER BY m.at, m.id`, [id])

  const methodPaise: Record<string, number> = {}
  for (const row of own) methodPaise[row.method] = (methodPaise[row.method] ?? 0) + row.amount
  let cashRefunds = 0
  for (const row of [...back, ...returned.withoutBill.map((r) => ({ method: r.method, amount: -r.amount }))]) {
    // Cash handed back has its own line in the drawer sum. UPI and card handed back come off that method, so its total matches the UPI app.
    if (row.method === 'cash') cashRefunds += -row.amount
    else methodPaise[row.method] = (methodPaise[row.method] ?? 0) + row.amount
  }
  let dueCash = 0
  const collectedPaise: Record<string, number> = {}
  for (const row of ledger) {
    if (row.kind === 'refund') cashRefunds += row.amount
    else if (row.method === 'cash') dueCash += -row.amount
    else collectedPaise[row.method] = (collectedPaise[row.method] ?? 0) - row.amount
  }
  let cashIn = 0, cashOut = 0, safeDrops = 0, expensesCash = 0
  for (const row of movementRows) {
    // Cancelled entries stay in the list but not in the sums.
    if (row.cancelled_at) continue
    if (row.kind === 'in') cashIn += row.amount_paise
    else if (isSafeDrop(row.reason)) safeDrops += row.amount_paise
    else {
      cashOut += row.amount_paise
      if (row.expense_id) expensesCash += row.amount_paise
    }
  }
  const supplierCash = await supplierCashPaise(ctx, id)
  // Cash taken for gift vouchers sold during the day is in the drawer too.
  const voucherCash = toPaise((await voucherSalesOfDay(ctx, id)).cash ?? 0)
  const expected = session.opening_cash_paise + (methodPaise.cash ?? 0) + dueCash + voucherCash - cashRefunds - supplierCash + cashIn - cashOut - safeDrops
  const nonZero = (paise: Record<string, number>) => Object.fromEntries(Object.entries(paise).filter(([, value]) => value !== 0).map(([method, value]) => [method, fromPaise(value)]))
  const counted = session.counted_cash_paise

  return {
    session: toDay(session), from: session.opened_at, to: session.closed_at ?? ctx.now().toISOString(),
    invoiceCount: sales?.bills ?? 0, totalSales: fromPaise(sales?.total ?? 0), salesByMethod: nonZero(methodPaise), creditSales: fromPaise(sales?.credit ?? 0),
    dueCollectedCash: fromPaise(dueCash), collectedByMethod: nonZero(collectedPaise), cancelledCount: cancelled?.bills ?? 0, returnsCount: returned.count, returnsTotal: fromPaise(returned.total),
    cashRefunds: fromPaise(cashRefunds), supplierPaymentsCash: fromPaise(supplierCash), voucherSalesCash: fromPaise(voucherCash), cashIn: fromPaise(cashIn), cashOut: fromPaise(cashOut), expensesCash: fromPaise(expensesCash), safeDrops: fromPaise(safeDrops),
    movements: movementRows.map(toMovement), expectedCash: fromPaise(expected), countedCash: money(counted), difference: counted === null ? null : fromPaise(counted - expected),
  }
}

/** A day's figures: worked out now for the open day, as frozen at close for a past day. */
export async function cashDaySummary(ctx: Ctx, sessionId: string): Promise<CashDaySummary | null> {
  const row = await sessionRow(ctx, sessionId)
  if (!row) return null
  if (row.status === 'closed' && row.summary_json) {
    try {
      const frozen = JSON.parse(row.summary_json) as Omit<CashDaySummary, 'session'>
      const session = toDay(row)
      return { ...frozen, session, countedCash: session.countedCash, difference: session.difference }
    } catch {
      /* a damaged copy: work it out again below */
    }
  }
  return workOut(ctx, row)
}

/** The open day's figures so far, or null when no day is open on this phone. */
export async function openCashDaySummary(ctx: Ctx): Promise<CashDaySummary | null> {
  const open = await getOpenCashDay(ctx)
  return open ? cashDaySummary(ctx, open.id) : null
}

/** Whether a difference this large needs a reason and a Manager (limit 0 = never). */
export function cashDifferenceNeedsApproval(difference: number, limit: number): boolean {
  return limit > 0 && Math.abs(toPaise(difference)) > toPaise(limit)
}

/** Whether the drawer holds more than the shop wants to keep in it (limit 0 = never). */
export function drawerOverLimit(expectedCash: number, limit: number): boolean {
  return limit > 0 && toPaise(expectedCash) > toPaise(limit)
}

export interface CloseDayInput {
  /** The cash in the drawer, typed as one amount. Not needed when notes are counted. */
  countedCash?: number
  /** Notes and coins counted: { 500: 3, 100: 5 }. When given, their total is the counted cash. */
  counts?: unknown
  /** Why the drawer is short or over; needed above the shop's limit. */
  notes?: string | null
  /** Cash left in the drawer for tomorrow. Left out: all of it stays. */
  floatLeft?: number | null
  /** Where the rest went. */
  restTo?: 'safe' | 'owner'
  /** What the UPI app and the card machine show for the day, to compare. */
  upiReported?: number | null
  cardReported?: number | null
  /** The Manager who approved a large difference, when the person closing is a Cashier. */
  approvedById?: string | null
}

/** Closes the day with the cash counted; the figures are frozen with it. */
export async function closeCashDay(ctx: Ctx, actor: Actor, input: CloseDayInput): Promise<CashDaySummary> {
  return inTransaction(ctx, async (tx) => {
    const open = await getOpenCashDay(tx)
    if (!open) throw new ShopError('No day is open on this phone.')
    const counted = cleanCounts(input.counts)
    const hasCounts = Object.keys(counted).length > 0
    const countedPaise = amountPaise(hasCounts ? countsTotal(counted) : input.countedCash, true)
    if (countedPaise === null) throw new ShopError('Enter the cash counted in the drawer.')

    const summary = await workOut(tx, (await sessionRow(tx, open.id)) as SessionRow)
    const expectedPaise = toPaise(summary.expectedCash)
    const differencePaise = countedPaise - expectedPaise
    const settings = await getSettings(tx)
    const notes = text(input.notes)
    let approvedBy: string | null = null
    if (cashDifferenceNeedsApproval(fromPaise(differencePaise), settings.cashDifferenceLimit)) {
      const vars = { amount: rupees(Math.abs(differencePaise)) }
      if (!notes) throw new ShopError(differencePaise < 0 ? 'The drawer is short by {amount}. Write the reason before closing.' : 'The drawer is over by {amount}. Write the reason before closing.', vars)
      if (await isSenior(tx, actor.id)) approvedBy = actor.name
      else if (await isSenior(tx, input.approvedById)) {
        approvedBy = (await tx.db.get<{ full_name: string }>('SELECT full_name FROM users WHERE id = ?', [input.approvedById as string]))?.full_name ?? null
      } else throw new ShopError("A difference of {amount} needs a Manager's approval.", vars)
    }

    let floatPaise: number | null = null
    if (input.floatLeft !== null && input.floatLeft !== undefined) {
      floatPaise = amountPaise(input.floatLeft, true)
      if (floatPaise === null) throw new ShopError('The cash left for tomorrow is not a valid amount.')
      if (floatPaise > countedPaise) throw new ShopError('The cash left for tomorrow cannot be more than the cash counted.')
    }
    const restTo = floatPaise === null || floatPaise === countedPaise ? null : input.restTo === 'owner' ? 'owner' : 'safe'
    const reported = (value: number | null | undefined, sentence: string): number | null => {
      if (value === null || value === undefined) return null
      const paise = amountPaise(value, true)
      if (paise === null) throw new ShopError(sentence)
      return paise
    }
    const upiPaise = reported(input.upiReported, 'The UPI app total is not a valid amount.')
    const cardPaise = reported(input.cardReported, 'The card machine total is not a valid amount.')

    const closedAt = tx.now().toISOString()
    const { session: _session, ...figures } = summary
    const frozen = { ...figures, to: closedAt, countedCash: fromPaise(countedPaise), difference: fromPaise(differencePaise) }
    await updateRow(tx, 'cash_sessions', open.id, {
      status: 'closed', closed_at: closedAt, closed_by: actor.name, expected_cash_paise: expectedPaise, counted_cash_paise: countedPaise, closing_counts: hasCounts ? JSON.stringify(counted) : null,
      float_left_paise: floatPaise, rest_to: restTo, upi_reported_paise: upiPaise, card_reported_paise: cardPaise, difference_approved_by: approvedBy, summary_json: JSON.stringify(frozen),
      notes: [open.notes, notes].filter(Boolean).join('\n') || null,
    })
    await logActivity(tx, actor, 'cash:close', {
      id: open.id, expected: summary.expectedCash, counted: fromPaise(countedPaise), difference: fromPaise(differencePaise), floatLeft: money(floatPaise), restTo, reason: notes, approvedById: input.approvedById ?? null,
    }, true)
    return (await cashDaySummary(tx, open.id)) as CashDaySummary
  })
}

// Past days ---------------------------------------------------------------------------

export interface CashDayQuery {
  /** Local days, YYYY-MM-DD, both included: days opened between them. */
  from?: string
  to?: string
  /** Only closed days that were short or over. */
  differencesOnly?: boolean
  limit?: number
  offset?: number
}

/** Days of every phone, newest first. */
export async function listCashDays(ctx: Ctx, query: CashDayQuery = {}): Promise<CashDay[]> {
  const where = ['deleted_at IS NULL']
  const params: SqlValue[] = []
  // opened_at is kept in UTC; a local day starts and ends at local midnight.
  const edge = (day: string, add: number): string | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
    if (!match) return null
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + add).toISOString()
  }
  const from = query.from ? edge(query.from, 0) : null
  const to = query.to ? edge(query.to, 1) : null
  if (from) { where.push('opened_at >= ?'); params.push(from) }
  if (to) { where.push('opened_at < ?'); params.push(to) }
  if (query.differencesOnly) where.push("status = 'closed' AND counted_cash_paise <> expected_cash_paise")
  params.push(Math.min(Math.max(query.limit ?? 60, 1), 500), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<SessionRow>(`SELECT * FROM cash_sessions WHERE ${where.join(' AND ')} ORDER BY opened_at DESC, id DESC LIMIT ? OFFSET ?`, params)
  return rows.map(toDay)
}

export interface CashReasonRow {
  kind: 'in' | 'out'
  reason: string
  entries: number
  total: number
}

/** Cash in and out between two local days (both included), added up by reason; cancelled entries are left out. */
export async function cashMovementReport(ctx: Ctx, from: string, to: string): Promise<CashReasonRow[]> {
  const start = new Date(`${from}T00:00:00`)
  const end = new Date(`${to}T00:00:00`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return []
  end.setDate(end.getDate() + 1)
  const rows = await ctx.db.all<{ kind: string; reason: string; entries: number; total: number }>(
    `SELECT kind, MIN(TRIM(reason)) AS reason, COUNT(*) AS entries, SUM(amount_paise) AS total FROM cash_movements
     WHERE deleted_at IS NULL AND cancelled_at IS NULL AND at >= ? AND at < ? GROUP BY kind, LOWER(TRIM(reason)) ORDER BY kind, total DESC`,
    [start.toISOString(), end.toISOString()],
  )
  return rows.map((r) => ({ kind: r.kind === 'in' ? 'in' : 'out', reason: r.reason, entries: r.entries, total: fromPaise(r.total) }))
}

/** Whether to remind the person to close the day: it is past the shop's reminder time, or the day was opened on an earlier date. */
export async function cashCloseReminder(ctx: Ctx): Promise<{ due: boolean; openedAt: string | null }> {
  const open = await getOpenCashDay(ctx)
  if (!open) return { due: false, openedAt: null }
  const settings = await getSettings(ctx)
  return { due: closeReminderDue(open.openedAt, settings.closeReminderTime, ctx.now()), openedAt: open.openedAt }
}
