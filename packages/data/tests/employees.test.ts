import { describe, expect, it } from 'vitest'
import {
  attendanceRegister, clockPeople, clockWithPin, copyRosterWeek, getEmployee, leaveBalances, linkLogin, listAttendance, listEmployees, listHolidays, listLeave, listStaffShifts, mayLookAfterStaff,
  mayManagePay, mondayOf, monthEnd, removeAttendance, removeHoliday, removeLeave, rosterWeek, saveAttendance, saveEmployee, saveHoliday, saveLeave, saveStaffShift, searchActivity, setClockPin, setRoster,
  shopContext, staffLogins, Users,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

/** A moment on the shop's own clock, so the tests give the same answer in any time zone. */
const at = (year: number, month: number, day: number, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute)

async function shop() {
  let clock = at(2026, 12, 1, 8).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashier: Actor = { id: await users.createUser(admin, { username: 'anu', fullName: 'Anu login', password: 'cashier-pass-1', role: 'Cashier' }), name: 'Anu login' }
  const manager: Actor = { id: await users.createUser(admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' }), name: 'Manu' }
  const setTime = (year: number, month: number, day: number, hour = 0, minute = 0) => { clock = at(year, month, day, hour, minute).getTime() }
  return { ctx, users, admin, cashier, manager, setTime }
}

const anuInput = { name: 'Anu Nair', phone: '98470 11111', job: 'cashier' as const, joinedOn: '2026-12-02', dayStart: '09:00', dayEnd: '18:00', payType: 'monthly' as const, payRate: 15000 }

describe('the employee record', () => {
  it('keeps the details, and of an Aadhaar number only the last four digits', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, { ...anuInput, otherJobs: ['packer', 'cashier', 'nonsense'], leavePerYear: 10, idType: 'aadhaar', idNumber: '1234 5678 9012', emergencyContact: 'Mother 98470 22222' })
    expect(anu).toMatchObject({
      name: 'Anu Nair', phone: '98470 11111', job: 'cashier', otherJobs: ['packer'], joinedOn: '2026-12-02', dayStart: '09:00', dayEnd: '18:00', payType: 'monthly', payRate: 15000,
      leavePerYear: 10, idType: 'aadhaar', idNumber: 'XXXX XXXX 9012', active: true, hasPin: false, userId: null, advanceDue: 0, clockedInAt: null,
    })
    const stored = await s.ctx.db.get<{ id_number: string; pay_rate_paise: number }>('SELECT id_number, pay_rate_paise FROM employees WHERE id = ?', [anu.id])
    expect(stored).toEqual({ id_number: 'XXXX XXXX 9012', pay_rate_paise: 1500000 })
    expect(JSON.stringify(await searchActivity(s.ctx, { area: 'employees' }))).not.toContain('5678')
    // Only the last four typed: also fine.
    expect((await saveEmployee(s.ctx, s.manager, { ...anuInput, idType: 'aadhaar', idNumber: '9012' }, anu.id)).idNumber).toBe('XXXX XXXX 9012')
    expect((await saveEmployee(s.ctx, s.manager, { ...anuInput, idType: 'pan', idNumber: 'abcde1234f' }, anu.id)).idNumber).toBe('ABCDE1234F')
    // Left out, the proof stays as it is; typed empty, it is cleared.
    expect((await saveEmployee(s.ctx, s.manager, anuInput, anu.id)).idNumber).toBe('ABCDE1234F')
    expect(await saveEmployee(s.ctx, s.manager, { ...anuInput, idType: '', idNumber: '' }, anu.id)).toMatchObject({ idType: '', idNumber: '' })
  })

  it('refuses what cannot be right', async () => {
    const s = await shop()
    const save = (patch: object) => saveEmployee(s.ctx, s.manager, { ...anuInput, ...patch })
    await expect(save({ name: '  ' })).rejects.toThrow('Enter the name.')
    await expect(save({ phone: 'abc' })).rejects.toThrow('Enter a valid phone number (digits only).')
    await expect(save({ job: 'pilot' })).rejects.toThrow('Choose the job.')
    await expect(save({ joinedOn: '2026-02-31' })).rejects.toThrow('Enter the joining date.')
    await expect(save({ dayStart: '9' })).rejects.toThrow('Enter the start time as HH:MM, for example 09:00.')
    await expect(save({ dayEnd: '25:00' })).rejects.toThrow('Enter the end time as HH:MM, for example 18:00.')
    await expect(save({ payRate: -1 })).rejects.toThrow('Enter a valid monthly salary.')
    await expect(save({ payType: 'daily', payRate: Number.NaN })).rejects.toThrow('Enter a valid wage per day.')
    await expect(save({ leavePerYear: 400 })).rejects.toThrow('Enter the leave days allowed in a year (0 to 366).')
    await expect(save({ idType: 'aadhaar', idNumber: '12345' })).rejects.toThrow('Type the 12 digits of the Aadhaar number')
    await expect(save({ idNumber: 'AB12345' })).rejects.toThrow('Choose what kind of ID it is.')
    await expect(save({ job: 'helper', targetGoal: 1000 })).rejects.toThrow('A sales target can be set for a Cashier or a Manager.')
    await expect(save({ targetIncentive: 500 })).rejects.toThrow('Set the target that earns the incentive.')
    await expect(saveEmployee(s.ctx, s.manager, anuInput, 'no-such-id')).rejects.toThrow('This employee no longer exists.')
    expect(await listEmployees(s.ctx)).toEqual([])
  })

  it('lets only a Manager, an Admin or someone given "Look after staff" change people, and only a Manager or Admin set pay', async () => {
    const s = await shop()
    await expect(saveEmployee(s.ctx, s.cashier, anuInput)).rejects.toThrow('Only a Manager, or someone given "Look after staff", can do this.')
    await expect(saveEmployee(s.ctx, { id: null, name: 'Nobody' }, anuInput)).rejects.toThrow('Only a Manager, or someone given "Look after staff", can do this.')
    expect(await mayLookAfterStaff(s.ctx, s.cashier.id)).toBe(false)
    const anu = await saveEmployee(s.ctx, s.admin, { ...anuInput, targetGoal: 50000, targetIncentive: 1000 })
    await s.users.setPermissions(s.admin, s.cashier.id as string, ['employees'])
    expect(await mayLookAfterStaff(s.ctx, s.cashier.id)).toBe(true)
    expect(await mayManagePay(s.ctx, s.cashier.id)).toBe(false)
    expect(await mayManagePay(s.ctx, s.manager.id)).toBe(true)
    // The helper may change the phone, but the pay they send is not kept.
    const changed = await saveEmployee(s.ctx, s.cashier, { ...anuInput, phone: '98470 33333', payRate: 99999, targetGoal: 1, targetIncentive: 99999 }, anu.id)
    expect(changed).toMatchObject({ phone: '98470 33333', payRate: 15000, targetGoal: 50000, targetIncentive: 1000 })
    // A new person added by the helper has no pay until a Manager sets it.
    expect(await saveEmployee(s.ctx, s.cashier, { name: 'Binu', job: 'helper', payRate: 500, payType: 'daily' })).toMatchObject({ payRate: 0, payType: 'monthly' })
    await expect(linkLogin(s.ctx, s.cashier, anu.id, s.cashier.id)).rejects.toThrow('Only a Manager or an Admin can do this.')
  })
})

describe('clocking in with a PIN', () => {
  it('sets a PIN only when it is 4 to 6 digits and not an obvious one, and keeps only its hash', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    await expect(setClockPin(s.ctx, s.manager, anu.id, '12a4')).rejects.toThrow('The PIN must be 4 to 6 digits.')
    await expect(setClockPin(s.ctx, s.manager, anu.id, '1234')).rejects.toThrow('That PIN is too easy to guess. Choose another.')
    await expect(setClockPin(s.ctx, s.cashier, anu.id, '4826')).rejects.toThrow('Only a Manager')
    expect((await setClockPin(s.ctx, s.manager, anu.id, '4826')).hasPin).toBe(true)
    const stored = await s.ctx.db.get<{ pin_hash: string }>('SELECT pin_hash FROM employees WHERE id = ?', [anu.id])
    expect(stored?.pin_hash).toMatch(/^\$2[aby]\$/)
    expect(stored?.pin_hash).not.toContain('4826')
    expect(await clockPeople(s.ctx)).toEqual([{ id: anu.id, name: 'Anu Nair', job: 'cashier', clockedInAt: null }])
    expect((await setClockPin(s.ctx, s.manager, anu.id, null)).hasPin).toBe(false)
    expect(await clockPeople(s.ctx)).toEqual([])
    await expect(clockWithPin(s.ctx, anu.id, '4826')).rejects.toThrow('This person has no clock-in PIN. Ask a manager to set one.')
  })

  it('clocks in, refuses a second tap, and clocks out with the minutes worked', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    await setClockPin(s.ctx, s.manager, anu.id, '4826')
    s.setTime(2026, 12, 7, 9, 0)
    const inResult = await clockWithPin(s.ctx, anu.id, '4826')
    expect(inResult).toMatchObject({ action: 'in', name: 'Anu Nair', minutes: null })
    expect((await getEmployee(s.ctx, anu.id))?.clockedInAt).toBe(inResult.at)
    await expect(clockWithPin(s.ctx, anu.id, '4826')).rejects.toThrow('Anu Nair clocked in a moment ago.')
    s.setTime(2026, 12, 7, 18, 0)
    expect(await clockWithPin(s.ctx, anu.id, '4826')).toMatchObject({ action: 'out', minutes: 540, attendanceId: inResult.attendanceId })
    expect((await getEmployee(s.ctx, anu.id))?.clockedInAt).toBeNull()
    const records = await listAttendance(s.ctx, '2026-12-07', '2026-12-07')
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ employeeId: anu.id, day: '2026-12-07', source: 'pin', minutes: 540, late: false, leftEarly: false, missingOut: false })
    // In again the same evening: a second stretch of the same day.
    s.setTime(2026, 12, 7, 19, 0)
    expect((await clockWithPin(s.ctx, anu.id, '4826')).action).toBe('in')
    expect(await listAttendance(s.ctx, '2026-12-07', '2026-12-07')).toHaveLength(2)
  })

  it('locks a person’s clock-in for five minutes after five wrong PINs', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    await setClockPin(s.ctx, s.manager, anu.id, '4826')
    s.setTime(2026, 12, 7, 9, 0)
    for (let i = 0; i < 5; i += 1) await expect(clockWithPin(s.ctx, anu.id, '0000')).rejects.toThrow('Wrong PIN.')
    await expect(clockWithPin(s.ctx, anu.id, '4826')).rejects.toThrow('Too many wrong PINs. Try again in a few minutes.')
    expect(await listAttendance(s.ctx, '2026-12-07', '2026-12-07')).toEqual([])
    s.setTime(2026, 12, 7, 9, 6)
    expect((await clockWithPin(s.ctx, anu.id, '4826')).action).toBe('in')
    expect((await searchActivity(s.ctx, { area: 'attendance:pinFailed' })).length).toBe(5)
  })

  it('leaves a forgotten clock-out open for a manager to fix, and starts a new day', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    await setClockPin(s.ctx, s.manager, anu.id, '4826')
    s.setTime(2026, 12, 7, 9, 0)
    const first = await clockWithPin(s.ctx, anu.id, '4826')
    s.setTime(2026, 12, 8, 9, 5)
    expect((await getEmployee(s.ctx, anu.id))?.clockedInAt).toBeNull()
    const second = await clockWithPin(s.ctx, anu.id, '4826')
    expect(second.action).toBe('in')
    expect(second.attendanceId).not.toBe(first.attendanceId)
    const monday = (await listAttendance(s.ctx, '2026-12-07', '2026-12-07'))[0]
    expect(monday).toMatchObject({ missingOut: true, minutes: null, clockOut: null })
    const fixed = await saveAttendance(s.ctx, s.manager, { id: monday.id, employeeId: anu.id, clockIn: monday.clockIn, clockOut: at(2026, 12, 7, 18).toISOString(), note: 'forgot to clock out' })
    expect(fixed).toMatchObject({ missingOut: false, source: 'manager', note: 'forgot to clock out', editedBy: 'Manu' })
    expect(fixed.minutes).toBe(540)
  })
})

describe('attendance', () => {
  it('marks late and left early against the plan of the day, with ten minutes of grace', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    const evening = await saveStaffShift(s.ctx, s.manager, { name: 'Evening', start: '14:00', end: '22:00' })
    await setRoster(s.ctx, s.manager, anu.id, '2026-12-09', evening.id)
    await setRoster(s.ctx, s.manager, anu.id, '2026-12-10', 'off')
    s.setTime(2026, 12, 11, 8)
    const add = (day: number, inH: number, inM: number, outH: number, outM: number) =>
      saveAttendance(s.ctx, s.manager, { employeeId: anu.id, clockIn: at(2026, 12, day, inH, inM).toISOString(), clockOut: at(2026, 12, day, outH, outM).toISOString(), note: 'entered from the book' })
    // Their usual day is 09:00 to 18:00.
    expect(await add(7, 9, 10, 17, 50)).toMatchObject({ late: false, leftEarly: false, minutes: 520 })
    expect(await add(8, 9, 11, 17, 49)).toMatchObject({ late: true, leftEarly: true })
    // A rostered shift replaces the usual day.
    expect(await add(9, 13, 55, 21, 40)).toMatchObject({ late: false, leftEarly: true })
    // Working on a rostered day off: nothing to be late for.
    expect(await add(10, 11, 0, 15, 0)).toMatchObject({ late: false, leftEarly: false })
  })

  it('needs a reason, and refuses times that cannot be', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    s.setTime(2026, 12, 8, 12)
    const base = { employeeId: anu.id, clockIn: at(2026, 12, 7, 9).toISOString(), clockOut: at(2026, 12, 7, 18).toISOString(), note: 'phone was dead' }
    await expect(saveAttendance(s.ctx, s.manager, { ...base, note: ' ' })).rejects.toThrow('Say why (for example "forgot to clock out").')
    await expect(saveAttendance(s.ctx, s.manager, { ...base, clockIn: 'yesterday' })).rejects.toThrow('Enter the clock-in time.')
    await expect(saveAttendance(s.ctx, s.manager, { ...base, clockOut: 'later' })).rejects.toThrow('Enter the clock-out time.')
    await expect(saveAttendance(s.ctx, s.manager, { ...base, clockIn: at(2026, 12, 8, 13).toISOString(), clockOut: null })).rejects.toThrow('A time cannot be in the future.')
    await expect(saveAttendance(s.ctx, s.manager, { ...base, clockOut: base.clockIn })).rejects.toThrow('Clock-out must be after clock-in.')
    await expect(saveAttendance(s.ctx, s.manager, { ...base, clockIn: at(2026, 12, 6, 9).toISOString() })).rejects.toThrow('One stretch of work can be at most 20 hours.')
    await expect(saveAttendance(s.ctx, s.cashier, base)).rejects.toThrow('Only a Manager')
    const saved = await saveAttendance(s.ctx, s.manager, base)
    expect(saved).toMatchObject({ day: '2026-12-07', minutes: 540, source: 'manager', editedBy: 'Manu' })
    // Another record of the same person may not overlap it.
    await expect(saveAttendance(s.ctx, s.manager, { ...base, clockIn: at(2026, 12, 7, 17).toISOString(), clockOut: at(2026, 12, 7, 20).toISOString() })).rejects.toThrow('Anu Nair already has time recorded in that period.')
    // Changing the record itself is not an overlap.
    expect((await saveAttendance(s.ctx, s.manager, { ...base, id: saved.id, clockOut: at(2026, 12, 7, 19).toISOString() })).minutes).toBe(600)
    await expect(removeAttendance(s.ctx, s.manager, saved.id, '')).rejects.toThrow('Say why')
    await removeAttendance(s.ctx, s.manager, saved.id, 'entered for the wrong person')
    expect(await listAttendance(s.ctx, '2026-12-01', '2026-12-31')).toEqual([])
    await expect(removeAttendance(s.ctx, s.manager, saved.id, 'again')).rejects.toThrow('This attendance entry no longer exists.')
    await expect(listAttendance(s.ctx, '2026-12-31', '2026-12-01')).rejects.toThrow('Choose a valid date range.')
    const log = await searchActivity(s.ctx, { area: 'attendance:remove' })
    expect(log[0].details).toMatchObject({ reason: 'entered for the wrong person', name: 'Anu Nair' })
  })

  it('writes the month register: present, late, absent, leave, holiday, day off', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    const morning = await saveStaffShift(s.ctx, s.manager, { name: 'Morning', start: '09:00', end: '18:00' })
    await saveLeave(s.ctx, s.manager, { employeeId: anu.id, fromDay: '2026-12-03', kind: 'paid' })
    await saveHoliday(s.ctx, s.manager, '2026-12-04', 'Local festival')
    for (const day of ['2026-12-07', '2026-12-08', '2026-12-10', '2026-12-11']) await setRoster(s.ctx, s.manager, anu.id, day, morning.id)
    await setRoster(s.ctx, s.manager, anu.id, '2026-12-09', 'off')
    s.setTime(2026, 12, 10, 20)
    await saveAttendance(s.ctx, s.manager, { employeeId: anu.id, clockIn: at(2026, 12, 7, 9).toISOString(), clockOut: at(2026, 12, 7, 18).toISOString(), note: 'from the book' })
    await saveAttendance(s.ctx, s.manager, { employeeId: anu.id, clockIn: at(2026, 12, 10, 9, 30).toISOString(), clockOut: at(2026, 12, 10, 18).toISOString(), note: 'from the book' })
    const register = await attendanceRegister(s.ctx, '2026-12')
    expect(register.days).toHaveLength(31)
    expect(register.holidays).toEqual({ '2026-12-04': 'Local festival' })
    expect(register.rows).toHaveLength(1)
    // 1st: before joining. 2nd: nothing planned. 8th: on the roster, did not come. 11th: still to come.
    expect(register.rows[0].marks.slice(0, 12)).toEqual(['', '', 'PL', 'H', '', '', 'P', 'A', 'O', 'L', '', ''])
    expect(register.rows[0]).toMatchObject({ present: 2, late: 1, absent: 1, leave: 1, hours: 17.5 })
    await expect(attendanceRegister(s.ctx, '2027-01')).rejects.toThrow('That month has not started yet.')
    await expect(attendanceRegister(s.ctx, '2026-13')).rejects.toThrow('Choose the month.')
  })
})

describe('logins', () => {
  it('links one login to one person, gives it their name, and takes the extra permissions off a login they stop using', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    const binu = await saveEmployee(s.ctx, s.manager, { name: 'Binu', job: 'helper' })
    expect((await staffLogins(s.ctx)).map((login) => login.username)).toEqual(['anu', 'manu'])
    const linked = await linkLogin(s.ctx, s.manager, anu.id, s.cashier.id)
    expect(linked).toMatchObject({ userId: s.cashier.id, username: 'anu', role: 'Cashier' })
    expect((await s.users.listUsers()).find((user) => user.id === s.cashier.id)?.fullName).toBe('Anu Nair')
    await expect(linkLogin(s.ctx, s.manager, binu.id, s.cashier.id)).rejects.toThrow('The login anu already belongs to Anu Nair.')
    await expect(linkLogin(s.ctx, s.manager, binu.id, 'no-such-user')).rejects.toThrow('This user no longer exists.')
    // The name on the login follows the person.
    await saveEmployee(s.ctx, s.manager, { ...anuInput, name: 'Anu N' }, anu.id)
    expect((await s.users.listUsers()).find((user) => user.id === s.cashier.id)?.fullName).toBe('Anu N')
    expect((await staffLogins(s.ctx)).find((login) => login.id === s.cashier.id)).toMatchObject({ employeeId: anu.id, employeeName: 'Anu N' })
    await s.users.setPermissions(s.admin, s.cashier.id as string, ['returns', 'employees'])
    expect((await linkLogin(s.ctx, s.manager, anu.id, null)).userId).toBeNull()
    expect((await s.users.listUsers()).find((user) => user.id === s.cashier.id)?.permissions).toEqual([])
    // Free again, the login can go to someone else.
    expect((await linkLogin(s.ctx, s.manager, binu.id, s.cashier.id)).username).toBe('anu')
  })
})

describe('shifts and the weekly roster', () => {
  async function planned() {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    const manu = await saveEmployee(s.ctx, s.manager, { name: 'Manu', job: 'manager' })
    const binu = await saveEmployee(s.ctx, s.manager, { name: 'Binu', job: 'helper', otherJobs: ['cashier'] })
    const morning = await saveStaffShift(s.ctx, s.manager, { name: 'Morning', start: '09:00', end: '14:00' })
    const evening = await saveStaffShift(s.ctx, s.manager, { name: 'Evening', start: '14:00', end: '21:00' })
    return { ...s, anu, manu, binu, morning, evening }
  }

  it('checks a shift and keeps old ones as stopped', async () => {
    const s = await planned()
    await expect(saveStaffShift(s.ctx, s.manager, { name: '', start: '09:00', end: '10:00' })).rejects.toThrow('Each shift needs a name.')
    await expect(saveStaffShift(s.ctx, s.manager, { name: 'Odd', start: '09:00', end: '09:00' })).rejects.toThrow('Enter the start and end of the shift as HH:MM.')
    await expect(saveStaffShift(s.ctx, s.manager, { id: 'gone', name: 'Odd', start: '09:00', end: '10:00' })).rejects.toThrow('This shift no longer exists.')
    await saveStaffShift(s.ctx, s.manager, { ...s.evening, active: false })
    expect((await listStaffShifts(s.ctx)).map((shift) => shift.name)).toEqual(['Morning'])
    expect((await listStaffShifts(s.ctx, true)).map((shift) => shift.name)).toEqual(['Morning', 'Evening'])
    await expect(setRoster(s.ctx, s.manager, s.anu.id, '2026-12-07', s.evening.id)).rejects.toThrow('That shift is not in use.')
  })

  it('shows the week from its Monday, with gaps on the till', async () => {
    const s = await planned()
    expect(mondayOf('2026-12-10')).toBe('2026-12-07')
    expect(mondayOf('2026-12-13')).toBe('2026-12-07')
    expect(monthEnd('2028-02')).toBe('2028-02-29')
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-07', s.morning.id)
    await setRoster(s.ctx, s.manager, s.binu.id, '2026-12-07', s.evening.id)
    await setRoster(s.ctx, s.manager, s.manu.id, '2026-12-07', 'off')
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-08', s.morning.id)
    await saveHoliday(s.ctx, s.manager, '2026-12-09', 'Festival')
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-09', s.morning.id)
    const week = await rosterWeek(s.ctx, '2026-12-10')
    expect(week.days).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
    expect(week.rows.map((row) => row.name)).toEqual(['Anu Nair', 'Binu', 'Manu'])
    expect(week.rows[0].cells[0]).toEqual({ state: 'shift', shiftId: s.morning.id })
    expect(week.rows[2].cells[0]).toEqual({ state: 'off', shiftId: null })
    expect(week.rows[2].cells[1]).toEqual({ state: 'none', shiftId: null })
    // Monday is covered (Binu also works as cashier). Tuesday evening has nobody. The holiday and unplanned days are not checked.
    expect(week.warnings).toEqual([{ kind: 'no-till', day: '2026-12-08', shiftName: 'Evening' }])
    expect(week.holidays).toEqual({ '2026-12-09': 'Festival' })
    // Clearing a day.
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-08', null)
    expect((await rosterWeek(s.ctx, '2026-12-07')).rows[0].cells[1]).toEqual({ state: 'none', shiftId: null })
    await expect(setRoster(s.ctx, s.cashier, s.anu.id, '2026-12-08', 'off')).rejects.toThrow('Only a Manager')
    await expect(setRoster(s.ctx, s.manager, s.anu.id, 'tomorrow', 'off')).rejects.toThrow('Choose the day.')
  })

  it('offers cover for someone on leave from people of the same job who are free', async () => {
    const s = await planned()
    const chitra = await saveEmployee(s.ctx, s.manager, { name: 'Chitra', job: 'cashier' })
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-08', s.evening.id)
    await setRoster(s.ctx, s.manager, s.manu.id, '2026-12-08', s.morning.id)
    await saveLeave(s.ctx, s.manager, { employeeId: s.anu.id, fromDay: '2026-12-08', kind: 'sick' })
    const week = await rosterWeek(s.ctx, '2026-12-08')
    expect(week.rows[0].cells[1]).toEqual({ state: 'leave', shiftId: s.evening.id })
    expect(week.warnings).toContainEqual({ kind: 'leave-rostered', day: '2026-12-08', name: 'Anu Nair' })
    expect(week.warnings).toContainEqual({ kind: 'no-till', day: '2026-12-08', shiftName: 'Evening' })
    // Binu (also a cashier) and Chitra are free. Manu is not a cashier.
    expect(week.cover).toEqual([{ day: '2026-12-08', employeeId: s.anu.id, name: 'Anu Nair', job: 'cashier', shiftId: s.evening.id, working: 0, candidates: [{ employeeId: s.binu.id, name: 'Binu' }, { employeeId: chitra.id, name: 'Chitra' }] }])
    await setRoster(s.ctx, s.manager, chitra.id, '2026-12-08', s.evening.id)
    const covered = await rosterWeek(s.ctx, '2026-12-08')
    expect(covered.cover[0]).toMatchObject({ working: 1, candidates: [{ employeeId: s.binu.id, name: 'Binu' }] })
    expect(covered.warnings).toEqual([{ kind: 'leave-rostered', day: '2026-12-08', name: 'Anu Nair' }])
  })

  it('copies a week to another, replacing what was there and leaving out stopped shifts', async () => {
    const s = await planned()
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-07', s.morning.id)
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-08', s.evening.id)
    await setRoster(s.ctx, s.manager, s.binu.id, '2026-12-13', 'off')
    await setRoster(s.ctx, s.manager, s.manu.id, '2026-12-16', s.morning.id)
    await saveStaffShift(s.ctx, s.manager, { ...s.evening, active: false })
    await expect(copyRosterWeek(s.ctx, s.manager, '2026-12-07', '2026-12-09')).rejects.toThrow('Choose a different week to copy from.')
    const next = await copyRosterWeek(s.ctx, s.manager, '2026-12-09', '2026-12-14')
    expect(next.days[0]).toBe('2026-12-14')
    const cells = (name: string) => next.rows.find((row) => row.name === name)?.cells.map((cell) => cell.state)
    expect(cells('Anu Nair')).toEqual(['shift', 'none', 'none', 'none', 'none', 'none', 'none'])
    expect(cells('Binu')).toEqual(['none', 'none', 'none', 'none', 'none', 'none', 'off'])
    // What Manu had on the 16th is replaced by the copied week, in which Manu had nothing.
    expect(cells('Manu')).toEqual(['none', 'none', 'none', 'none', 'none', 'none', 'none'])
    // Copying back in time works too.
    const before = await copyRosterWeek(s.ctx, s.manager, '2026-12-14', '2026-11-30')
    expect(before.rows.find((row) => row.name === 'Anu Nair')?.cells[0]).toEqual({ state: 'shift', shiftId: s.morning.id })
  })
})

describe('leave and holidays', () => {
  it('takes paid and sick leave from the yearly allowance and leaves holidays out', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, { ...anuInput, joinedOn: '2026-01-01', leavePerYear: 5 })
    await expect(saveHoliday(s.ctx, s.manager, '2026-12-25', ' ')).rejects.toThrow('Name the holiday, for example "Onam".')
    await expect(saveHoliday(s.ctx, s.manager, 'Friday', 'Christmas')).rejects.toThrow('Choose the day.')
    await saveHoliday(s.ctx, s.manager, '2026-12-25', 'Xmas')
    await saveHoliday(s.ctx, s.manager, '2026-12-25', 'Christmas')
    expect(await listHolidays(s.ctx, '2026-12-01', '2026-12-31')).toEqual([{ day: '2026-12-25', name: 'Christmas' }])
    // Four days on the calendar, three of leave: Christmas is not counted.
    const first = await saveLeave(s.ctx, s.manager, { employeeId: anu.id, fromDay: '2026-12-23', toDay: '2026-12-26', kind: 'paid', note: 'wedding' })
    expect(first).toMatchObject({ days: 3, kind: 'paid', note: 'wedding', by: 'Manu' })
    expect(await leaveBalances(s.ctx, 2026)).toEqual([{ employeeId: anu.id, name: 'Anu Nair', allowed: 5, taken: 3, left: 2, unpaid: 0 }])
    await expect(saveLeave(s.ctx, s.manager, { employeeId: anu.id, fromDay: '2026-12-26', toDay: '2026-12-27', kind: 'sick' })).rejects.toThrow('Anu Nair already has leave from 2026-12-23 to 2026-12-26.')
    await expect(saveLeave(s.ctx, s.manager, { employeeId: anu.id, fromDay: '2026-12-14', toDay: '2026-12-16', kind: 'sick' })).rejects.toThrow('Anu Nair has 2 days of leave left in 2026. Record the rest as unpaid.')
    await saveLeave(s.ctx, s.manager, { employeeId: anu.id, fromDay: '2026-12-14', toDay: '2026-12-15', kind: 'sick' })
    await saveLeave(s.ctx, s.manager, { employeeId: anu.id, fromDay: '2026-12-16', kind: 'unpaid' })
    expect((await leaveBalances(s.ctx, 2026))[0]).toMatchObject({ taken: 5, left: 0, unpaid: 1 })
    // Making the first leave shorter gives days back.
    await saveLeave(s.ctx, s.manager, { id: first.id, employeeId: anu.id, fromDay: '2026-12-23', toDay: '2026-12-24', kind: 'paid' })
    expect((await leaveBalances(s.ctx, 2026))[0]).toMatchObject({ taken: 4, left: 1 })
    expect((await listLeave(s.ctx, 2026)).map((entry) => [entry.fromDay, entry.kind, entry.days])).toEqual([['2026-12-23', 'paid', 2], ['2026-12-16', 'unpaid', 1], ['2026-12-14', 'sick', 2]])
    await removeLeave(s.ctx, s.manager, first.id)
    expect((await leaveBalances(s.ctx, 2026))[0]).toMatchObject({ taken: 2, left: 3 })
    await expect(removeLeave(s.ctx, s.manager, first.id)).rejects.toThrow('This leave no longer exists.')
    await removeHoliday(s.ctx, s.manager, '2026-12-25')
    expect(await listHolidays(s.ctx, '2026-12-01', '2026-12-31')).toEqual([])
  })

  it('refuses leave that cannot be recorded as one entry', async () => {
    const s = await shop()
    const anu = await saveEmployee(s.ctx, s.manager, anuInput)
    const save = (patch: object) => saveLeave(s.ctx, s.manager, { employeeId: anu.id, fromDay: '2026-12-10', kind: 'unpaid', ...patch } as Parameters<typeof saveLeave>[2])
    await expect(save({ kind: 'holiday' })).rejects.toThrow('Choose paid, sick or unpaid leave.')
    await expect(save({ toDay: '2026-12-09' })).rejects.toThrow('Choose the first and last day of the leave.')
    await expect(save({ fromDay: '2026-12-30', toDay: '2027-01-02' })).rejects.toThrow('Leave across the new year: record it as two entries, one for each year.')
    await expect(save({ fromDay: '2026-06-01', toDay: '2026-12-01' })).rejects.toThrow('Record at most three months at a time.')
    await expect(saveLeave(s.ctx, s.cashier, { employeeId: anu.id, fromDay: '2026-12-10', kind: 'unpaid' })).rejects.toThrow('Only a Manager')
  })
})
