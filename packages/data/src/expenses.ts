import { budgetState } from '@shop/core/cashRegister'
import { logActivity } from './activity'
import { isSenior, localDay } from './bills'
import { addCashMovementRow, getOpenCashDay } from './cashRegister'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx } from './context'
import type { SqlValue } from './driver'
import { fromPaise, toPaise } from './units'

/*
 * What the shop spends that is not stock: rent, electricity, tea, wages.
 *
 * Every expense is one row here, whoever paid and however. The monthly
 * profit takes its expenses from this table and nowhere else.
 *
 * An expense paid from the drawer also writes one cash out row in the open
 * day (cash_movements) and keeps its id. The drawer sum reads cash out rows
 * and never this table, so the expense comes off the expected cash exactly
 * once. The two rows are kept in step here: changing the amount changes the
 * cash out, removing the expense cancels it. Once that day is closed its
 * figures are frozen, so the amount can no longer be changed.
 */

export const EXPENSE_PAID_FROM = ['drawer', 'owner', 'bank', 'upi'] as const
export type ExpensePaidFrom = (typeof EXPENSE_PAID_FROM)[number]

/** Offered on the screen before the shop has made its own; a category is saved the first time it is used. */
export const DEFAULT_EXPENSE_CATEGORIES = ['Rent', 'Electricity', 'Salary', 'Tea & snacks', 'Transport', 'Shop supplies', 'Other'] as const

const MAX_AMOUNT = 10_000_000
const MAX_NAME = 60
const DAY = /^\d{4}-\d{2}-\d{2}$/

export interface ExpenseCategory {
  id: string
  name: string
  /** The most to spend on it in a month; 0 = no limit. */
  monthlyLimit: number
}

export interface Expense {
  id: string
  /** Local day, YYYY-MM-DD. */
  date: string
  categoryId: string
  category: string
  amount: number
  paidFrom: ExpensePaidFrom
  note: string | null
  userName: string | null
  /** The register day it came out of, when paid from the drawer during an open day. */
  cashSessionId: string | null
  /** 'app', or 'vyapar' for one brought in from Vyapar. */
  source: string
  at: string
}

export interface ExpenseInput {
  /** Local day, YYYY-MM-DD. Left out: today. An expense paid from the drawer is always today's. */
  date?: string
  /** An existing category… */
  categoryId?: string | null
  /** …or a name: the category with that name is used, or made. */
  category?: string | null
  amount: number
  paidFrom: ExpensePaidFrom
  note?: string | null
}

interface Row {
  id: string; expense_date: string; category_id: string; category: string; amount_paise: number; paid_from: string; note: string | null; user_name: string | null
  cash_session_id: string | null; cash_movement_id: string | null; source: string; at: string
}
const SELECT = `SELECT e.id, e.expense_date, e.category_id, c.name AS category, e.amount_paise, e.paid_from, e.note, e.user_name, e.cash_session_id, e.cash_movement_id, e.source, e.at
  FROM expenses e JOIN expense_categories c ON c.id = e.category_id`
const fromRow = (r: Row): Expense => ({
  id: r.id, date: r.expense_date, categoryId: r.category_id, category: r.category, amount: fromPaise(r.amount_paise), paidFrom: r.paid_from as ExpensePaidFrom, note: r.note, userName: r.user_name,
  cashSessionId: r.cash_session_id, source: r.source, at: r.at,
})

// Categories ----------------------------------------------------------------------------

export async function listExpenseCategories(ctx: Ctx): Promise<ExpenseCategory[]> {
  const rows = await ctx.db.all<{ id: string; name: string; monthly_limit_paise: number }>('SELECT id, name, monthly_limit_paise FROM expense_categories WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE')
  return rows.map((r) => ({ id: r.id, name: r.name, monthlyLimit: fromPaise(r.monthly_limit_paise) }))
}

/** The category with this name (capital letters do not matter), made if the shop does not have it yet. For use inside a larger change. */
export async function expenseCategoryFor(ctx: Ctx, name: string, source?: { source: string; ref: string }): Promise<{ id: string; name: string; created: boolean }> {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ')
  if (!clean) throw new ShopError('Choose what the expense was for.')
  if (clean.length > MAX_NAME) throw new ShopError('A category name can have at most {max} characters.', { max: MAX_NAME })
  const found = await ctx.db.get<{ id: string; name: string }>('SELECT id, name FROM expense_categories WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL', [clean])
  if (found) return { ...found, created: false }
  const id = await insertRow(ctx, 'expense_categories', { name: clean, source: source?.source ?? 'app', source_ref: source?.ref ?? null })
  return { id, name: clean, created: true }
}

/** Renames a category or sets its monthly limit (0 = no limit). For a Manager or Admin. */
export async function updateExpenseCategory(ctx: Ctx, actor: Actor, id: string, patch: { name?: string; monthlyLimit?: number }): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    if (!(await isSenior(tx, actor.id))) throw new ShopError('Only a Manager or Admin can change expense categories.')
    const before = await tx.db.get<{ name: string; monthly_limit_paise: number }>('SELECT name, monthly_limit_paise FROM expense_categories WHERE id = ? AND deleted_at IS NULL', [id])
    if (!before) throw new ShopError('This category no longer exists.')
    const values: { name?: string; monthly_limit_paise?: number } = {}
    if (patch.name !== undefined) {
      const name = patch.name.trim().replace(/\s+/g, ' ')
      if (!name) throw new ShopError('Give the category a name.')
      if (name.length > MAX_NAME) throw new ShopError('A category name can have at most {max} characters.', { max: MAX_NAME })
      const clash = await tx.db.get('SELECT 1 AS yes FROM expense_categories WHERE name = ? COLLATE NOCASE AND id <> ? AND deleted_at IS NULL', [name, id])
      if (clash) throw new ShopError('There is already a category named {name}.', { name })
      values.name = name
    }
    if (patch.monthlyLimit !== undefined) {
      const limit = Number(patch.monthlyLimit)
      if (!Number.isFinite(limit) || limit < 0 || limit > MAX_AMOUNT) throw new ShopError('The monthly limit is not a valid amount.')
      values.monthly_limit_paise = toPaise(limit)
    }
    await updateRow(tx, 'expense_categories', id, values)
    await logActivity(tx, actor, 'expense:category', { id, from: { name: before.name, monthlyLimit: fromPaise(before.monthly_limit_paise) }, to: patch }, true)
  })
}

// Expenses ------------------------------------------------------------------------------

function checkAmount(amount: unknown): number {
  const number = Number(amount)
  if (amount === null || amount === undefined || amount === '' || !Number.isFinite(number) || number <= 0 || number > MAX_AMOUNT || toPaise(number) === 0) throw new ShopError('Enter the amount.')
  return toPaise(number)
}

function checkDay(day: string, today: string): string {
  const date = new Date(`${day}T00:00:00`)
  if (!DAY.test(day) || Number.isNaN(date.getTime()) || localDay(date) !== day) throw new ShopError('Choose the date of the expense.')
  if (day > today) throw new ShopError('An expense cannot be dated after today.')
  return day
}

function checkPaidFrom(value: unknown): ExpensePaidFrom {
  if (!(EXPENSE_PAID_FROM as readonly unknown[]).includes(value)) throw new ShopError('Choose where the money came from.')
  return value as ExpensePaidFrom
}

async function categoryOf(ctx: Ctx, input: { categoryId?: string | null; category?: string | null }): Promise<{ id: string; name: string }> {
  if (input.categoryId) {
    const found = await ctx.db.get<{ id: string; name: string }>('SELECT id, name FROM expense_categories WHERE id = ? AND deleted_at IS NULL', [input.categoryId])
    if (!found) throw new ShopError('This category no longer exists.')
    return found
  }
  return expenseCategoryFor(ctx, input.category ?? '')
}

export async function getExpense(ctx: Ctx, id: string): Promise<Expense | null> {
  const row = await ctx.db.get<Row>(`${SELECT} WHERE e.id = ? AND e.deleted_at IS NULL`, [id])
  return row ? fromRow(row) : null
}

/** Records an expense. Anyone signed in may add one. */
export async function addExpense(ctx: Ctx, actor: Actor, input: ExpenseInput): Promise<Expense> {
  return inTransaction(ctx, async (tx) => {
    const paise = checkAmount(input.amount)
    const paidFrom = checkPaidFrom(input.paidFrom)
    const today = localDay(tx.now())
    const date = checkDay(input.date ?? today, today)
    const note = text(input.note)
    let movement: { id: string; sessionId: string } | null = null
    if (paidFrom === 'drawer') {
      // The cash leaves the drawer now, so it belongs to the day that is open now.
      if (date !== today) throw new ShopError('An expense paid from the drawer is entered on the day it is paid. For an earlier day choose another way it was paid.')
      if (!(await getOpenCashDay(tx))) throw new ShopError('Open the day before paying an expense from the drawer.')
    }
    const category = await categoryOf(tx, input)
    if (paidFrom === 'drawer') movement = await addCashMovementRow(tx, actor, { kind: 'out', amount: fromPaise(paise), reason: category.name, note })
    const id = await insertRow(tx, 'expenses', {
      expense_date: date, category_id: category.id, amount_paise: paise, paid_from: paidFrom, note, user_id: actor.id, user_name: actor.name,
      cash_session_id: movement?.sessionId ?? null, cash_movement_id: movement?.id ?? null, at: tx.now().toISOString(),
    })
    await logActivity(tx, actor, 'expense:add', { id, date, category: category.name, amount: fromPaise(paise), paidFrom, note }, paidFrom === 'drawer')
    return (await getExpense(tx, id)) as Expense
  })
}

/** True when the expense's cash came out of a day that is now closed: that day's figures are frozen. */
async function inClosedDay(ctx: Ctx, row: Row): Promise<boolean> {
  if (!row.cash_session_id) return false
  const session = await ctx.db.get<{ status: string }>('SELECT status FROM cash_sessions WHERE id = ?', [row.cash_session_id])
  return session?.status !== 'open'
}

const FROZEN = 'This expense was paid from the drawer on a day that is now closed. Only its category and note can be changed.'

/** Changes an expense, with the reason. For a Manager or Admin (or with one's approval). */
export async function updateExpense(ctx: Ctx, actor: Actor, id: string, patch: Partial<ExpenseInput>, reason: string, approvedById?: string | null): Promise<Expense> {
  return inTransaction(ctx, async (tx) => {
    const row = await tx.db.get<Row>(`${SELECT} WHERE e.id = ? AND e.deleted_at IS NULL`, [id])
    if (!row) throw new ShopError('This expense no longer exists.')
    if (!(await isSenior(tx, actor.id)) && !(await isSenior(tx, approvedById))) throw new ShopError("Changing an expense needs a Manager's approval.")
    const why = text(reason)
    if (!why) throw new ShopError('Write the reason.')

    const today = localDay(tx.now())
    const paise = patch.amount === undefined ? row.amount_paise : checkAmount(patch.amount)
    const paidFrom = patch.paidFrom === undefined ? (row.paid_from as ExpensePaidFrom) : checkPaidFrom(patch.paidFrom)
    const date = patch.date === undefined ? row.expense_date : checkDay(patch.date, today)
    const note = patch.note === undefined ? row.note : text(patch.note)
    const category = patch.categoryId || patch.category ? await categoryOf(tx, patch) : { id: row.category_id, name: row.category }
    const moneyChanged = paise !== row.amount_paise || paidFrom !== row.paid_from || date !== row.expense_date
    if (moneyChanged && (await inClosedDay(tx, row))) throw new ShopError(FROZEN)

    let sessionId = row.cash_session_id
    let movementId = row.cash_movement_id
    const now = tx.now().toISOString()
    if (row.cash_movement_id && moneyChanged) {
      // Its cash out row of the open day is cancelled; a new one is written below if it is still paid from the drawer.
      await updateRow(tx, 'cash_movements', row.cash_movement_id, { cancelled_at: now, cancelled_by: actor.name, cancel_reason: `Expense changed: ${why}`.slice(0, 200) })
      sessionId = null
      movementId = null
    }
    // An expense brought in from Vyapar as "cash" has no register day: it stays without one.
    const hadNoDay = row.paid_from === 'drawer' && !row.cash_movement_id
    if (paidFrom === 'drawer' && moneyChanged && !hadNoDay) {
      // One already in the open day keeps its date (a day left open overnight); otherwise the cash leaves the drawer today.
      const sameDay = Boolean(row.cash_movement_id) && date === row.expense_date
      if (!sameDay && date !== today) throw new ShopError('An expense paid from the drawer is entered on the day it is paid. For an earlier day choose another way it was paid.')
      if (!(await getOpenCashDay(tx))) throw new ShopError('Open the day before paying an expense from the drawer.')
      const movement = await addCashMovementRow(tx, actor, { kind: 'out', amount: fromPaise(paise), reason: category.name, note })
      sessionId = movement.sessionId
      movementId = movement.id
    } else if (movementId && !(await inClosedDay(tx, row))) {
      // Only the words changed: the cash out row of the open day says the same.
      await updateRow(tx, 'cash_movements', movementId, { reason: category.name, note })
    }
    // NULL has to be written when the link goes, so these two are set by hand (updateRow leaves undefined columns alone).
    // These three may have to become NULL, which updateRow cannot write (it leaves undefined columns alone); it stamps the row just after.
    await tx.db.run('UPDATE expenses SET cash_session_id = ?, cash_movement_id = ?, note = ? WHERE id = ?', [sessionId, movementId, note, id])
    await updateRow(tx, 'expenses', id, { expense_date: date, category_id: category.id, amount_paise: paise, paid_from: paidFrom })
    await logActivity(tx, actor, 'expense:update', {
      id, reason: why, approvedById: approvedById ?? null,
      from: { date: row.expense_date, category: row.category, amount: fromPaise(row.amount_paise), paidFrom: row.paid_from, note: row.note },
      to: { date, category: category.name, amount: fromPaise(paise), paidFrom, note },
    }, true)
    return (await getExpense(tx, id)) as Expense
  })
}

/** Removes an expense entered by mistake, with the reason. The row is kept, marked deleted. For a Manager or Admin (or with one's approval). */
export async function removeExpense(ctx: Ctx, actor: Actor, id: string, reason: string, approvedById?: string | null): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const row = await tx.db.get<Row>(`${SELECT} WHERE e.id = ? AND e.deleted_at IS NULL`, [id])
    if (!row) throw new ShopError('This expense no longer exists.')
    if (!(await isSenior(tx, actor.id)) && !(await isSenior(tx, approvedById))) throw new ShopError("Removing an expense needs a Manager's approval.")
    const why = text(reason)
    if (!why) throw new ShopError('Write the reason.')
    if (await inClosedDay(tx, row)) throw new ShopError('This expense was paid from the drawer on a day that is now closed. It cannot be removed.')
    const now = tx.now().toISOString()
    // The cash is back in the drawer: its cash out row no longer counts.
    if (row.cash_movement_id) await updateRow(tx, 'cash_movements', row.cash_movement_id, { cancelled_at: now, cancelled_by: actor.name, cancel_reason: `Expense removed: ${why}`.slice(0, 200) })
    await updateRow(tx, 'expenses', id, { delete_reason: why, deleted_at: now })
    await logActivity(tx, actor, 'expense:remove', { id, date: row.expense_date, category: row.category, amount: fromPaise(row.amount_paise), paidFrom: row.paid_from, reason: why, approvedById: approvedById ?? null }, true)
  })
}

export interface ExpenseQuery {
  /** Local days, YYYY-MM-DD, both included. */
  from?: string
  to?: string
  categoryId?: string
  paidFrom?: ExpensePaidFrom
  limit?: number
  offset?: number
}

/** Expenses, newest first. */
export async function listExpenses(ctx: Ctx, query: ExpenseQuery = {}): Promise<Expense[]> {
  const where = ['e.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (query.from) { where.push('e.expense_date >= ?'); params.push(query.from) }
  if (query.to) { where.push('e.expense_date <= ?'); params.push(query.to) }
  if (query.categoryId) { where.push('e.category_id = ?'); params.push(query.categoryId) }
  if (query.paidFrom) { where.push('e.paid_from = ?'); params.push(query.paidFrom) }
  params.push(Math.min(Math.max(query.limit ?? 200, 1), 1000), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<Row>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY e.expense_date DESC, e.at DESC, e.id DESC LIMIT ? OFFSET ?`, params)
  return rows.map(fromRow)
}

/** What was spent on local days from..to (both included), in all and per category, largest first. The monthly profit uses this. */
export async function expenseTotals(ctx: Ctx, from: string, to: string): Promise<{ total: number; byCategory: Array<{ category: string; total: number }> }> {
  const rows = await ctx.db.all<{ category: string; total: number }>(
    `SELECT c.name AS category, SUM(e.amount_paise) AS total FROM expenses e JOIN expense_categories c ON c.id = e.category_id
     WHERE e.deleted_at IS NULL AND e.expense_date >= ? AND e.expense_date <= ? GROUP BY c.id ORDER BY total DESC, c.name COLLATE NOCASE`,
    [from, to],
  )
  return { total: fromPaise(rows.reduce((sum, r) => sum + r.total, 0)), byCategory: rows.map((r) => ({ category: r.category, total: fromPaise(r.total) })) }
}

/** The same range by where the money came from. */
export async function expenseTotalsByPaidFrom(ctx: Ctx, from: string, to: string): Promise<Record<ExpensePaidFrom, number>> {
  const rows = await ctx.db.all<{ paid_from: string; total: number }>('SELECT paid_from, SUM(amount_paise) AS total FROM expenses WHERE deleted_at IS NULL AND expense_date >= ? AND expense_date <= ? GROUP BY paid_from', [from, to])
  const result: Record<ExpensePaidFrom, number> = { drawer: 0, owner: 0, bank: 0, upi: 0 }
  for (const row of rows) if (row.paid_from in result) result[row.paid_from as ExpensePaidFrom] = fromPaise(row.total)
  return result
}

/** Totals per month (YYYY-MM) for local days from..to, oldest first; months with nothing spent are left out. */
export async function expensesByMonth(ctx: Ctx, from: string, to: string): Promise<Array<{ month: string; total: number }>> {
  const rows = await ctx.db.all<{ month: string; total: number }>(
    'SELECT SUBSTR(expense_date, 1, 7) AS month, SUM(amount_paise) AS total FROM expenses WHERE deleted_at IS NULL AND expense_date >= ? AND expense_date <= ? GROUP BY 1 ORDER BY 1',
    [from, to],
  )
  return rows.map((r) => ({ month: r.month, total: fromPaise(r.total) }))
}

export interface ExpenseBudget {
  categoryId: string
  category: string
  limit: number
  spent: number
  /** 'over' past the limit, 'near' from 80 % of it. */
  state: 'ok' | 'near' | 'over'
}

/** Every category with a monthly limit and what was spent on it in the month (YYYY-MM; left out: this month). */
export async function expenseBudgets(ctx: Ctx, month?: string): Promise<ExpenseBudget[]> {
  const wanted = month && /^\d{4}-\d{2}$/.test(month) ? month : localDay(ctx.now()).slice(0, 7)
  const rows = await ctx.db.all<{ id: string; name: string; monthly_limit_paise: number; spent: number | null }>(
    `SELECT c.id, c.name, c.monthly_limit_paise, (SELECT SUM(e.amount_paise) FROM expenses e WHERE e.category_id = c.id AND e.deleted_at IS NULL AND SUBSTR(e.expense_date, 1, 7) = ?) AS spent
     FROM expense_categories c WHERE c.deleted_at IS NULL AND c.monthly_limit_paise > 0 ORDER BY c.name COLLATE NOCASE`,
    [wanted],
  )
  return rows.map((r) => {
    const limit = fromPaise(r.monthly_limit_paise)
    const spent = fromPaise(r.spent ?? 0)
    return { categoryId: r.id, category: r.name, limit, spent, state: budgetState({ limit, spent }) }
  })
}
