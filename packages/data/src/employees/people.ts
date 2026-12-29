import bcrypt from 'bcryptjs'
import { roundMoney } from '@shop/core/billing'
import { cleanOtherJobs, otherJobsText, targetUnitOf } from '@shop/core/employeeJobs'
import { addDays, clockMinutes } from '@shop/core/employeeView'
import { EMPLOYEE_JOBS, ID_TYPES, type EmployeeJob } from '@shop/core/types'
import { logActivity } from '../activity'
import { localDay } from '../bills'
import { bool, inTransaction, insertRow, ShopError, softDelete, updateRow, type Actor, type Ctx, type Values } from '../context'
import { LoginThrottle } from '../loginThrottle'
import { fromPaise, toPaise } from '../units'
import type { UserRole } from '../users'

/*
 * Employees: everyone who works at the shop, with or without a login.
 *
 * A login (a users row) can be linked to one employee, so the bills that
 * login makes count as that person's sales. Clocking in uses a PIN of the
 * person's own, typed on the shared phone: whoever is signed in stays signed
 * in.
 *
 * Who may do what is checked here as well as on the screen:
 * - "staff" work (details, PIN, attendance, roster, leave, advances): a
 *   Manager, an Admin, or a Cashier given "Look after staff".
 * - "pay" work (pay rates, targets, bonuses, salary, logins, leaving): a
 *   Manager or an Admin only.
 * - clocking in with a PIN: anyone at the phone.
 */

export type { EmployeeJob } from '@shop/core/types'
export type PayType = 'monthly' | 'daily'
export type StaffIdType = (typeof ID_TYPES)[number]

/** Minutes after the planned start that still count as on time (and before the end for leaving). */
export const LATE_GRACE_MINUTES = 10

export interface Employee {
  id: string
  name: string
  phone: string
  /** Main job: used for pay, the scorecard and the sales target. */
  job: EmployeeJob
  otherJobs: EmployeeJob[]
  joinedOn: string | null
  leftOn: string | null
  leaveReason: string
  emergencyContact: string
  /** Their usual day ('09:00', '18:00'); '' = not set, so no late mark and no overtime. */
  dayStart: string
  dayEnd: string
  notes: string
  active: boolean
  /** Their login, if they have one. */
  userId: string | null
  username: string | null
  role: UserRole | null
  hasPin: boolean
  /** Clocked in today since this time, or null. A clock-in left open from an earlier day is a forgotten clock-out, not "in now". */
  clockedInAt: string | null
  /** Advances not yet paid back or taken off a salary. */
  advanceDue: number
  payType: PayType
  /** Rupees a month, or a day. */
  payRate: number
  /** Rupees for each hour past the planned day; 0 = none. */
  overtimeRate: number
  /** Paid and sick leave days allowed in a calendar year. */
  leavePerYear: number
  idType: StaffIdType | ''
  /** Of an Aadhaar number only "XXXX XXXX 1234" is ever kept. */
  idNumber: string
  /** Sales in rupees to reach in a month; 0 = no target. */
  targetGoal: number
  /** Added to the salary of a month in which the target is reached. */
  targetIncentive: number
}

export interface EmployeeInput {
  name: string
  phone?: string
  job: EmployeeJob
  otherJobs?: readonly string[]
  joinedOn?: string | null
  emergencyContact?: string
  dayStart?: string
  dayEnd?: string
  notes?: string
  leavePerYear?: number
  idType?: string
  idNumber?: string
  /** These five are kept only when a Manager or an Admin saves; from anyone else they stay as they were. */
  payType?: PayType
  payRate?: number
  overtimeRate?: number
  targetGoal?: number
  targetIncentive?: number
}

interface EmployeeRow {
  id: string; name: string; phone: string | null; job: string; other_jobs: string | null; joined_on: string | null; left_on: string | null; leave_reason: string | null
  emergency_contact: string | null; day_start: string | null; day_end: string | null; notes: string | null; active: number; user_id: string | null; pin_hash: string | null
  pay_type: string; pay_rate_paise: number; overtime_rate_paise: number; leave_per_year: number; id_type: string | null; id_number: string | null
  target_goal_paise: number; target_incentive_paise: number; username: string | null; role: UserRole | null; advance_due: number | null; open_in: string | null; open_day: string | null
}

const EMPLOYEE_SQL = `
  SELECT e.*, u.username, u.role,
         (SELECT SUM(CASE a.kind WHEN 'advance' THEN a.amount_paise ELSE -a.amount_paise END) FROM staff_advances a WHERE a.employee_id = e.id AND a.deleted_at IS NULL) AS advance_due,
         o.clock_in AS open_in, o.work_day AS open_day
    FROM employees e
    LEFT JOIN users u ON u.id = e.user_id AND u.deleted_at IS NULL
    LEFT JOIN staff_attendance o ON o.id = (SELECT id FROM staff_attendance WHERE employee_id = e.id AND clock_out IS NULL AND deleted_at IS NULL ORDER BY clock_in DESC LIMIT 1)
   WHERE e.deleted_at IS NULL`

const isJob = (value: unknown): value is EmployeeJob => (EMPLOYEE_JOBS as readonly string[]).includes(String(value))

function toEmployee(row: EmployeeRow, today: string): Employee {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone ?? '',
    job: isJob(row.job) ? row.job : 'other',
    otherJobs: cleanOtherJobs(row.other_jobs, row.job),
    joinedOn: row.joined_on,
    leftOn: row.left_on,
    leaveReason: row.leave_reason ?? '',
    emergencyContact: row.emergency_contact ?? '',
    dayStart: row.day_start ?? '',
    dayEnd: row.day_end ?? '',
    notes: row.notes ?? '',
    active: row.active === 1,
    userId: row.user_id,
    username: row.username,
    role: row.role,
    hasPin: row.pin_hash !== null,
    clockedInAt: row.open_in && row.open_day === today ? row.open_in : null,
    advanceDue: fromPaise(Math.max(row.advance_due ?? 0, 0)),
    payType: row.pay_type === 'daily' ? 'daily' : 'monthly',
    payRate: fromPaise(row.pay_rate_paise),
    overtimeRate: fromPaise(row.overtime_rate_paise),
    leavePerYear: row.leave_per_year,
    idType: (ID_TYPES as readonly string[]).includes(row.id_type ?? '') ? (row.id_type as StaffIdType) : '',
    idNumber: row.id_number ?? '',
    targetGoal: fromPaise(row.target_goal_paise),
    targetIncentive: fromPaise(row.target_incentive_paise),
  }
}

/** Everyone, working first, then by name. People who left only when asked for. */
export async function listEmployees(ctx: Ctx, options: { includeFormer?: boolean } = {}): Promise<Employee[]> {
  const rows = await ctx.db.all<EmployeeRow>(`${EMPLOYEE_SQL} ${options.includeFormer ? '' : 'AND e.active = 1'} ORDER BY e.active DESC, e.name COLLATE NOCASE`)
  const today = localDay(ctx.now())
  return rows.map((row) => toEmployee(row, today))
}

export async function getEmployee(ctx: Ctx, id: string): Promise<Employee | null> {
  const row = await ctx.db.get<EmployeeRow>(`${EMPLOYEE_SQL} AND e.id = ?`, [id])
  return row ? toEmployee(row, localDay(ctx.now())) : null
}

/** The person, or the message that they are no longer there. */
export async function needEmployee(ctx: Ctx, id: string): Promise<Employee> {
  const employee = await getEmployee(ctx, String(id ?? ''))
  if (!employee) throw new ShopError('This employee no longer exists.')
  return employee
}

// ---------- Who may ----------

interface Rights { role: UserRole; staff: boolean; pay: boolean; userId: string }

async function rightsOf(ctx: Ctx, actor: Actor): Promise<Rights | null> {
  if (!actor?.id) return null
  const user = await ctx.db.get<{ role: UserRole }>('SELECT role FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL', [actor.id])
  if (!user) return null
  const senior = user.role !== 'Cashier'
  const given = senior || !!(await ctx.db.get("SELECT 1 AS yes FROM user_permissions WHERE user_id = ? AND permission = 'employees' AND deleted_at IS NULL", [actor.id]))
  return { role: user.role, staff: given, pay: senior, userId: actor.id }
}

/** True for a Manager, an Admin, or someone given "Look after staff". */
export async function mayLookAfterStaff(ctx: Ctx, userId: string | null | undefined): Promise<boolean> {
  return (await rightsOf(ctx, { id: userId ?? null, name: '' }))?.staff ?? false
}

/** True for a Manager or an Admin: pay, salary, logins and leaving. */
export async function mayManagePay(ctx: Ctx, userId: string | null | undefined): Promise<boolean> {
  return (await rightsOf(ctx, { id: userId ?? null, name: '' }))?.pay ?? false
}

export async function needStaffRight(ctx: Ctx, actor: Actor): Promise<Rights> {
  const rights = await rightsOf(ctx, actor)
  if (!rights?.staff) throw new ShopError('Only a Manager, or someone given "Look after staff", can do this.')
  return rights
}

export async function needPayRight(ctx: Ctx, actor: Actor): Promise<Rights> {
  const rights = await rightsOf(ctx, actor)
  if (!rights?.pay) throw new ShopError('Only a Manager or an Admin can do this.')
  return rights
}

// ---------- Checking what was typed ----------

export const cleanLine = (value: unknown, max: number): string => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max)
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
export const isStaffDay = (value: unknown): value is string => typeof value === 'string' && DAY.test(value) && addDays(value, 0) === value
export const isMonth = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
export const isClock = (value: unknown): boolean => /^\d{2}:\d{2}$/.test(String(value ?? '')) && clockMinutes(String(value)) !== null

/** A money amount from 0 up to `max` rupees, or the given message. */
export function moneyOf(value: unknown, max: number, problem: string): number {
  const amount = roundMoney(Number(value ?? 0))
  if (!Number.isFinite(Number(value ?? 0)) || amount < 0 || amount > max) throw new ShopError(problem)
  return amount
}

/** The ID proof as it is kept. Of an Aadhaar number only the last four digits stay, as the rules for it advise. */
function cleanIdProof(idType: unknown, idNumber: unknown): { type: string | null; number: string | null } {
  const number = String(idNumber ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
  if (!number) return { type: null, number: null }
  const type = (ID_TYPES as readonly string[]).includes(String(idType)) ? String(idType) : ''
  if (!type) throw new ShopError('Choose what kind of ID it is.')
  if (type === 'aadhaar') {
    const digits = number.replace(/[\s-]/g, '')
    if (!/^(\d{8}|X{8})?\d{4}$/.test(digits)) throw new ShopError('Type the 12 digits of the Aadhaar number, or only the last four. Only the last four are kept.')
    return { type, number: `XXXX XXXX ${digits.slice(-4)}` }
  }
  if (!/^[A-Z0-9][A-Z0-9 /-]{3,29}$/.test(number)) throw new ShopError('Enter the ID number: 4 to 30 letters and digits.')
  return { type, number }
}

/**
 * Adds a person (no id) or changes one. Pay and the sales target are kept
 * only from a Manager or an Admin. Marking someone as left is done with
 * leaveJob, which also closes their login and PIN.
 */
export async function saveEmployee(ctx: Ctx, actor: Actor, input: EmployeeInput, id?: string | null): Promise<Employee> {
  const name = cleanLine(input?.name, 60)
  if (!name) throw new ShopError('Enter the name.')
  const phone = String(input?.phone ?? '').trim()
  if (phone && !/^\+?[\d\s-]{6,20}$/.test(phone)) throw new ShopError('Enter a valid phone number (digits only).')
  if (!isJob(input?.job)) throw new ShopError('Choose the job.')
  const job = input.job
  const joinedOn = input?.joinedOn ? String(input.joinedOn) : null
  if (joinedOn && !isStaffDay(joinedOn)) throw new ShopError('Enter the joining date.')
  const dayStart = String(input?.dayStart ?? '').trim()
  const dayEnd = String(input?.dayEnd ?? '').trim()
  if (dayStart && !isClock(dayStart)) throw new ShopError('Enter the start time as HH:MM, for example 09:00.')
  if (dayEnd && !isClock(dayEnd)) throw new ShopError('Enter the end time as HH:MM, for example 18:00.')
  const leavePerYear = Number(input?.leavePerYear ?? 12)
  if (!Number.isInteger(leavePerYear) || leavePerYear < 0 || leavePerYear > 366) throw new ShopError('Enter the leave days allowed in a year (0 to 366).')
  const proof = input?.idType !== undefined || input?.idNumber !== undefined ? cleanIdProof(input.idType, input.idNumber) : undefined

  return inTransaction(ctx, async (tx) => {
    const rights = await needStaffRight(tx, actor)
    const existing = id ? await needEmployee(tx, id) : null
    const values: Values = {
      name, phone: phone || null, job, other_jobs: input?.otherJobs !== undefined ? otherJobsText(cleanOtherJobs(input.otherJobs, job)) : otherJobsText(cleanOtherJobs(existing?.otherJobs, job)),
      joined_on: joinedOn, emergency_contact: cleanLine(input?.emergencyContact, 100) || null, day_start: dayStart || null, day_end: dayEnd || null,
      notes: String(input?.notes ?? '').trim().slice(0, 500) || null, leave_per_year: leavePerYear,
    }
    if (proof) { values.id_type = proof.type; values.id_number = proof.number }
    if (rights.pay) {
      const payType: PayType = (input?.payType ?? existing?.payType) === 'daily' ? 'daily' : 'monthly'
      const payRate = moneyOf(input?.payRate ?? existing?.payRate, 10_000_000, payType === 'daily' ? 'Enter a valid wage per day.' : 'Enter a valid monthly salary.')
      const overtimeRate = moneyOf(input?.overtimeRate ?? existing?.overtimeRate, 100_000, 'Enter a valid overtime rate.')
      const goal = moneyOf(input?.targetGoal ?? existing?.targetGoal, 1_000_000_000, 'Enter a valid target.')
      const incentive = moneyOf(input?.targetIncentive ?? existing?.targetIncentive, 10_000_000, 'Enter a valid incentive.')
      // Only people who make bills have sales to count.
      if (goal > 0 && targetUnitOf(job) !== 'sales') throw new ShopError('A sales target can be set for a Cashier or a Manager.')
      if (incentive > 0 && goal <= 0) throw new ShopError('Set the target that earns the incentive.')
      Object.assign(values, { pay_type: payType, pay_rate_paise: toPaise(payRate), overtime_rate_paise: toPaise(overtimeRate), target_goal_paise: toPaise(goal), target_incentive_paise: toPaise(incentive) })
    } else if (existing && existing.targetGoal > 0 && targetUnitOf(job) !== 'sales') {
      // The job changed to one without sales: the target goes with it.
      Object.assign(values, { target_goal_paise: 0, target_incentive_paise: 0 })
    }
    let savedId = existing?.id
    if (existing) {
      await updateRow(tx, 'employees', existing.id, values)
      // One person, one name: the login shows the same name on bills and in the activity list.
      if (existing.userId && existing.name !== name) await updateRow(tx, 'users', existing.userId, { full_name: name })
    } else {
      savedId = await insertRow(tx, 'employees', { ...values, active: 1 })
    }
    await logActivity(tx, actor, existing ? 'employees:update' : 'employees:create', { id: savedId, name, job }, !existing)
    return needEmployee(tx, savedId as string)
  })
}

// ---------- Clock-in PIN ----------

const WEAK_PINS = new Set(['0000', '1111', '1234', '4321', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '0123', '123456', '000000', '111111'])
// The same quick hash the sign-in PIN gets (users.ts): there are too few PINs for a slow hash to help, so the wrong-try limit does the protecting.
const PIN_COST = 4

/** Sets the PIN for clocking in (4 to 6 digits, not an obvious one), or takes it away with null. */
export async function setClockPin(ctx: Ctx, actor: Actor, employeeId: string, pin: string | null): Promise<Employee> {
  let hash: string | null = null
  if (pin !== null && pin !== '') {
    const value = String(pin).trim()
    if (!/^\d{4,6}$/.test(value)) throw new ShopError('The PIN must be 4 to 6 digits.')
    if (WEAK_PINS.has(value)) throw new ShopError('That PIN is too easy to guess. Choose another.')
    hash = await bcrypt.hash(value, PIN_COST)
  }
  return inTransaction(ctx, async (tx) => {
    await needStaffRight(tx, actor)
    const employee = await needEmployee(tx, employeeId)
    if (hash && !employee.active) throw new ShopError('{name} no longer works here.', { name: employee.name })
    await tx.db.run('UPDATE employees SET pin_hash = ?, updated_at = ?, device_id = ? WHERE id = ?', [hash, tx.now().toISOString(), tx.device.id, employee.id])
    await logActivity(tx, actor, hash ? 'employees:setPin' : 'employees:removePin', { id: employee.id, name: employee.name }, true)
    return needEmployee(tx, employee.id)
  })
}

export interface ClockPerson { id: string; name: string; job: EmployeeJob; clockedInAt: string | null }

/** For the clock-in box: working people who have a PIN, and whether each is in now. */
export async function clockPeople(ctx: Ctx): Promise<ClockPerson[]> {
  return (await listEmployees(ctx)).filter((employee) => employee.hasPin).map((employee) => ({ id: employee.id, name: employee.name, job: employee.job, clockedInAt: employee.clockedInAt }))
}

export interface ClockResult {
  action: 'in' | 'out'
  attendanceId: string
  name: string
  at: string
  /** Minutes worked, when clocking out. */
  minutes: number | null
}

// Wrong PINs are counted per phone and person, in memory, like the sign-in tries.
const pinTries = new WeakMap<object, LoginThrottle>()
function triesOf(ctx: Ctx): LoginThrottle {
  let tries = pinTries.get(ctx.device)
  if (!tries) pinTries.set(ctx.device, (tries = new LoginThrottle(() => ctx.now().getTime())))
  return tries
}

/**
 * Clocks the person in, or out when they are in today. A clock-in left open
 * from an earlier day stays open (a forgotten clock-out, for a manager to
 * fix) and a new day starts.
 */
async function punch(tx: Ctx, employee: Employee): Promise<ClockResult> {
  if (!employee.active) throw new ShopError('{name} no longer works here.', { name: employee.name })
  const now = tx.now()
  const today = localDay(now)
  const open = await tx.db.get<{ id: string; clock_in: string; work_day: string }>(
    'SELECT id, clock_in, work_day FROM staff_attendance WHERE employee_id = ? AND clock_out IS NULL AND deleted_at IS NULL ORDER BY clock_in DESC LIMIT 1', [employee.id])
  if (open && open.work_day === today) {
    const worked = now.getTime() - Date.parse(open.clock_in)
    // A second tap by mistake must not clock them straight out again.
    if (worked < 60_000) throw new ShopError('{name} clocked in a moment ago.', { name: employee.name })
    await updateRow(tx, 'staff_attendance', open.id, { clock_out: now.toISOString() })
    return { action: 'out', attendanceId: open.id, name: employee.name, at: now.toISOString(), minutes: Math.round(worked / 60_000) }
  }
  const id = await insertRow(tx, 'staff_attendance', { employee_id: employee.id, work_day: today, clock_in: now.toISOString(), source: 'pin' })
  return { action: 'in', attendanceId: id, name: employee.name, at: now.toISOString(), minutes: null }
}

/** A person clocks in or out with their own PIN on the shared phone. Nobody is signed out. Five wrong PINs lock that person's clock-in for five minutes. */
export async function clockWithPin(ctx: Ctx, employeeId: string, pin: string): Promise<ClockResult> {
  const tries = triesOf(ctx)
  const key = String(employeeId ?? '')
  if (tries.check(key)) throw new ShopError('Too many wrong PINs. Try again in a few minutes.')
  const row = await ctx.db.get<{ pin_hash: string | null; active: number; name: string }>('SELECT pin_hash, active, name FROM employees WHERE id = ? AND deleted_at IS NULL', [key])
  if (!row?.pin_hash || row.active !== 1) throw new ShopError('This person has no clock-in PIN. Ask a manager to set one.')
  if (!/^\d{4,6}$/.test(String(pin ?? '')) || !(await bcrypt.compare(String(pin), row.pin_hash))) {
    const locked = tries.recordFailure(key)
    await logActivity(ctx, null, 'attendance:pinFailed', { employeeId: key, name: row.name, locked }, locked)
    throw new ShopError('Wrong PIN.')
  }
  tries.recordSuccess(key)
  return inTransaction(ctx, async (tx) => {
    const result = await punch(tx, await needEmployee(tx, key))
    await logActivity(tx, { id: null, name: result.name }, result.action === 'in' ? 'attendance:clockIn' : 'attendance:clockOut', { employeeId: key })
    return result
  })
}

// ---------- Logins ----------

export interface StaffLogin { id: string; username: string; fullName: string; role: UserRole; employeeId: string | null; employeeName: string | null }

/** Working logins and whose each is, for linking. The owner's own login (marked "not staff") is left out unless it is already linked. */
export async function staffLogins(ctx: Ctx): Promise<StaffLogin[]> {
  const rows = await ctx.db.all<{ id: string; username: string; full_name: string; role: UserRole; employee_id: string | null; employee_name: string | null }>(
    `SELECT u.id, u.username, u.full_name, u.role, e.id AS employee_id, e.name AS employee_name
       FROM users u LEFT JOIN employees e ON e.user_id = u.id AND e.deleted_at IS NULL
      WHERE u.deleted_at IS NULL AND u.active = 1 AND (u.not_staff = 0 OR e.id IS NOT NULL) ORDER BY u.full_name COLLATE NOCASE`)
  return rows.map((row) => ({ id: row.id, username: row.username, fullName: row.full_name, role: row.role, employeeId: row.employee_id, employeeName: row.employee_name }))
}

/**
 * Says which login is this person's (null: none). One login belongs to one
 * person. The login takes the person's name. Extra permissions belong to the
 * person, so a login they stop using loses them.
 */
export async function linkLogin(ctx: Ctx, actor: Actor, employeeId: string, userId: string | null): Promise<Employee> {
  return inTransaction(ctx, async (tx) => {
    await needPayRight(tx, actor)
    const employee = await needEmployee(tx, employeeId)
    if (userId) {
      if (!employee.active) throw new ShopError('{name} no longer works here.', { name: employee.name })
      const user = await tx.db.get<{ id: string; username: string }>('SELECT id, username FROM users WHERE id = ? AND deleted_at IS NULL', [userId])
      if (!user) throw new ShopError('This user no longer exists.')
      const other = await tx.db.get<{ name: string }>('SELECT name FROM employees WHERE user_id = ? AND id <> ? AND deleted_at IS NULL', [user.id, employee.id])
      if (other) throw new ShopError('The login {username} already belongs to {name}.', { username: user.username, name: other.name })
    }
    if (employee.userId && employee.userId !== userId) {
      for (const row of await tx.db.all<{ id: string }>('SELECT id FROM user_permissions WHERE user_id = ? AND deleted_at IS NULL', [employee.userId])) await softDelete(tx, 'user_permissions', row.id)
    }
    await tx.db.run('UPDATE employees SET user_id = ?, updated_at = ?, device_id = ? WHERE id = ?', [userId, tx.now().toISOString(), tx.device.id, employee.id])
    if (userId) await updateRow(tx, 'users', userId, { full_name: employee.name, not_staff: bool(false) })
    await logActivity(tx, actor, userId ? 'employees:linkLogin' : 'employees:unlinkLogin', { id: employee.id, name: employee.name, userId: userId ?? employee.userId }, true)
    return needEmployee(tx, employee.id)
  })
}
