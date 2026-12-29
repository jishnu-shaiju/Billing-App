import { roundMoney } from '@shop/core/billing'
import { targetUnitOf } from '@shop/core/employeeJobs'
import { addDays, daysBetween } from '@shop/core/employeeView'
import { logActivity } from '../activity'
import { localDay } from '../bills'
import { inTransaction, insertRow, ShopError, softDelete, updateRow, type Actor, type Ctx } from '../context'
import type { SqlValue } from '../driver'
import { fromPaise, toPaise } from '../units'
import { cleanLine, isStaffDay, isMonth, listEmployees, moneyOf, needEmployee, needPayRight, needStaffRight, type Employee, type EmployeeJob, type PayType } from './people'
import { leaveBalances, leaveByDay, listAttendance, listHolidays, listStaffShifts, monthEnd, plannedMinutes, rosterByDay, type AttendanceRecord, type LeaveKind, type StaffShift } from './time'

/*
 * Money for staff: advances, the late rule, bonuses for many people, the
 * month's salary sheet and paying it, the scorecard and the alerts, and
 * someone leaving the shop.
 *
 * Money that leaves the shop for staff is in two tables only:
 * salary_payments (what was handed over, after what was taken off) and
 * staff_advances (given, paid back, taken off a salary). An advance taken off
 * a salary is not money moving, so the cost of staff in a period is
 * salaryPaid + advancesGiven − advancesPaidBack.
 *
 * Nothing here writes the cash register. Salary or an advance paid in cash
 * is recorded with method 'cash' so the register can be told.
 */

export const STAFF_PAY_METHODS = ['cash', 'upi', 'bank'] as const
export type StaffPayMethod = (typeof STAFF_PAY_METHODS)[number]
const isPayMethod = (value: unknown): value is StaffPayMethod => (STAFF_PAY_METHODS as readonly string[]).includes(String(value))

// ---------- Advances ----------

export type AdvanceKind = 'advance' | 'repaid' | 'deducted'

export interface AdvanceEntry {
  id: string
  employeeId: string
  employeeName: string
  kind: AdvanceKind
  amount: number
  /** cash, upi, bank; 'salary' for a deduction. */
  method: string
  note: string
  by: string
  /** Local day. */
  day: string
  at: string
  /** What the person owed after this entry. */
  balance: number
}

async function advanceDuePaise(ctx: Ctx, employeeId: string): Promise<number> {
  const row = await ctx.db.get<{ due: number | null }>(
    "SELECT SUM(CASE kind WHEN 'advance' THEN amount_paise ELSE -amount_paise END) AS due FROM staff_advances WHERE employee_id = ? AND deleted_at IS NULL", [employeeId])
  return Math.max(row?.due ?? 0, 0)
}

async function addAdvance(tx: Ctx, actor: Actor, employee: Employee, kind: AdvanceKind, amount: number, method: string, note: string, salaryPaymentId: string | null = null): Promise<string> {
  const due = await advanceDuePaise(tx, employee.id)
  if (kind === 'advance' && !employee.active) throw new ShopError('{name} no longer works here.', { name: employee.name })
  if (kind !== 'advance' && toPaise(amount) > due) throw new ShopError('{name} owes only {amount}.', { name: employee.name, amount: `₹${fromPaise(due).toFixed(2)}` })
  const now = tx.now()
  const id = await insertRow(tx, 'staff_advances', {
    employee_id: employee.id, kind, amount_paise: toPaise(amount), method, note: note || null, entry_date: localDay(now), at: now.toISOString(),
    salary_payment_id: salaryPaymentId, user_id: actor.id, user_name: actor.name,
  })
  await logActivity(tx, actor, `advances:${kind}`, { id, employeeId: employee.id, name: employee.name, amount, method }, true)
  return id
}

function advanceAmount(value: unknown): number {
  const amount = roundMoney(Number(value))
  if (!Number.isFinite(Number(value)) || amount <= 0 || amount > 1_000_000) throw new ShopError('Enter the amount.')
  return amount
}

/** An advance given to one person, or money they paid back. (An advance taken off a salary is recorded by paySalary.) */
export async function recordAdvance(ctx: Ctx, actor: Actor, input: { employeeId: string; kind: 'advance' | 'repaid'; amount: number; method: StaffPayMethod; note?: string }): Promise<AdvanceEntry> {
  if (input?.kind !== 'advance' && input?.kind !== 'repaid') throw new ShopError('Choose: advance given or paid back.')
  if (!isPayMethod(input?.method)) throw new ShopError('Choose cash, UPI or bank.')
  const amount = advanceAmount(input?.amount)
  const id = await inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    return addAdvance(tx, actor, await needEmployee(tx, input.employeeId), input.kind, amount, input.method, cleanLine(input?.note, 200))
  })
  return (await listAdvances(ctx, input.employeeId)).find((entry) => entry.id === id) as AdvanceEntry
}

/** The same advance to several people at once (a festival advance). All of it is saved, or none. */
export async function giveAdvanceToMany(ctx: Ctx, actor: Actor, input: { employeeIds: readonly string[]; amount: number; method: StaffPayMethod; note?: string }): Promise<number> {
  const amount = advanceAmount(input?.amount)
  if (!isPayMethod(input?.method)) throw new ShopError('Choose cash, UPI or bank.')
  const ids = [...new Set((input?.employeeIds ?? []).map(String).filter(Boolean))]
  if (!ids.length) throw new ShopError('Choose who gets the advance.')
  if (ids.length > 500) throw new ShopError('Too many people in one go.')
  return inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    for (const id of ids) await addAdvance(tx, actor, await needEmployee(tx, id), 'advance', amount, input.method, cleanLine(input?.note, 200))
    return ids.length
  })
}

/** Advance entries, newest first, each with what was owed after it; one person or everyone. */
export async function listAdvances(ctx: Ctx, employeeId?: string | null): Promise<AdvanceEntry[]> {
  const rows = await ctx.db.all<{ id: string; employee_id: string; employee_name: string; kind: AdvanceKind; amount_paise: number; method: string; note: string | null; user_name: string | null; entry_date: string; at: string }>(
    `SELECT a.id, a.employee_id, e.name AS employee_name, a.kind, a.amount_paise, a.method, a.note, a.user_name, a.entry_date, a.at
       FROM staff_advances a JOIN employees e ON e.id = a.employee_id WHERE a.deleted_at IS NULL ${employeeId ? 'AND a.employee_id = ?' : ''} ORDER BY a.at, a.id`, employeeId ? [employeeId] : [])
  const running = new Map<string, number>()
  return rows.map((row) => {
    const balance = (running.get(row.employee_id) ?? 0) + (row.kind === 'advance' ? row.amount_paise : -row.amount_paise)
    running.set(row.employee_id, balance)
    return {
      id: row.id, employeeId: row.employee_id, employeeName: row.employee_name, kind: row.kind, amount: fromPaise(row.amount_paise), method: row.method,
      note: row.note ?? '', by: row.user_name ?? '', day: row.entry_date, at: row.at, balance: fromPaise(balance),
    }
  }).reverse()
}

// ---------- Late rule ----------

export interface StaffPayRules {
  /** This many late days in a month cost one cut; 0 = no cut for coming late. */
  lateEvery: number
  /** Days of pay in one cut: 0.5 or 1. */
  cutDays: number
}

export async function getPayRules(ctx: Ctx): Promise<StaffPayRules> {
  const row = await ctx.db.get<{ late_every: number; cut_half_days: number }>('SELECT late_every, cut_half_days FROM staff_pay_rules WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1')
  return row ? { lateEvery: row.late_every, cutDays: row.cut_half_days === 2 ? 1 : 0.5 } : { lateEvery: 0, cutDays: 0.5 }
}

export async function savePayRules(ctx: Ctx, actor: Actor, rules: StaffPayRules): Promise<StaffPayRules> {
  const lateEvery = Number(rules?.lateEvery ?? 0)
  if (!Number.isInteger(lateEvery) || lateEvery < 0 || lateEvery > 31) throw new ShopError('Enter how many late days cost a cut (0 to 31; 0 = no cut).')
  const cutDays = Number(rules?.cutDays ?? 0.5)
  if (cutDays !== 0.5 && cutDays !== 1) throw new ShopError('A cut is half a day or one day of pay.')
  await inTransaction(ctx, async (tx) => {
    await needPayRight(tx, actor)
    const values = { late_every: lateEvery, cut_half_days: cutDays === 1 ? 2 : 1 }
    const existing = await tx.db.get<{ id: string }>('SELECT id FROM staff_pay_rules WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1')
    if (existing) await updateRow(tx, 'staff_pay_rules', existing.id, values)
    else await insertRow(tx, 'staff_pay_rules', values)
    await logActivity(tx, actor, 'salary:lateRule', { lateEvery, cutDays }, true)
  })
  return { lateEvery, cutDays }
}

/** Days of pay the rule takes off for this many late days. */
export const lateCutDays = (rules: StaffPayRules, lateDays: number): number => (rules.lateEvery > 0 ? Math.floor(lateDays / rules.lateEvery) * rules.cutDays : 0)

// ---------- Bonuses for many ----------

export interface StaffBonus { id: string; month: string; employeeId: string; employeeName: string; name: string; amount: number; by: string }

export async function listBonuses(ctx: Ctx, month: string): Promise<StaffBonus[]> {
  if (!isMonth(month)) throw new ShopError('Choose the month.')
  const rows = await ctx.db.all<{ id: string; month: string; employee_id: string; employee_name: string; name: string; amount_paise: number; user_name: string | null }>(
    `SELECT b.id, b.month, b.employee_id, e.name AS employee_name, b.name, b.amount_paise, b.user_name FROM staff_bonuses b JOIN employees e ON e.id = b.employee_id
      WHERE b.deleted_at IS NULL AND b.month = ? ORDER BY e.name COLLATE NOCASE, b.created_at`, [month])
  return rows.map((row) => ({ id: row.id, month: row.month, employeeId: row.employee_id, employeeName: row.employee_name, name: row.name, amount: fromPaise(row.amount_paise), by: row.user_name ?? '' }))
}

const isPaid = async (ctx: Ctx, month: string, employeeId: string) => !!(await ctx.db.get('SELECT 1 AS yes FROM salary_payments WHERE month = ? AND employee_id = ? AND deleted_at IS NULL', [month, employeeId]))

/** What a percentage is taken of: the monthly salary, or 26 days of a daily wage. */
export const bonusBase = (employee: { payType: PayType; payRate: number }): number => (employee.payType === 'daily' ? employee.payRate * 26 : employee.payRate)

/**
 * Gives the same bonus to several people for a month: a fixed amount each, or
 * a percentage of their pay. It is paid with that month's salary, so nobody
 * already paid for the month can be included.
 */
export async function giveBonusToMany(ctx: Ctx, actor: Actor, input: { month: string; name: string; mode: 'amount' | 'percent'; value: number; employeeIds: readonly string[] }): Promise<StaffBonus[]> {
  const month = String(input?.month ?? '')
  if (!isMonth(month)) throw new ShopError('Choose the month.')
  const name = cleanLine(input?.name, 60)
  if (!name) throw new ShopError('Give the bonus a name, for example Onam bonus.')
  const percent = input?.mode === 'percent'
  const value = Number(input?.value)
  if (!Number.isFinite(value) || value <= 0 || (percent ? value > 200 : value > 1_000_000)) throw new ShopError(percent ? 'Enter the percentage (up to 200).' : 'Enter the bonus amount.')
  const ids = [...new Set((input?.employeeIds ?? []).map(String).filter(Boolean))]
  if (!ids.length) throw new ShopError('Choose who gets the bonus.')
  if (ids.length > 500) throw new ShopError('Too many people in one go.')
  await inTransaction(ctx, async (tx) => {
    await needPayRight(tx, actor)
    for (const id of ids) {
      const employee = await needEmployee(tx, id)
      if (await isPaid(tx, month, id)) throw new ShopError('{name} is already paid for {month}.', { name: employee.name, month })
      const amount = roundMoney(percent ? (bonusBase(employee) * value) / 100 : value)
      if (amount <= 0) throw new ShopError('{name} has no pay set, so a percentage gives nothing. Set their pay or give an amount.', { name: employee.name })
      await insertRow(tx, 'staff_bonuses', { month, employee_id: id, name, amount_paise: toPaise(amount), user_name: actor.name })
    }
    await logActivity(tx, actor, 'salary:bonusRun', { month, name, mode: percent ? 'percent' : 'amount', value, people: ids.length }, true)
  })
  return (await listBonuses(ctx, month)).filter((bonus) => bonus.name === name && ids.includes(bonus.employeeId))
}

/** Takes a bonus back, while that month's salary is not paid. */
export async function removeBonus(ctx: Ctx, actor: Actor, id: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    await needPayRight(tx, actor)
    const bonus = await tx.db.get<{ month: string; employee_id: string; name: string; employee_name: string }>(
      'SELECT b.month, b.employee_id, b.name, e.name AS employee_name FROM staff_bonuses b JOIN employees e ON e.id = b.employee_id WHERE b.id = ? AND b.deleted_at IS NULL', [id])
    if (!bonus) throw new ShopError('This bonus no longer exists.')
    if (await isPaid(tx, bonus.month, bonus.employee_id)) throw new ShopError('{name} is already paid for {month}: the bonus went with that salary.', { name: bonus.employee_name, month: bonus.month })
    await softDelete(tx, 'staff_bonuses', id)
    await logActivity(tx, actor, 'salary:removeBonus', { id, month: bonus.month, name: bonus.name, employee: bonus.employee_name }, true)
  })
}

// ---------- Sales of each login ----------

interface TillFigures { bills: number; sales: number; discounts: number; cancelled: number }

/** Bills of each login between two local days: bills that count, their value and discounts, and how many were cancelled. */
async function tillByUser(ctx: Ctx, from: string, to: string): Promise<Map<string, TillFigures>> {
  const rows = await ctx.db.all<{ user_id: string; bills: number; sales: number; discounts: number; cancelled: number }>(
    `SELECT user_id,
            SUM(CASE WHEN status <> 'cancelled' THEN 1 ELSE 0 END) AS bills,
            SUM(CASE WHEN status <> 'cancelled' THEN total_paise ELSE 0 END) AS sales,
            SUM(CASE WHEN status <> 'cancelled' THEN discount_paise ELSE 0 END) AS discounts,
            SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
       FROM invoices WHERE deleted_at IS NULL AND user_id IS NOT NULL AND bill_date >= ? AND bill_date <= ? GROUP BY user_id`, [`${from}T00:00:00`, `${to}T23:59:59`])
  return new Map(rows.map((row) => [row.user_id, { bills: row.bills, sales: fromPaise(row.sales), discounts: fromPaise(row.discounts), cancelled: row.cancelled }]))
}

// ---------- Salary ----------

export interface SalaryPayment {
  id: string
  month: string
  employeeId: string
  employeeName: string
  basePay: number
  overtimePay: number
  /** Bonuses given to many people for the month. */
  runBonus: number
  /** A bonus typed when paying. */
  bonus: number
  incentive: number
  lateCut: number
  advanceDeducted: number
  otherDeducted: number
  /** What was handed over. */
  net: number
  method: StaffPayMethod
  note: string
  by: string
  /** Local day it was paid. */
  paidOn: string
  at: string
}

export interface SalaryLine {
  employeeId: string
  name: string
  job: EmployeeJob
  payType: PayType
  payRate: number
  employedDays: number
  daysPresent: number
  paidLeave: number
  unpaidLeave: number
  holidays: number
  /** Rostered for a shift, no clock-in, no leave. */
  absent: number
  overtimeHours: number
  basePay: number
  overtimePay: number
  advanceDue: number
  lateDays: number
  lateCutDays: number
  lateCut: number
  runBonus: number
  bonusNames: string[]
  /** The month's sales target, how far they are, and what reaching it adds. */
  target: { goal: number; done: number; offered: number } | null
  incentive: number
  /** What the month comes to before anything typed when paying: pay, overtime, bonuses and incentive, less the late cut. */
  due: number
  /** Set once paid. Until then the line is a draft that still changes with attendance. */
  paid: SalaryPayment | null
}

interface PaymentRow {
  id: string; month: string; employee_id: string; employee_name: string; base_paise: number; overtime_paise: number; run_bonus_paise: number; bonus_paise: number; incentive_paise: number
  late_cut_paise: number; advance_deducted_paise: number; other_deducted_paise: number; net_paise: number; method: StaffPayMethod; note: string | null; user_name: string | null; paid_on: string; at: string
}

const PAYMENT_SQL = 'SELECT p.*, e.name AS employee_name FROM salary_payments p JOIN employees e ON e.id = p.employee_id WHERE p.deleted_at IS NULL'

const toPayment = (row: PaymentRow): SalaryPayment => ({
  id: row.id, month: row.month, employeeId: row.employee_id, employeeName: row.employee_name, basePay: fromPaise(row.base_paise), overtimePay: fromPaise(row.overtime_paise),
  runBonus: fromPaise(row.run_bonus_paise), bonus: fromPaise(row.bonus_paise), incentive: fromPaise(row.incentive_paise), lateCut: fromPaise(row.late_cut_paise),
  advanceDeducted: fromPaise(row.advance_deducted_paise), otherDeducted: fromPaise(row.other_deducted_paise), net: fromPaise(row.net_paise), method: row.method, note: row.note ?? '',
  by: row.user_name ?? '', paidOn: row.paid_on, at: row.at,
})

export async function listSalaryPayments(ctx: Ctx, month: string): Promise<SalaryPayment[]> {
  if (!isMonth(month)) throw new ShopError('Choose the month.')
  return (await ctx.db.all<PaymentRow>(`${PAYMENT_SQL} AND p.month = ? ORDER BY e.name COLLATE NOCASE`, [month])).map(toPayment)
}

/** Overtime: minutes beyond the planned day, counted when at least this long. */
const OVERTIME_MIN_MINUTES = 15

interface SheetContext {
  today: string
  holidays: Set<string>
  leave: Map<string, Map<string, LeaveKind>>
  roster: Map<string, Map<string, string | null>>
  shifts: Map<string, StaffShift>
  records: AttendanceRecord[]
  paid: Map<string, SalaryPayment>
  rules: StaffPayRules
  bonuses: Map<string, { total: number; names: string[] }>
  till: Map<string, TillFigures>
}

function salaryLine(employee: Employee, month: string, context: SheetContext): SalaryLine | null {
  const first = `${month}-01`
  const last = monthEnd(month)
  const from = employee.joinedOn && employee.joinedOn > first ? employee.joinedOn : first
  const to = employee.leftOn && employee.leftOn < last ? employee.leftOn : last
  const paid = context.paid.get(employee.id) ?? null
  if (from > to && !paid) return null
  const employed = from <= to ? daysBetween(from, to) : []
  const records = context.records.filter((record) => record.employeeId === employee.id)
  const presentDays = new Set(records.map((record) => record.day))
  const leave = context.leave.get(employee.id) ?? new Map<string, LeaveKind>()
  const roster = context.roster.get(employee.id) ?? new Map<string, string | null>()
  let paidLeave = 0
  let unpaidLeave = 0
  let holidays = 0
  let absent = 0
  for (const day of employed) {
    if (context.holidays.has(day)) {
      holidays += 1
      continue
    }
    const kind = leave.get(day)
    if (kind === 'unpaid') unpaidLeave += 1
    else if (kind) paidLeave += 1
    else if (day <= context.today && roster.get(day) && !presentDays.has(day)) absent += 1
  }
  // Overtime against the plan of that day: the rostered shift first, then their usual day. A rostered day off has no plan.
  let overtimeMinutes = 0
  for (const record of records) {
    if (record.minutes === null) continue
    const planned = roster.get(record.day)
    const shift = planned ? context.shifts.get(planned) : null
    const start = shift ? shift.start : roster.has(record.day) ? '' : employee.dayStart
    const end = shift ? shift.end : roster.has(record.day) ? '' : employee.dayEnd
    if (!start || !end) continue
    const extra = record.minutes - plannedMinutes(start, end)
    if (extra >= OVERTIME_MIN_MINUTES) overtimeMinutes += extra
  }
  const overtimeHours = Math.round((overtimeMinutes / 60) * 10) / 10
  const daysInMonth = daysBetween(first, last).length
  const basePay = employee.payType === 'daily'
    ? roundMoney(employee.payRate * (presentDays.size + paidLeave))
    : roundMoney((employee.payRate / daysInMonth) * Math.max(employed.length - unpaidLeave - absent, 0))
  // Late rule: so many late days cost half a day or a day of pay, never more than the pay itself.
  const lateDays = new Set(records.filter((record) => record.late).map((record) => record.day)).size
  const cutDays = lateCutDays(context.rules, lateDays)
  const dayPay = employee.payType === 'daily' ? employee.payRate : employee.payRate / daysInMonth
  const lateCut = Math.min(roundMoney(dayPay * cutDays), basePay)
  // The target counts the bills made with the person's own login, over the month so far.
  const target = employee.targetGoal > 0 && targetUnitOf(employee.job) === 'sales'
    ? { goal: employee.targetGoal, done: roundMoney((employee.userId ? context.till.get(employee.userId)?.sales : 0) ?? 0), offered: employee.targetIncentive }
    : null
  const bonuses = context.bonuses.get(employee.id)
  const overtimePay = roundMoney(overtimeHours * employee.overtimeRate)
  const runBonus = roundMoney(bonuses?.total ?? 0)
  const incentive = target && target.done >= target.goal ? target.offered : 0
  return {
    employeeId: employee.id, name: employee.name, job: employee.job, payType: employee.payType, payRate: employee.payRate,
    employedDays: employed.length, daysPresent: presentDays.size, paidLeave, unpaidLeave, holidays, absent, overtimeHours, basePay, overtimePay,
    advanceDue: employee.advanceDue, lateDays, lateCutDays: cutDays, lateCut, runBonus, bonusNames: bonuses?.names ?? [], target, incentive,
    due: roundMoney(basePay + overtimePay + runBonus + incentive - lateCut), paid,
  }
}

/**
 * The month's salary sheet. Monthly pay: the salary for the days employed,
 * less unpaid leave and rostered days not worked. Daily wage: days worked
 * plus paid leave. Overtime: hours past the planned day at their overtime
 * rate. A line is a draft until it is paid.
 */
export async function salarySheet(ctx: Ctx, month: string): Promise<SalaryLine[]> {
  if (!isMonth(month)) throw new ShopError('Choose the month.')
  const today = localDay(ctx.now())
  if (month > today.slice(0, 7)) throw new ShopError('That month has not started yet.')
  const first = `${month}-01`
  const last = monthEnd(month)
  const staff = await listEmployees(ctx, { includeFormer: true })
  const context: SheetContext = {
    today,
    holidays: new Set((await listHolidays(ctx, first, last)).map((holiday) => holiday.day)),
    leave: await leaveByDay(ctx, first, last),
    roster: await rosterByDay(ctx, first, last),
    shifts: new Map((await listStaffShifts(ctx, true)).map((shift) => [shift.id, shift])),
    records: await listAttendance(ctx, first, last),
    paid: new Map((await listSalaryPayments(ctx, month)).map((payment) => [payment.employeeId, payment])),
    rules: await getPayRules(ctx),
    bonuses: new Map(),
    // The bills are only read when someone has a target.
    till: staff.some((employee) => employee.targetGoal > 0) ? await tillByUser(ctx, first, last) : new Map(),
  }
  for (const bonus of await listBonuses(ctx, month)) {
    const entry = context.bonuses.get(bonus.employeeId) ?? { total: 0, names: [] }
    entry.total += bonus.amount
    if (!entry.names.includes(bonus.name)) entry.names.push(bonus.name)
    context.bonuses.set(bonus.employeeId, entry)
  }
  return staff
    .filter((employee) => (employee.active || (employee.leftOn ?? '') >= first || context.paid.has(employee.id)) && (!employee.joinedOn || employee.joinedOn <= last))
    .map((employee) => salaryLine(employee, month, context))
    .filter((line): line is SalaryLine => line !== null)
}

export interface SalaryPayInput {
  month: string
  employeeId: string
  method: StaffPayMethod
  /** A bonus for this person only; needs the note. */
  bonus?: number
  /** How much of their advance to take off. */
  advanceDeducted?: number
  /** Anything else taken off; needs the note. */
  otherDeducted?: number
  note?: string
}

/**
 * Pays one person's salary for the month. The pay is worked out again here,
 * not taken from the screen. An advance taken off is recorded against the
 * person. The method says how the money left the shop.
 */
export async function paySalary(ctx: Ctx, actor: Actor, input: SalaryPayInput): Promise<SalaryPayment> {
  const month = String(input?.month ?? '')
  if (!isMonth(month)) throw new ShopError('Choose the month.')
  if (!isPayMethod(input?.method)) throw new ShopError('Choose cash, UPI or bank.')
  const bonus = moneyOf(input?.bonus, 10_000_000, 'Enter a valid bonus.')
  const advanceDeducted = moneyOf(input?.advanceDeducted, 10_000_000, 'Enter a valid advance to take off.')
  const otherDeducted = moneyOf(input?.otherDeducted, 10_000_000, 'Enter a valid other deduction.')
  const note = cleanLine(input?.note, 200)
  if ((bonus > 0 || otherDeducted > 0) && !note) throw new ShopError('Say what the bonus or other deduction is for.')
  return inTransaction(ctx, async (tx) => {
    await needPayRight(tx, actor)
    const employee = await needEmployee(tx, input.employeeId)
    const line = (await salarySheet(tx, month)).find((entry) => entry.employeeId === employee.id)
    if (!line) throw new ShopError('{name} did not work here in that month.', { name: employee.name })
    if (line.paid) throw new ShopError('{name} is already paid for {month}.', { name: employee.name, month })
    if (toPaise(advanceDeducted) > toPaise(line.advanceDue)) throw new ShopError('{name} owes only {amount} in advances.', { name: employee.name, amount: `₹${line.advanceDue.toFixed(2)}` })
    const net = roundMoney(line.due + bonus - advanceDeducted - otherDeducted)
    if (net < 0) throw new ShopError('What is taken off is more than the pay.')
    const now = tx.now()
    const id = await insertRow(tx, 'salary_payments', {
      month, employee_id: employee.id, base_paise: toPaise(line.basePay), overtime_paise: toPaise(line.overtimePay), run_bonus_paise: toPaise(line.runBonus), bonus_paise: toPaise(bonus),
      incentive_paise: toPaise(line.incentive), late_cut_paise: toPaise(line.lateCut), advance_deducted_paise: toPaise(advanceDeducted), other_deducted_paise: toPaise(otherDeducted),
      net_paise: toPaise(net), method: input.method, note: note || null, paid_on: localDay(now), at: now.toISOString(), user_id: actor.id, user_name: actor.name,
    })
    if (advanceDeducted > 0) await addAdvance(tx, actor, employee, 'deducted', advanceDeducted, 'salary', `Salary ${month}`, id)
    await logActivity(tx, actor, 'salary:pay', { id, month, employeeId: employee.id, name: employee.name, net, method: input.method }, true)
    return toPayment((await tx.db.get<PaymentRow>(`${PAYMENT_SQL} AND p.id = ?`, [id])) as PaymentRow)
  })
}

/** Takes back a salary payment entered by mistake: the month is a draft again, and an advance that was taken off is owed again. */
export async function cancelSalaryPayment(ctx: Ctx, actor: Actor, id: string, reason: string): Promise<void> {
  const why = cleanLine(reason, 200)
  if (!why) throw new ShopError('Say why the payment is taken back.')
  await inTransaction(ctx, async (tx) => {
    await needPayRight(tx, actor)
    const row = await tx.db.get<PaymentRow>(`${PAYMENT_SQL} AND p.id = ?`, [id])
    if (!row) throw new ShopError('This salary payment no longer exists.')
    await updateRow(tx, 'salary_payments', id, { delete_reason: why })
    await softDelete(tx, 'salary_payments', id)
    for (const advance of await tx.db.all<{ id: string }>('SELECT id FROM staff_advances WHERE salary_payment_id = ? AND deleted_at IS NULL', [id])) await softDelete(tx, 'staff_advances', advance.id)
    await logActivity(tx, actor, 'salary:cancelPayment', { id, month: row.month, name: row.employee_name, net: fromPaise(row.net_paise), reason: why }, true)
  })
}

// ---------- What staff cost ----------

function needDays(from: string, to: string): void {
  if (!isStaffDay(from) || !isStaffDay(to) || from > to) throw new ShopError('Choose a valid date range.')
}

async function sumPaise(ctx: Ctx, sql: string, params: SqlValue[]): Promise<number> {
  return fromPaise((await ctx.db.get<{ total: number | null }>(sql, params))?.total ?? 0)
}

/** Salary handed over (after what was taken off) between two local days, both included, in rupees. With `method`, only what was paid that way. */
export async function salaryPaid(ctx: Ctx, from: string, to: string, method?: StaffPayMethod): Promise<number> {
  needDays(from, to)
  return sumPaise(ctx, `SELECT SUM(net_paise) AS total FROM salary_payments WHERE deleted_at IS NULL AND paid_on BETWEEN ? AND ? ${method ? 'AND method = ?' : ''}`, method ? [from, to, method] : [from, to])
}

/** Advances given to staff between two local days, both included, in rupees. */
export async function advancesGiven(ctx: Ctx, from: string, to: string, method?: StaffPayMethod): Promise<number> {
  needDays(from, to)
  return sumPaise(ctx, `SELECT SUM(amount_paise) AS total FROM staff_advances WHERE deleted_at IS NULL AND kind = 'advance' AND entry_date BETWEEN ? AND ? ${method ? 'AND method = ?' : ''}`, method ? [from, to, method] : [from, to])
}

/** Advances staff paid back in money (not taken off a salary) between two local days, in rupees. */
export async function advancesPaidBack(ctx: Ctx, from: string, to: string, method?: StaffPayMethod): Promise<number> {
  needDays(from, to)
  return sumPaise(ctx, `SELECT SUM(amount_paise) AS total FROM staff_advances WHERE deleted_at IS NULL AND kind = 'repaid' AND entry_date BETWEEN ? AND ? ${method ? 'AND method = ?' : ''}`, method ? [from, to, method] : [from, to])
}

// ---------- Scorecard and alerts ----------

export type StaffFlagKind = 'discounts' | 'cancelled' | 'late' | 'clock-out'
/** Something that stands out. `value` is a share of sales (0.05 = 5%) for discounts, otherwise a count. */
export interface StaffFlag { kind: StaffFlagKind; value: number }

export interface StaffScore {
  employeeId: string
  name: string
  job: EmployeeJob
  daysPresent: number
  hoursWorked: number
  lateDays: number
  missingClockOuts: number
  bills: number
  sales: number
  discounts: number
  cancelledBills: number
  advanceDue: number
  flags: StaffFlag[]
}

const median = (values: number[]): number => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * Each person's figures for a period: attendance, and the bills made with
 * their login. Flags mark what is well above the others at the till (more
 * than twice the middle of the others, and above a small floor), and coming
 * late or forgetting to clock out again and again.
 */
export async function staffScorecard(ctx: Ctx, from: string, to: string): Promise<StaffScore[]> {
  needDays(from, to)
  const employees = await listEmployees(ctx, { includeFormer: true })
  const attendance = await listAttendance(ctx, from, to)
  const till = await tillByUser(ctx, from, to)
  const scores = employees.map((employee): StaffScore => {
    const own = attendance.filter((record) => record.employeeId === employee.id)
    const figures = (employee.userId ? till.get(employee.userId) : undefined) ?? { bills: 0, sales: 0, discounts: 0, cancelled: 0 }
    return {
      employeeId: employee.id, name: employee.name, job: employee.job,
      daysPresent: new Set(own.map((record) => record.day)).size,
      hoursWorked: Math.round((own.reduce((sum, record) => sum + (record.minutes ?? 0), 0) / 60) * 10) / 10,
      lateDays: new Set(own.filter((record) => record.late).map((record) => record.day)).size,
      missingClockOuts: own.filter((record) => record.missingOut).length,
      bills: figures.bills, sales: figures.sales, discounts: figures.discounts, cancelledBills: figures.cancelled, advanceDue: employee.advanceDue, flags: [],
    }
  })
  const tillPeople = scores.filter((score) => score.bills >= 20)
  const above = (value: number, others: number[], floor: number) => value > floor && value > 2 * median(others)
  const share = (score: StaffScore) => (score.sales > 0 ? score.discounts / score.sales : 0)
  for (const score of scores) {
    if (score.bills >= 20) {
      const others = tillPeople.filter((other) => other !== score)
      if (above(share(score), others.map(share), 0.02)) score.flags.push({ kind: 'discounts', value: Math.round(share(score) * 1000) / 1000 })
      if (score.cancelledBills >= 3 && above(score.cancelledBills / score.bills, others.map((other) => other.cancelledBills / other.bills), 0.02)) score.flags.push({ kind: 'cancelled', value: score.cancelledBills })
    }
    if (score.lateDays >= 3) score.flags.push({ kind: 'late', value: score.lateDays })
    if (score.missingClockOuts >= 2) score.flags.push({ kind: 'clock-out', value: score.missingClockOuts })
  }
  const working = new Set(employees.filter((employee) => employee.active).map((employee) => employee.id))
  // People who left only when they did something in the period.
  return scores.filter((score) => working.has(score.employeeId) || score.daysPresent > 0 || score.bills > 0 || score.advanceDue > 0)
}

/** Days the alerts look back over, and how long "looked into" hides one. */
export const STAFF_ALERT_DAYS = 30

export interface StaffAlert { key: string; employeeId: string; name: string; kind: StaffFlagKind; value: number; level: 'high' | 'medium' }

/**
 * What stands out about working staff over the last 30 days. An alert a
 * manager has looked into stays hidden for 30 days, and comes back if the
 * pattern goes on.
 */
export async function staffAlerts(ctx: Ctx): Promise<StaffAlert[]> {
  const now = ctx.now()
  const to = localDay(now)
  const scores = await staffScorecard(ctx, addDays(to, -(STAFF_ALERT_DAYS - 1)), to)
  const since = new Date(now.getTime() - STAFF_ALERT_DAYS * 86_400_000).toISOString()
  const reviewed = new Set((await ctx.db.all<{ alert_key: string }>('SELECT DISTINCT alert_key FROM staff_alert_reviews WHERE deleted_at IS NULL AND at >= ?', [since])).map((row) => row.alert_key))
  const working = new Set((await listEmployees(ctx)).map((employee) => employee.id))
  const alerts: StaffAlert[] = []
  for (const score of scores) {
    if (!working.has(score.employeeId)) continue
    for (const flag of score.flags) {
      const key = `${score.employeeId}:${flag.kind}`
      if (!reviewed.has(key)) alerts.push({ key, employeeId: score.employeeId, name: score.name, kind: flag.kind, value: flag.value, level: flag.kind === 'discounts' || flag.kind === 'cancelled' ? 'high' : 'medium' })
    }
  }
  return alerts.sort((a, b) => (a.level === b.level ? a.name.localeCompare(b.name) : a.level === 'high' ? -1 : 1))
}

/** A manager has looked into an alert: what they found is kept, and the alert is hidden for 30 days. */
export async function reviewStaffAlert(ctx: Ctx, actor: Actor, key: string, note: string): Promise<void> {
  const match = /^([0-9a-f-]{36}):([a-z-]+)$/.exec(String(key ?? ''))
  if (!match) throw new ShopError('This alert no longer exists.')
  const found = cleanLine(note, 300)
  if (!found) throw new ShopError('Write what you found or did, for example "Talked to her; scanner was faulty".')
  await inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const employee = await needEmployee(tx, match[1])
    await insertRow(tx, 'staff_alert_reviews', { alert_key: key, employee_id: employee.id, note: found, user_name: actor.name, at: tx.now().toISOString() })
    await logActivity(tx, actor, 'employees:reviewAlert', { key, name: employee.name, note: found }, true)
  })
}

export interface AlertReview { key: string; name: string; kind: string; note: string; by: string; at: string }

/** What was found when alerts were looked into, newest first. */
export async function listAlertReviews(ctx: Ctx, employeeId?: string | null): Promise<AlertReview[]> {
  const rows = await ctx.db.all<{ alert_key: string; name: string; note: string; user_name: string | null; at: string }>(
    `SELECT r.alert_key, e.name, r.note, r.user_name, r.at FROM staff_alert_reviews r JOIN employees e ON e.id = r.employee_id
      WHERE r.deleted_at IS NULL ${employeeId ? 'AND r.employee_id = ?' : ''} ORDER BY r.at DESC LIMIT 200`, employeeId ? [employeeId] : [])
  return rows.map((row) => ({ key: row.alert_key, name: row.name, kind: row.alert_key.split(':')[1] ?? '', note: row.note, by: row.user_name ?? '', at: row.at }))
}

// ---------- Leaving the shop ----------

export interface LeavingCheck {
  employeeId: string
  name: string
  /** The login that will be switched off. */
  login: { username: string; role: string } | null
  advanceDue: number
  /** Months (last and this) not paid yet, with about what is due. */
  unpaidSalary: Array<{ month: string; pay: number }>
  leaveLeft: number
  /** Days on the roster after today, which will be cleared. */
  rosterDaysAfter: number
}

/** What is still open for someone about to leave: money owed both ways, leave not taken, the roster. */
export async function leavingCheck(ctx: Ctx, employeeId: string): Promise<LeavingCheck> {
  const employee = await needEmployee(ctx, employeeId)
  const today = localDay(ctx.now())
  const thisMonth = today.slice(0, 7)
  const lastMonth = addDays(`${thisMonth}-01`, -1).slice(0, 7)
  const unpaidSalary: LeavingCheck['unpaidSalary'] = []
  for (const month of [lastMonth, thisMonth]) {
    const line = (await salarySheet(ctx, month)).find((entry) => entry.employeeId === employee.id)
    if (line && !line.paid && line.employedDays > 0 && (line.basePay > 0 || line.daysPresent > 0)) unpaidSalary.push({ month, pay: line.due })
  }
  const balance = (await leaveBalances(ctx, Number(today.slice(0, 4)))).find((entry) => entry.employeeId === employee.id)
  const after = await ctx.db.get<{ days: number }>('SELECT COUNT(1) AS days FROM staff_roster WHERE employee_id = ? AND day > ? AND deleted_at IS NULL', [employee.id, today])
  return {
    employeeId: employee.id, name: employee.name, login: employee.userId && employee.username && employee.role ? { username: employee.username, role: employee.role } : null,
    advanceDue: employee.advanceDue, unpaidSalary, leaveLeft: balance ? balance.left : 0, rosterDaysAfter: after?.days ?? 0,
  }
}

/**
 * Someone leaves, in one step: marked as left (their history stays), their
 * login switched off and its extra permissions removed, the PIN cleared, the
 * roster and leave after the last day removed, and today's open clock-in
 * closed. Money they owe stays on record. Only an Admin closes a Manager's
 * login. An Admin login is switched off with the other logins first.
 */
export async function leaveJob(ctx: Ctx, actor: Actor, input: { employeeId: string; leftOn: string; reason?: string }): Promise<Employee> {
  const leftOn = String(input?.leftOn ?? '')
  if (!isStaffDay(leftOn)) throw new ShopError('Choose the last working day.')
  if (leftOn > localDay(ctx.now())) throw new ShopError('Mark someone as left on or after their last day, not before.')
  return inTransaction(ctx, async (tx) => {
    const rights = await needPayRight(tx, actor)
    const employee = await needEmployee(tx, input.employeeId)
    if (!employee.active) throw new ShopError('{name} is already marked as left.', { name: employee.name })
    if (employee.userId) {
      if (employee.userId === rights.userId) throw new ShopError('You cannot mark yourself as left. Ask another manager or an Admin.')
      if (employee.role === 'Admin') throw new ShopError('{name} has an Admin login. Switch that login off first.', { name: employee.name })
      if (employee.role === 'Manager' && rights.role !== 'Admin') throw new ShopError('{name} has a Manager login: only an Admin can close it.', { name: employee.name })
    }
    const now = tx.now()
    await updateRow(tx, 'employees', employee.id, { active: 0, left_on: leftOn, leave_reason: cleanLine(input?.reason, 200) || null, pin_hash: null })
    if (employee.userId) {
      await updateRow(tx, 'users', employee.userId, { active: 0 })
      for (const row of await tx.db.all<{ id: string }>('SELECT id FROM user_permissions WHERE user_id = ? AND deleted_at IS NULL', [employee.userId])) await softDelete(tx, 'user_permissions', row.id)
    }
    for (const row of await tx.db.all<{ id: string }>('SELECT id FROM staff_roster WHERE employee_id = ? AND day > ? AND deleted_at IS NULL', [employee.id, leftOn])) await softDelete(tx, 'staff_roster', row.id)
    for (const row of await tx.db.all<{ id: string; from_day: string }>('SELECT id, from_day FROM staff_leave WHERE employee_id = ? AND to_day > ? AND deleted_at IS NULL', [employee.id, leftOn])) {
      if (row.from_day > leftOn) await softDelete(tx, 'staff_leave', row.id)
      else await updateRow(tx, 'staff_leave', row.id, { to_day: leftOn })
    }
    // Clocked in today and leaving today: clocked out now.
    const open = await tx.db.get<{ id: string; work_day: string }>('SELECT id, work_day FROM staff_attendance WHERE employee_id = ? AND clock_out IS NULL AND deleted_at IS NULL ORDER BY clock_in DESC LIMIT 1', [employee.id])
    if (open && open.work_day === localDay(now)) await updateRow(tx, 'staff_attendance', open.id, { clock_out: now.toISOString() })
    await logActivity(tx, actor, 'employees:left', { id: employee.id, name: employee.name, leftOn, login: employee.username }, true)
    return needEmployee(tx, employee.id)
  })
}

/** Someone who left comes back to work. Their login stays off and they have no PIN until these are set again. */
export async function rejoinEmployee(ctx: Ctx, actor: Actor, employeeId: string): Promise<Employee> {
  return inTransaction(ctx, async (tx) => {
    await needPayRight(tx, actor)
    const employee = await needEmployee(tx, employeeId)
    if (employee.active) return employee
    await updateRow(tx, 'employees', employee.id, { active: 1, left_on: null, leave_reason: null })
    await logActivity(tx, actor, 'employees:rejoin', { id: employee.id, name: employee.name }, true)
    return needEmployee(tx, employee.id)
  })
}
