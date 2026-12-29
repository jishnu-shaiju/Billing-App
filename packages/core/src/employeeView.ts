/**
 * Rules behind the Employees page views: the today strip, staff search and
 * filters, a person's month calendar and weekly hours, how they compare with
 * others in the same job, best / worst in the scorecard, advance balances per
 * person and the leave month grid. Pure functions, so they can be tested.
 */
import { doesJob } from './employeeJobs'
import type { AdvanceEntry, AttendanceRecord, Employee, EmployeeJob, EmployeeScore, Holiday, LeaveEntry, LeaveKind, RosterWeek } from './types'

/** "YYYY-MM-DD" of a time on this computer's clock. */
export function localDayOf(value: string | Date): string {
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Minutes since local midnight of a time. */
export function minutesOfDay(value: string | Date): number {
  const date = new Date(value)
  return date.getHours() * 60 + date.getMinutes()
}

/** "09:30" → 570; null when not a clock time. */
export function clockMinutes(text: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00`)
  date.setDate(date.getDate() + days)
  return localDayOf(date)
}

/** Every day from `from` to `to`, both included (at most 400). */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = []
  for (let day = from; day <= to && days.length < 400; day = addDays(day, 1)) days.push(day)
  return days
}

// ---------- Staff list ----------

export type StaffShow = 'working' | 'in' | 'advance' | 'no-pin' | 'alerts' | 'former'

/** Search by name, phone or login; then the chosen chip and job. */
export function filterStaff(
  employees: Employee[],
  options: { query?: string; show?: StaffShow; job?: EmployeeJob | ''; alertIds?: Set<number> },
): Employee[] {
  const query = String(options.query ?? '').trim().toLowerCase()
  const digits = query.replace(/\D/g, '')
  const show = options.show ?? 'working'
  return employees.filter((employee) => {
    if (show === 'former' ? employee.active : !employee.active) return false
    if (show === 'in' && !employee.clockedInAt) return false
    if (show === 'advance' && !(employee.advanceDue > 0)) return false
    if (show === 'no-pin' && employee.hasPin) return false
    if (show === 'alerts' && !options.alertIds?.has(employee.id)) return false
    if (options.job && !doesJob(employee, options.job)) return false
    if (!query) return true
    if (employee.name.toLowerCase().includes(query)) return true
    if (employee.username && employee.username.toLowerCase().includes(query)) return true
    return digits.length >= 3 && employee.phone.replace(/\D/g, '').includes(digits)
  })
}

/** Up to two letters for the round badge: "Asha Nair" → "AN". */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  const letters = parts.length === 1 ? parts[0].slice(0, 2) : `${parts[0][0]}${parts[parts.length - 1][0]}`
  return letters.toUpperCase()
}

// ---------- Today ----------

export type TodayStatus = 'in' | 'late' | 'done' | 'not-in' | 'later' | 'leave' | 'off' | 'holiday' | 'free'

export interface TodayRow {
  employeeId: number
  name: string
  job: EmployeeJob
  status: TodayStatus
  /** Clock-in time when in or done today. */
  since: string | null
  /** Planned start ("09:00") from the roster or their usual day. */
  plannedStart: string | null
}

export interface TodayBoard {
  rows: TodayRow[]
  inNow: number
  late: number
  onLeave: number
  notIn: number
}

/**
 * Who is in, late, on leave, or planned but not in yet. Planned start comes from
 * today's roster shift, else their usual day start. "Not in" only once that time
 * has passed; a shop holiday or a day off plans nobody.
 */
export function todayBoard(input: {
  employees: Employee[]
  /** Today's attendance records. */
  attendance: AttendanceRecord[]
  leave: LeaveEntry[]
  roster: RosterWeek | null
  today: string
  now: Date
}): TodayBoard {
  const { employees, attendance, leave, roster, today, now } = input
  const dayIndex = roster ? roster.days.indexOf(today) : -1
  const holiday = roster?.holidays[today] ?? null
  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const rows: TodayRow[] = []
  for (const employee of employees) {
    if (!employee.active) continue
    const records = attendance.filter((record) => record.employeeId === employee.id && localDayOf(record.clockIn) === today)
      .sort((a, b) => Date.parse(a.clockIn) - Date.parse(b.clockIn))
    const first = records[0] ?? null
    const cell = dayIndex >= 0 ? roster?.rows.find((row) => row.employeeId === employee.id)?.cells[dayIndex] ?? null : null
    const shift = typeof cell === 'number' ? roster?.shifts.find((entry) => entry.id === cell) ?? null : null
    const plannedStart = shift?.start ?? (cell === null && employee.shiftStart ? employee.shiftStart : null)
    const onLeave = cell === 'leave' || leave.some((entry) => entry.employeeId === employee.id && entry.fromDay <= today && entry.toDay >= today)
    // A clock-in left open from an earlier day (forgot to clock out) does not count as in today.
    const inToday = Boolean(employee.clockedInAt && localDayOf(employee.clockedInAt) === today)
    let status: TodayStatus
    if (inToday) status = first?.late ? 'late' : 'in'
    else if (first) status = 'done'
    else if (onLeave) status = 'leave'
    else if (holiday) status = 'holiday'
    else if (cell === 'off') status = 'off'
    else if (plannedStart === null) status = 'free'
    else status = (clockMinutes(plannedStart) ?? 0) <= nowMinutes ? 'not-in' : 'later'
    rows.push({ employeeId: employee.id, name: employee.name, job: employee.job, status, since: inToday ? employee.clockedInAt : first?.clockIn ?? null, plannedStart })
  }
  const order: TodayStatus[] = ['not-in', 'late', 'in', 'later', 'done', 'leave', 'off', 'holiday', 'free']
  rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.name.localeCompare(b.name))
  return {
    rows,
    inNow: rows.filter((row) => row.status === 'in' || row.status === 'late').length,
    late: rows.filter((row) => row.status === 'late').length,
    onLeave: rows.filter((row) => row.status === 'leave').length,
    notIn: rows.filter((row) => row.status === 'not-in').length,
  }
}

// ---------- One person ----------

export type CalendarMark = 'present' | 'late' | 'leave' | 'unpaid' | 'holiday' | 'none' | 'future'

/** A mark per day for one person: worked (late or not), on leave, shop holiday, nothing, or still to come. */
export function personCalendar(input: {
  employeeId: number
  from: string
  to: string
  today: string
  attendance: AttendanceRecord[]
  leave: LeaveEntry[]
  holidays: Holiday[]
}): Array<{ day: string; mark: CalendarMark }> {
  const worked = new Map<string, boolean>()
  for (const record of input.attendance) {
    if (record.employeeId !== input.employeeId) continue
    const day = localDayOf(record.clockIn)
    worked.set(day, Boolean(worked.get(day)) || record.late)
  }
  const closed = new Set(input.holidays.map((entry) => entry.day))
  return daysBetween(input.from, input.to).map((day) => {
    if (worked.has(day)) return { day, mark: worked.get(day) ? 'late' : 'present' }
    const away = input.leave.find((entry) => entry.employeeId === input.employeeId && entry.fromDay <= day && entry.toDay >= day)
    if (away) return { day, mark: away.kind === 'unpaid' ? 'unpaid' : 'leave' }
    if (closed.has(day)) return { day, mark: 'holiday' }
    return { day, mark: day > input.today ? 'future' : 'none' }
  })
}

/** Hours worked per week (weeks start on Monday) between two days. */
export function weeklyHours(records: AttendanceRecord[], from: string, to: string): Array<{ week: string; hours: number }> {
  const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00`).getDay() + 6) % 7))
  const weeks = new Map<string, number>()
  for (let week = mondayOf(from); week <= to; week = addDays(week, 7)) weeks.set(week, 0)
  for (const record of records) {
    const day = localDayOf(record.clockIn)
    if (day < from || day > to || record.minutes === null) continue
    const week = mondayOf(day)
    weeks.set(week, (weeks.get(week) ?? 0) + record.minutes)
  }
  return [...weeks.entries()].map(([week, minutes]) => ({ week, hours: Math.round((minutes / 60) * 10) / 10 }))
}

export interface JobComparison {
  label: string
  value: number
  average: number
  money: boolean
}

/** This person against the average of the others in the same job (nothing when they are the only one). */
export function compareWithJob(scores: EmployeeScore[], employeeId: number): JobComparison[] {
  const me = scores.find((score) => score.employeeId === employeeId)
  if (!me) return []
  const others = scores.filter((score) => score.job === me.job && score.employeeId !== employeeId)
  if (!others.length) return []
  const average = (pick: (score: EmployeeScore) => number) => Math.round((others.reduce((sum, score) => sum + pick(score), 0) / others.length) * 10) / 10
  const rows: JobComparison[] = [
    { label: 'Days present', value: me.daysPresent, average: average((score) => score.daysPresent), money: false },
    { label: 'Hours', value: me.hoursWorked, average: average((score) => score.hoursWorked), money: false },
  ]
  if (me.bills || others.some((score) => score.bills)) {
    rows.push({ label: 'Sales', value: me.sales, average: average((score) => score.sales), money: true })
    rows.push({ label: 'Bills', value: me.bills, average: average((score) => score.bills), money: false })
  }
  if (me.delivered || others.some((score) => score.delivered)) rows.push({ label: 'Deliveries', value: me.delivered, average: average((score) => score.delivered), money: false })
  if (me.packed || others.some((score) => score.packed)) rows.push({ label: 'Packed', value: me.packed, average: average((score) => score.packed), money: false })
  return rows
}

// ---------- Scorecard ----------

/**
 * Best and worst for one figure, among people in the same job (at least two
 * people, and only when the figure differs). Ties all get the mark.
 */
export function extremesByJob(scores: EmployeeScore[], pick: (score: EmployeeScore) => number, higherIsBetter: boolean): Map<number, 'best' | 'worst'> {
  const result = new Map<number, 'best' | 'worst'>()
  const jobs = new Map<EmployeeJob, EmployeeScore[]>()
  for (const score of scores) jobs.set(score.job, [...(jobs.get(score.job) ?? []), score])
  for (const group of jobs.values()) {
    if (group.length < 2) continue
    const values = group.map(pick)
    const high = Math.max(...values)
    const low = Math.min(...values)
    if (high === low) continue
    for (const score of group) {
      const value = pick(score)
      if (value === high) result.set(score.employeeId, higherIsBetter ? 'best' : 'worst')
      else if (value === low) result.set(score.employeeId, higherIsBetter ? 'worst' : 'best')
    }
  }
  return result
}

// ---------- Advances ----------

export interface AdvanceBalance {
  employeeId: number
  name: string
  /** Owed now (after the latest entry). */
  balance: number
  given: number
  repaid: number
  deducted: number
  /** Newest first. */
  entries: AdvanceEntry[]
}

/** Per person: what they owe now and the totals given, paid back and taken from salary. Owing first. */
export function advanceBalances(entries: AdvanceEntry[]): AdvanceBalance[] {
  const people = new Map<number, AdvanceBalance>()
  const sorted = [...entries].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id)
  for (const entry of sorted) {
    const person = people.get(entry.employeeId) ?? { employeeId: entry.employeeId, name: entry.employeeName, balance: entry.balance, given: 0, repaid: 0, deducted: 0, entries: [] }
    person.entries.push(entry)
    if (entry.kind === 'advance') person.given += entry.amount
    else if (entry.kind === 'repaid') person.repaid += entry.amount
    else person.deducted += entry.amount
    people.set(entry.employeeId, person)
  }
  return [...people.values()].sort((a, b) => (b.balance > 0 ? 1 : 0) - (a.balance > 0 ? 1 : 0) || b.balance - a.balance || a.name.localeCompare(b.name))
}

// ---------- Leave ----------

export interface LeaveGridRow {
  employeeId: number
  name: string
  /** Per day of the month: the leave on that day, or null. */
  cells: Array<{ entry: LeaveEntry; kind: LeaveKind; first: boolean } | null>
}

/** A month as columns, one row per person (working staff, plus anyone with leave in the month). */
export function leaveMonthGrid(month: string, employees: Employee[], entries: LeaveEntry[]): { days: string[]; rows: LeaveGridRow[] } {
  const first = `${month}-01`
  const [year, monthNumber] = month.split('-').map(Number)
  const last = localDayOf(new Date(year, monthNumber, 0))
  const days = daysBetween(first, last)
  const inMonth = entries.filter((entry) => entry.toDay >= first && entry.fromDay <= last)
  const people = employees.filter((employee) => employee.active || inMonth.some((entry) => entry.employeeId === employee.id))
  const rows = people.map((employee) => ({
    employeeId: employee.id,
    name: employee.name,
    cells: days.map((day) => {
      const entry = inMonth.find((item) => item.employeeId === employee.id && item.fromDay <= day && item.toDay >= day)
      return entry ? { entry, kind: entry.kind, first: day === entry.fromDay || day === first } : null
    }),
  }))
  return { days, rows }
}
