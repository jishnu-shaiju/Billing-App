import { canWorkTill, doesJob } from '@shop/core/employeeJobs'
import { addDays, clockMinutes, daysBetween, localDayOf, minutesOfDay } from '@shop/core/employeeView'
import { LEAVE_KINDS, type LeaveKind } from '@shop/core/types'
import { logActivity } from '../activity'
import { localDay } from '../bills'
import { bool, inTransaction, insertRow, ShopError, softDelete, updateRow, type Actor, type Ctx } from '../context'
import type { SqlValue } from '../driver'
import { cleanLine, isClock, isStaffDay, isMonth, LATE_GRACE_MINUTES, listEmployees, needEmployee, needStaffRight, type Employee, type EmployeeJob } from './people'

/*
 * Time at work: attendance and its corrections, shifts and the weekly
 * roster, shop holidays, leave and the month register.
 *
 * Late and left early are worked out against the plan of that day: the
 * rostered shift when the day is on the roster, otherwise the person's usual
 * day. Ten minutes either way do not count.
 */

export type { LeaveKind } from '@shop/core/types'

/** Longest single stretch of work that may be entered. */
export const MAX_SHIFT_HOURS = 20

// ---------- Days ----------

/** The Monday of the week the day is in. */
export const mondayOf = (day: string): string => addDays(day, -((new Date(`${day}T12:00:00`).getDay() + 6) % 7))
/** The last day of a month given as YYYY-MM. */
export const monthEnd = (month: string): string => addDays(`${addDays(`${month}-01`, 32).slice(0, 7)}-01`, -1)
/** Length of a planned day in minutes; one that ends after midnight wraps round. */
export function plannedMinutes(start: string, end: string): number {
  const length = (clockMinutes(end) ?? 0) - (clockMinutes(start) ?? 0)
  return length > 0 ? length : length + 24 * 60
}

// ---------- Attendance ----------

export interface AttendanceRecord {
  id: string
  employeeId: string
  employeeName: string
  /** The local day of the clock-in. */
  day: string
  clockIn: string
  clockOut: string | null
  /** 'pin' when the person clocked in, 'manager' when entered or corrected. */
  source: string
  note: string
  editedBy: string
  /** Still open on a later day: a forgotten clock-out. */
  missingOut: boolean
  minutes: number | null
  late: boolean
  leftEarly: boolean
}

interface AttendanceRow {
  id: string; employee_id: string; employee_name: string; work_day: string; clock_in: string; clock_out: string | null; source: string; note: string | null; edited_by: string | null
  planned_start: string | null; planned_end: string | null
}

const ATTENDANCE_SQL = `
  SELECT a.id, a.employee_id, e.name AS employee_name, a.work_day, a.clock_in, a.clock_out, a.source, a.note, a.edited_by,
         CASE WHEN r.id IS NOT NULL THEN s.start_time ELSE e.day_start END AS planned_start,
         CASE WHEN r.id IS NOT NULL THEN s.end_time ELSE e.day_end END AS planned_end
    FROM staff_attendance a JOIN employees e ON e.id = a.employee_id
    LEFT JOIN staff_roster r ON r.employee_id = a.employee_id AND r.day = a.work_day AND r.deleted_at IS NULL
    LEFT JOIN staff_shifts s ON s.id = r.shift_id
   WHERE a.deleted_at IS NULL`

function toRecord(row: AttendanceRow, today: string): AttendanceRecord {
  const start = clockMinutes(row.planned_start)
  const end = clockMinutes(row.planned_end)
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    day: row.work_day,
    clockIn: row.clock_in,
    clockOut: row.clock_out,
    source: row.source,
    note: row.note ?? '',
    editedBy: row.edited_by ?? '',
    missingOut: !row.clock_out && row.work_day < today,
    minutes: row.clock_out ? Math.max(Math.round((Date.parse(row.clock_out) - Date.parse(row.clock_in)) / 60_000), 0) : null,
    late: start !== null && minutesOfDay(row.clock_in) > start + LATE_GRACE_MINUTES,
    // Only a day that ends before midnight can be left early on the same day.
    leftEarly: Boolean(row.clock_out && end !== null && localDayOf(row.clock_out) === row.work_day && minutesOfDay(row.clock_out) < end - LATE_GRACE_MINUTES),
  }
}

function needRange(from: string, to: string): void {
  if (!isStaffDay(from) || !isStaffDay(to) || from > to) throw new ShopError('Choose a valid date range.')
}

/** Clock-ins between two local days (by the day clocked in), newest first; one person or everyone. */
export async function listAttendance(ctx: Ctx, from: string, to: string, employeeId?: string | null): Promise<AttendanceRecord[]> {
  needRange(from, to)
  const params: SqlValue[] = [from, to]
  if (employeeId) params.push(employeeId)
  const rows = await ctx.db.all<AttendanceRow>(`${ATTENDANCE_SQL} AND a.work_day BETWEEN ? AND ? ${employeeId ? 'AND a.employee_id = ?' : ''} ORDER BY a.clock_in DESC LIMIT 5000`, params)
  const today = localDay(ctx.now())
  return rows.map((row) => toRecord(row, today))
}

export interface AttendanceInput {
  id?: string | null
  employeeId: string
  /** Moments in time (ISO), as the screen makes them from a day and a clock time. */
  clockIn: string
  clockOut?: string | null
  /** Why: kept with the record. */
  note: string
}

/** A manager adds a missed day or corrects times (a forgotten clock-out). The reason and who did it are kept with the record. */
export async function saveAttendance(ctx: Ctx, actor: Actor, input: AttendanceInput): Promise<AttendanceRecord> {
  const note = cleanLine(input?.note, 200)
  if (!note) throw new ShopError('Say why (for example "forgot to clock out").')
  const clockIn = Date.parse(String(input?.clockIn ?? ''))
  if (!Number.isFinite(clockIn)) throw new ShopError('Enter the clock-in time.')
  const clockOut = input?.clockOut ? Date.parse(String(input.clockOut)) : null
  if (clockOut !== null && !Number.isFinite(clockOut)) throw new ShopError('Enter the clock-out time.')
  const now = ctx.now().getTime()
  if (clockIn > now + 60_000 || (clockOut !== null && clockOut > now + 60_000)) throw new ShopError('A time cannot be in the future.')
  if (clockOut !== null && clockOut <= clockIn) throw new ShopError('Clock-out must be after clock-in.')
  if (clockOut !== null && clockOut - clockIn > MAX_SHIFT_HOURS * 3_600_000) throw new ShopError('One stretch of work can be at most {hours} hours.', { hours: MAX_SHIFT_HOURS })
  return inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const employee = await needEmployee(tx, input.employeeId)
    const id = input?.id ? String(input.id) : null
    if (id && !(await tx.db.get('SELECT 1 AS yes FROM staff_attendance WHERE id = ? AND employee_id = ? AND deleted_at IS NULL', [id, employee.id]))) throw new ShopError('This attendance entry no longer exists.')
    // Two records of one person may not overlap. One still open is taken to run for the longest stretch allowed.
    const end = (start: number, out: number | null) => out ?? start + MAX_SHIFT_HOURS * 3_600_000
    const others = await tx.db.all<{ id: string; clock_in: string; clock_out: string | null }>('SELECT id, clock_in, clock_out FROM staff_attendance WHERE employee_id = ? AND deleted_at IS NULL', [employee.id])
    const clash = others.some((other) => other.id !== id && Date.parse(other.clock_in) < end(clockIn, clockOut) && end(Date.parse(other.clock_in), other.clock_out ? Date.parse(other.clock_out) : null) > clockIn)
    if (clash) throw new ShopError('{name} already has time recorded in that period.', { name: employee.name })
    const values = {
      work_day: localDayOf(new Date(clockIn)), clock_in: new Date(clockIn).toISOString(), clock_out: clockOut === null ? null : new Date(clockOut).toISOString(),
      source: 'manager', note, edited_by: actor.name,
    }
    const savedId = id ?? (await insertRow(tx, 'staff_attendance', { ...values, employee_id: employee.id }))
    if (id) await updateRow(tx, 'staff_attendance', id, values)
    await logActivity(tx, actor, 'attendance:save', { id: savedId, employeeId: employee.id, name: employee.name, day: values.work_day, note }, true)
    const row = await tx.db.get<AttendanceRow>(`${ATTENDANCE_SQL} AND a.id = ?`, [savedId])
    return toRecord(row as AttendanceRow, localDay(tx.now()))
  })
}

/** Takes an attendance entry away (entered by mistake). The reason goes in the activity list. */
export async function removeAttendance(ctx: Ctx, actor: Actor, id: string, reason: string): Promise<void> {
  const why = cleanLine(reason, 200)
  if (!why) throw new ShopError('Say why (for example "forgot to clock out").')
  await inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const row = await tx.db.get<AttendanceRow>(`${ATTENDANCE_SQL} AND a.id = ?`, [id])
    if (!row) throw new ShopError('This attendance entry no longer exists.')
    await softDelete(tx, 'staff_attendance', id)
    await logActivity(tx, actor, 'attendance:remove', { id, employeeId: row.employee_id, name: row.employee_name, day: row.work_day, reason: why }, true)
  })
}

// ---------- Shifts ----------

export interface StaffShift { id: string; name: string; start: string; end: string; active: boolean }

export async function listStaffShifts(ctx: Ctx, includeStopped = false): Promise<StaffShift[]> {
  const rows = await ctx.db.all<{ id: string; name: string; start_time: string; end_time: string; active: number }>(
    `SELECT id, name, start_time, end_time, active FROM staff_shifts WHERE deleted_at IS NULL ${includeStopped ? '' : 'AND active = 1'} ORDER BY start_time, name`)
  return rows.map((row) => ({ id: row.id, name: row.name, start: row.start_time, end: row.end_time, active: row.active === 1 }))
}

/** Adds a shift or changes one. A shift is never removed (old weeks of the roster use it): it is stopped instead. */
export async function saveStaffShift(ctx: Ctx, actor: Actor, input: { id?: string | null; name: string; start: string; end: string; active?: boolean }): Promise<StaffShift> {
  const name = cleanLine(input?.name, 30)
  if (!name) throw new ShopError('Each shift needs a name.')
  const start = String(input?.start ?? '')
  const end = String(input?.end ?? '')
  if (!isClock(start) || !isClock(end) || start === end) throw new ShopError('Enter the start and end of the shift as HH:MM.')
  return inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const values = { name, start_time: start, end_time: end, active: bool(input?.active !== false) }
    let id = input?.id ? String(input.id) : null
    if (id) {
      if (!(await updateRow(tx, 'staff_shifts', id, values))) throw new ShopError('This shift no longer exists.')
    } else {
      if ((await tx.db.all('SELECT id FROM staff_shifts WHERE deleted_at IS NULL')).length >= 12) throw new ShopError('Up to 12 shifts.')
      id = await insertRow(tx, 'staff_shifts', values)
    }
    await logActivity(tx, actor, 'roster:saveShift', { id, name, start, end, active: values.active === 1 })
    return { id, name, start, end, active: values.active === 1 }
  })
}

// ---------- Holidays ----------

export interface ShopHoliday { day: string; name: string }

export async function listHolidays(ctx: Ctx, from: string, to: string): Promise<ShopHoliday[]> {
  return ctx.db.all<ShopHoliday>('SELECT day, name FROM staff_holidays WHERE deleted_at IS NULL AND day BETWEEN ? AND ? ORDER BY day', [from, to])
}

/** A day the shop is closed: nobody is absent that day, and it is not counted as leave. */
export async function saveHoliday(ctx: Ctx, actor: Actor, day: string, name: string): Promise<ShopHoliday> {
  if (!isStaffDay(day)) throw new ShopError('Choose the day.')
  const label = cleanLine(name, 60)
  if (!label) throw new ShopError('Name the holiday, for example "Onam".')
  return inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const existing = await tx.db.get<{ id: string }>('SELECT id FROM staff_holidays WHERE day = ? AND deleted_at IS NULL', [day])
    if (existing) await updateRow(tx, 'staff_holidays', existing.id, { name: label })
    else await insertRow(tx, 'staff_holidays', { day, name: label })
    await logActivity(tx, actor, 'holidays:save', { day, name: label })
    return { day, name: label }
  })
}

export async function removeHoliday(ctx: Ctx, actor: Actor, day: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const existing = await tx.db.get<{ id: string }>('SELECT id FROM staff_holidays WHERE day = ? AND deleted_at IS NULL', [day])
    if (!existing) return
    await softDelete(tx, 'staff_holidays', existing.id)
    await logActivity(tx, actor, 'holidays:remove', { day })
  })
}

// ---------- Leave ----------

export interface LeaveEntry {
  id: string
  employeeId: string
  employeeName: string
  fromDay: string
  toDay: string
  kind: LeaveKind
  /** Days it counts for: shop holidays inside it do not count. */
  days: number
  note: string
  by: string
}

export interface LeaveBalance { employeeId: string; name: string; allowed: number; taken: number; left: number; unpaid: number }

interface LeaveRow { id: string; employee_id: string; employee_name: string; from_day: string; to_day: string; kind: LeaveKind; note: string | null; user_name: string | null }

const LEAVE_SQL = `
  SELECT l.id, l.employee_id, e.name AS employee_name, l.from_day, l.to_day, l.kind, l.note, l.user_name
    FROM staff_leave l JOIN employees e ON e.id = l.employee_id WHERE l.deleted_at IS NULL`

const countDays = (from: string, to: string, holidays: ReadonlySet<string>) => daysBetween(from, to).filter((day) => !holidays.has(day)).length
const holidaySet = async (ctx: Ctx, from: string, to: string) => new Set((await listHolidays(ctx, from, to)).map((holiday) => holiday.day))

const toLeave = (row: LeaveRow, holidays: ReadonlySet<string>): LeaveEntry => ({
  id: row.id, employeeId: row.employee_id, employeeName: row.employee_name, fromDay: row.from_day, toDay: row.to_day, kind: row.kind,
  days: countDays(row.from_day, row.to_day, holidays), note: row.note ?? '', by: row.user_name ?? '',
})

/** Leave that touches the year, newest first. */
export async function listLeave(ctx: Ctx, year: number): Promise<LeaveEntry[]> {
  const rows = await ctx.db.all<LeaveRow>(`${LEAVE_SQL} AND l.to_day >= ? AND l.from_day <= ? ORDER BY l.from_day DESC, l.id DESC`, [`${year}-01-01`, `${year}-12-31`])
  const holidays = await holidaySet(ctx, `${year - 1}-12-01`, `${year + 1}-01-31`)
  return rows.map((row) => toLeave(row, holidays))
}

/** Paid and sick days, and unpaid days, of one person in a year (optionally leaving one entry out). */
async function leaveTaken(ctx: Ctx, employeeId: string, year: number, exceptId: string | null = null): Promise<{ taken: number; unpaid: number }> {
  const rows = await ctx.db.all<LeaveRow>(`${LEAVE_SQL} AND l.employee_id = ? AND substr(l.from_day, 1, 4) = ? AND l.id <> ?`, [employeeId, String(year), exceptId ?? ''])
  const holidays = await holidaySet(ctx, `${year}-01-01`, `${year}-12-31`)
  let taken = 0
  let unpaid = 0
  for (const row of rows) {
    const days = countDays(row.from_day, row.to_day, holidays)
    if (row.kind === 'unpaid') unpaid += days
    else taken += days
  }
  return { taken, unpaid }
}

/** What each person may still take this year. People who left earlier than the year are left out. */
export async function leaveBalances(ctx: Ctx, year: number): Promise<LeaveBalance[]> {
  const people = (await listEmployees(ctx, { includeFormer: true })).filter((employee) => employee.active || (employee.leftOn ?? '') >= `${year}-01-01`)
  const balances: LeaveBalance[] = []
  for (const employee of people) {
    const { taken, unpaid } = await leaveTaken(ctx, employee.id, year)
    balances.push({ employeeId: employee.id, name: employee.name, allowed: employee.leavePerYear, taken, left: employee.leavePerYear - taken, unpaid })
  }
  return balances
}

export interface LeaveInput { id?: string | null; employeeId: string; fromDay: string; toDay?: string; kind: LeaveKind; note?: string }

/**
 * Records leave, or changes it. Paid and sick leave come out of the yearly
 * allowance: more than is left must be recorded as unpaid. One person's leave
 * may not overlap, and one entry stays inside one calendar year.
 */
export async function saveLeave(ctx: Ctx, actor: Actor, input: LeaveInput): Promise<LeaveEntry> {
  if (!(LEAVE_KINDS as readonly string[]).includes(String(input?.kind))) throw new ShopError('Choose paid, sick or unpaid leave.')
  const kind = input.kind
  const fromDay = String(input?.fromDay ?? '')
  const toDay = String(input?.toDay ?? '') || fromDay
  if (!isStaffDay(fromDay) || !isStaffDay(toDay) || toDay < fromDay) throw new ShopError('Choose the first and last day of the leave.')
  if (fromDay.slice(0, 4) !== toDay.slice(0, 4)) throw new ShopError('Leave across the new year: record it as two entries, one for each year.')
  if (daysBetween(fromDay, toDay).length > 92) throw new ShopError('Record at most three months at a time.')
  return inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const employee = await needEmployee(tx, input.employeeId)
    const id = input?.id ? String(input.id) : null
    if (id && !(await tx.db.get('SELECT 1 AS yes FROM staff_leave WHERE id = ? AND employee_id = ? AND deleted_at IS NULL', [id, employee.id]))) throw new ShopError('This leave no longer exists.')
    const overlap = await tx.db.get<{ from_day: string; to_day: string }>(
      'SELECT from_day, to_day FROM staff_leave WHERE employee_id = ? AND id <> ? AND from_day <= ? AND to_day >= ? AND deleted_at IS NULL', [employee.id, id ?? '', toDay, fromDay])
    if (overlap) throw new ShopError('{name} already has leave from {from} to {to}.', { name: employee.name, from: overlap.from_day, to: overlap.to_day })
    const year = Number(fromDay.slice(0, 4))
    const holidays = await holidaySet(tx, fromDay, toDay)
    const days = countDays(fromDay, toDay, holidays)
    if (kind !== 'unpaid') {
      const left = employee.leavePerYear - (await leaveTaken(tx, employee.id, year, id)).taken
      if (days > left) throw new ShopError('{name} has {days} days of leave left in {year}. Record the rest as unpaid.', { name: employee.name, days: Math.max(left, 0), year })
    }
    const values = { from_day: fromDay, to_day: toDay, kind, note: cleanLine(input?.note, 200) || null }
    const savedId = id ?? (await insertRow(tx, 'staff_leave', { ...values, employee_id: employee.id, user_name: actor.name }))
    if (id) await updateRow(tx, 'staff_leave', id, values)
    await logActivity(tx, actor, 'leave:save', { id: savedId, employeeId: employee.id, name: employee.name, fromDay, toDay, kind }, true)
    return { id: savedId, employeeId: employee.id, employeeName: employee.name, fromDay, toDay, kind, days, note: values.note ?? '', by: actor.name }
  })
}

export async function removeLeave(ctx: Ctx, actor: Actor, id: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const row = await tx.db.get<LeaveRow>(`${LEAVE_SQL} AND l.id = ?`, [id])
    if (!row) throw new ShopError('This leave no longer exists.')
    await softDelete(tx, 'staff_leave', id)
    await logActivity(tx, actor, 'leave:remove', { id, employeeId: row.employee_id, name: row.employee_name, fromDay: row.from_day, toDay: row.to_day }, true)
  })
}

/** Day → leave kind for each person, over a period. */
export async function leaveByDay(ctx: Ctx, from: string, to: string): Promise<Map<string, Map<string, LeaveKind>>> {
  const rows = await ctx.db.all<{ employee_id: string; from_day: string; to_day: string; kind: LeaveKind }>(
    'SELECT employee_id, from_day, to_day, kind FROM staff_leave WHERE deleted_at IS NULL AND from_day <= ? AND to_day >= ?', [to, from])
  const map = new Map<string, Map<string, LeaveKind>>()
  for (const row of rows) {
    const days = map.get(row.employee_id) ?? new Map<string, LeaveKind>()
    for (const day of daysBetween(row.from_day > from ? row.from_day : from, row.to_day < to ? row.to_day : to)) days.set(day, row.kind)
    map.set(row.employee_id, days)
  }
  return map
}

// ---------- Roster ----------

/** Rostered shift per person and day over a period (null = day off; no entry = nothing planned). */
export async function rosterByDay(ctx: Ctx, from: string, to: string): Promise<Map<string, Map<string, string | null>>> {
  const rows = await ctx.db.all<{ employee_id: string; day: string; shift_id: string | null }>('SELECT employee_id, day, shift_id FROM staff_roster WHERE deleted_at IS NULL AND day BETWEEN ? AND ?', [from, to])
  const map = new Map<string, Map<string, string | null>>()
  for (const row of rows) {
    const days = map.get(row.employee_id) ?? new Map<string, string | null>()
    days.set(row.day, row.shift_id)
    map.set(row.employee_id, days)
  }
  return map
}

/** One person's one day: on a shift, a day off, on leave, or nothing planned. */
export interface RosterCell { state: 'shift' | 'off' | 'leave' | 'none'; shiftId: string | null }

export interface RosterRow { employeeId: string; name: string; job: EmployeeJob; otherJobs: EmployeeJob[]; cells: RosterCell[] }

/** Something in the week a manager should look at. */
export type RosterWarning = { kind: 'no-till'; day: string; shiftName: string } | { kind: 'leave-rostered'; day: string; name: string }

/** Someone on leave, and who of the same job is free that day to take the shift. */
export interface RosterCover {
  day: string
  employeeId: string
  name: string
  job: EmployeeJob
  /** The shift to give: the one they were rostered for, else the first shift. */
  shiftId: string | null
  /** How many others of the same job are already working that day. */
  working: number
  candidates: Array<{ employeeId: string; name: string }>
}

export interface RosterWeek {
  /** Monday to Sunday. */
  days: string[]
  shifts: StaffShift[]
  rows: RosterRow[]
  holidays: Record<string, string>
  warnings: RosterWarning[]
  cover: RosterCover[]
}

/** The week of the given day, from its Monday: who works which shift, leave, holidays, gaps on the till, and cover for people on leave. */
export async function rosterWeek(ctx: Ctx, day: string): Promise<RosterWeek> {
  if (!isStaffDay(day)) throw new ShopError('Choose the week.')
  const monday = mondayOf(day)
  const days = daysBetween(monday, addDays(monday, 6))
  const sunday = days[6]
  const shifts = await listStaffShifts(ctx, true)
  const activeShifts = shifts.filter((shift) => shift.active)
  const people = (await listEmployees(ctx)).filter((employee) => !employee.joinedOn || employee.joinedOn <= sunday)
  const roster = await rosterByDay(ctx, monday, sunday)
  const leave = await leaveByDay(ctx, monday, sunday)
  const holidays = Object.fromEntries((await listHolidays(ctx, monday, sunday)).map((holiday) => [holiday.day, holiday.name]))

  const rows: RosterRow[] = people.map((employee: Employee) => ({
    employeeId: employee.id,
    name: employee.name,
    job: employee.job,
    otherJobs: employee.otherJobs,
    cells: days.map((date): RosterCell => {
      const planned = roster.get(employee.id)
      const shiftId = planned?.get(date) ?? null
      if (leave.get(employee.id)?.has(date)) return { state: 'leave', shiftId }
      if (!planned?.has(date)) return { state: 'none', shiftId: null }
      return shiftId ? { state: 'shift', shiftId } : { state: 'off', shiftId: null }
    }),
  }))

  const warnings: RosterWarning[] = []
  const cover: RosterCover[] = []
  days.forEach((date, index) => {
    if (holidays[date]) return
    // Only days that have been planned are checked.
    if (rows.some((row) => row.cells[index].state === 'shift' || row.cells[index].state === 'off')) {
      for (const shift of activeShifts) {
        if (!rows.some((row) => row.cells[index].state === 'shift' && row.cells[index].shiftId === shift.id && canWorkTill(row))) warnings.push({ kind: 'no-till', day: date, shiftName: shift.name })
      }
    }
    for (const row of rows) {
      const cell = row.cells[index]
      if (cell.state !== 'leave') continue
      if (cell.shiftId) warnings.push({ kind: 'leave-rostered', day: date, name: row.name })
      const others = rows.filter((other) => other.employeeId !== row.employeeId && doesJob(other, row.job))
      cover.push({
        day: date,
        employeeId: row.employeeId,
        name: row.name,
        job: row.job,
        shiftId: cell.shiftId ?? activeShifts[0]?.id ?? null,
        working: others.filter((other) => other.cells[index].state === 'shift').length,
        candidates: others.filter((other) => other.cells[index].state === 'none' || other.cells[index].state === 'off').map((other) => ({ employeeId: other.employeeId, name: other.name })),
      })
    }
  })
  return { days, shifts, rows, holidays, warnings, cover }
}

/** Sets one person's one day: a shift id, 'off' for a day off, or null for nothing planned. */
export async function setRoster(ctx: Ctx, actor: Actor, employeeId: string, day: string, value: string | null): Promise<void> {
  if (!isStaffDay(day)) throw new ShopError('Choose the day.')
  await inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const employee = await needEmployee(tx, employeeId)
    if (!employee.active) throw new ShopError('{name} no longer works here.', { name: employee.name })
    const existing = await tx.db.get<{ id: string }>('SELECT id FROM staff_roster WHERE employee_id = ? AND day = ? AND deleted_at IS NULL', [employee.id, day])
    if (value === null) {
      if (existing) await softDelete(tx, 'staff_roster', existing.id)
    } else {
      const shiftId = value === 'off' ? null : value
      if (shiftId && !(await tx.db.get('SELECT 1 AS yes FROM staff_shifts WHERE id = ? AND active = 1 AND deleted_at IS NULL', [shiftId]))) throw new ShopError('That shift is not in use.')
      if (existing) await updateRow(tx, 'staff_roster', existing.id, { shift_id: shiftId })
      else await insertRow(tx, 'staff_roster', { employee_id: employee.id, day, shift_id: shiftId })
    }
    await logActivity(tx, actor, 'roster:set', { employeeId: employee.id, name: employee.name, day, value })
  })
}

/** Copies one week's plan to another week, for people still working here, replacing what was planned there. Shifts no longer in use are not copied. */
export async function copyRosterWeek(ctx: Ctx, actor: Actor, fromDay: string, toDay: string): Promise<RosterWeek> {
  if (!isStaffDay(fromDay) || !isStaffDay(toDay)) throw new ShopError('Choose the weeks.')
  const from = mondayOf(fromDay)
  const to = mondayOf(toDay)
  if (from === to) throw new ShopError('Choose a different week to copy from.')
  await inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const working = '(SELECT id FROM employees WHERE active = 1 AND deleted_at IS NULL)'
    for (const row of await tx.db.all<{ id: string }>(`SELECT id FROM staff_roster WHERE deleted_at IS NULL AND day BETWEEN ? AND ? AND employee_id IN ${working}`, [to, addDays(to, 6)])) await softDelete(tx, 'staff_roster', row.id)
    const rows = await tx.db.all<{ employee_id: string; day: string; shift_id: string | null }>(
      `SELECT r.employee_id, r.day, r.shift_id FROM staff_roster r LEFT JOIN staff_shifts s ON s.id = r.shift_id
        WHERE r.deleted_at IS NULL AND r.day BETWEEN ? AND ? AND r.employee_id IN ${working} AND (r.shift_id IS NULL OR s.active = 1)`, [from, addDays(from, 6)])
    const offset = Math.round((new Date(`${to}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 86_400_000)
    for (const row of rows) await insertRow(tx, 'staff_roster', { employee_id: row.employee_id, day: addDays(row.day, offset), shift_id: row.shift_id })
    await logActivity(tx, actor, 'roster:copyWeek', { from, to, cells: rows.length }, true)
  })
  return rosterWeek(ctx, to)
}

// ---------- Month register ----------

export interface RegisterRow {
  employeeId: string
  name: string
  job: EmployeeJob
  /** One mark per day: P present, L present but late, A absent, PL/SL/UL leave, H holiday, O day off, '' nothing planned or not yet. */
  marks: string[]
  present: number
  late: number
  absent: number
  leave: number
  hours: number
}

export interface AttendanceRegister { month: string; days: string[]; holidays: Record<string, string>; rows: RegisterRow[] }

/**
 * One month as a register: a letter for each person and day, with totals.
 * Days still to come, and days before joining or after leaving, are left
 * empty. Absent means: on the roster for a shift, no clock-in and no leave.
 */
export async function attendanceRegister(ctx: Ctx, month: string): Promise<AttendanceRegister> {
  if (!isMonth(month)) throw new ShopError('Choose the month.')
  const today = localDay(ctx.now())
  if (month > today.slice(0, 7)) throw new ShopError('That month has not started yet.')
  const first = `${month}-01`
  const last = monthEnd(month)
  const days = daysBetween(first, last)
  const holidays = Object.fromEntries((await listHolidays(ctx, first, last)).map((holiday) => [holiday.day, holiday.name]))
  const leave = await leaveByDay(ctx, first, last)
  const roster = await rosterByDay(ctx, first, last)
  const records = await listAttendance(ctx, first, last)
  const people = (await listEmployees(ctx, { includeFormer: true })).filter((employee) => (employee.active || (employee.leftOn ?? '') >= first) && (!employee.joinedOn || employee.joinedOn <= last))
  const rows = people.map((employee): RegisterRow => {
    const own = records.filter((record) => record.employeeId === employee.id)
    const inDays = new Set(own.map((record) => record.day))
    const lateDays = new Set(own.filter((record) => record.late).map((record) => record.day))
    const planned = roster.get(employee.id)
    const onLeave = leave.get(employee.id)
    const marks = days.map((day) => {
      if ((employee.joinedOn && day < employee.joinedOn) || (employee.leftOn && day > employee.leftOn)) return ''
      if (inDays.has(day)) return lateDays.has(day) ? 'L' : 'P'
      if (holidays[day]) return 'H'
      const kind = onLeave?.get(day)
      if (kind) return kind === 'paid' ? 'PL' : kind === 'sick' ? 'SL' : 'UL'
      if (day > today) return ''
      if (planned?.has(day)) return planned.get(day) ? 'A' : 'O'
      return ''
    })
    return {
      employeeId: employee.id,
      name: employee.name,
      job: employee.job,
      marks,
      present: marks.filter((mark) => mark === 'P' || mark === 'L').length,
      late: marks.filter((mark) => mark === 'L').length,
      absent: marks.filter((mark) => mark === 'A').length,
      leave: marks.filter((mark) => mark === 'PL' || mark === 'SL' || mark === 'UL').length,
      hours: Math.round((own.reduce((sum, record) => sum + (record.minutes ?? 0), 0) / 60) * 10) / 10,
    }
  })
  return { month, days, holidays, rows }
}
