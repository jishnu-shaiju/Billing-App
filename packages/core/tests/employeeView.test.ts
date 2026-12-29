import { describe, expect, it } from 'vitest'
import {
  advanceBalances,
  clockMinutes,
  compareWithJob,
  daysBetween,
  extremesByJob,
  filterStaff,
  initialsOf,
  leaveMonthGrid,
  personCalendar,
  todayBoard,
  weeklyHours,
} from '../src/employeeView'
import type { AdvanceEntry, AttendanceRecord, Employee, EmployeeScore, LeaveEntry, RosterWeek } from '../src/types'

const at = (day: string, time: string) => new Date(`${day}T${time}:00`).toISOString()

function person(id: number, name: string, extra: Partial<Employee> = {}): Employee {
  return {
    id, name, phone: '', job: 'cashier', delivers: false, joinedOn: null, emergencyContact: '', shiftStart: '', shiftEnd: '', notes: '',
    active: true, leftOn: null, userId: null, username: null, role: null, permissions: [], hasPin: true, clockedInAt: null, advanceDue: 0,
    payType: 'monthly', payRate: 0, overtimeRate: 0, leavePerYear: 12, customerId: null, purchasesDue: 0, ...extra,
  }
}

function record(id: number, employeeId: number, clockIn: string, clockOut: string | null, extra: Partial<AttendanceRecord> = {}): AttendanceRecord {
  const minutes = clockOut ? Math.round((Date.parse(clockOut) - Date.parse(clockIn)) / 60000) : null
  return { id, employeeId, employeeName: `P${employeeId}`, clockIn, clockOut, source: 'pin', note: '', editedBy: '', missingOut: false, minutes, late: false, leftEarly: false, ...extra }
}

function leave(id: number, employeeId: number, fromDay: string, toDay: string, kind: LeaveEntry['kind'] = 'paid'): LeaveEntry {
  return { id, employeeId, employeeName: `P${employeeId}`, fromDay, toDay, kind, days: 1, note: '', createdBy: '', createdAt: at(fromDay, '08:00') }
}

function score(employeeId: number, job: Employee['job'], extra: Partial<EmployeeScore> = {}): EmployeeScore {
  return {
    employeeId, name: `P${employeeId}`, job, daysPresent: 0, hoursWorked: 0, lateDays: 0, missingClockOuts: 0, bills: 0, sales: 0, discounts: 0, voids: 0, voidValue: 0,
    returns: 0, returnValue: 0, cashShort: 0, cashOver: 0, packed: 0, delivered: 0, failedTries: 0, deliveryShort: 0, complaints: 0, advanceDue: 0, cancelledBills: 0, shortDays: 0, flags: [], ...extra,
  }
}

describe('small helpers', () => {
  it('reads clock times and makes initials', () => {
    expect(clockMinutes('09:30')).toBe(570)
    expect(clockMinutes('24:00')).toBeNull()
    expect(clockMinutes('')).toBeNull()
    expect(initialsOf('Asha Nair')).toBe('AN')
    expect(initialsOf('ravi')).toBe('RA')
    expect(initialsOf('  ')).toBe('?')
    expect(daysBetween('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02'])
  })
})

describe('filterStaff', () => {
  const staff = [
    person(1, 'Asha', { phone: '98470 12345', clockedInAt: at('2026-12-11', '09:00') }),
    person(2, 'Ravi', { job: 'delivery', hasPin: false, advanceDue: 500, username: 'ravi.k' }),
    person(3, 'Old', { active: false }),
  ]
  it('shows working staff by default and finds by name, login or phone digits', () => {
    expect(filterStaff(staff, {}).map((e) => e.id)).toEqual([1, 2])
    expect(filterStaff(staff, { query: 'RAVI.K' }).map((e) => e.id)).toEqual([2])
    expect(filterStaff(staff, { query: '12345' }).map((e) => e.id)).toEqual([1])
    expect(filterStaff(staff, { query: '12' }).map((e) => e.id)).toEqual([])
  })
  it('filters by chip and job', () => {
    expect(filterStaff(staff, { show: 'in' }).map((e) => e.id)).toEqual([1])
    expect(filterStaff(staff, { show: 'advance' }).map((e) => e.id)).toEqual([2])
    expect(filterStaff(staff, { show: 'no-pin' }).map((e) => e.id)).toEqual([2])
    expect(filterStaff(staff, { show: 'former' }).map((e) => e.id)).toEqual([3])
    expect(filterStaff(staff, { job: 'delivery' }).map((e) => e.id)).toEqual([2])
    expect(filterStaff(staff, { show: 'alerts', alertIds: new Set([1]) }).map((e) => e.id)).toEqual([1])
  })
})

describe('todayBoard', () => {
  const today = '2026-12-11'
  const roster: RosterWeek = {
    days: ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'],
    shifts: [{ id: 1, name: 'Morning', start: '08:00', end: '14:00', active: true }, { id: 2, name: 'Evening', start: '14:00', end: '22:00', active: true }],
    rows: [
      { employeeId: 1, name: 'A', job: 'cashier', cells: [null, null, null, 1, null, null, null] },
      { employeeId: 2, name: 'B', job: 'cashier', cells: [null, null, null, 1, null, null, null] },
      { employeeId: 3, name: 'C', job: 'cashier', cells: [null, null, null, 2, null, null, null] },
      { employeeId: 4, name: 'D', job: 'cashier', cells: [null, null, null, 'off', null, null, null] },
    ],
    holidays: {},
    warnings: [],
  }
  it('sorts people into in, late, not in, later, leave and off', () => {
    const employees = [
      person(1, 'A', { clockedInAt: at(today, '08:20') }),
      person(2, 'B'),
      person(3, 'C'),
      person(4, 'D'),
      person(5, 'E', { shiftStart: '09:00' }),
      person(6, 'F', { clockedInAt: at('2026-12-10', '09:00'), shiftStart: '09:00' }),
    ]
    const board = todayBoard({
      employees,
      attendance: [record(1, 1, at(today, '08:20'), null, { late: true })],
      leave: [leave(1, 5, today, today)],
      roster,
      today,
      now: new Date(`${today}T10:00:00`),
    })
    const status = Object.fromEntries(board.rows.map((row) => [row.employeeId, row.status]))
    expect(status).toEqual({ 1: 'late', 2: 'not-in', 3: 'later', 4: 'off', 5: 'leave', 6: 'not-in' })
    expect(board).toMatchObject({ inNow: 1, late: 1, onLeave: 1, notIn: 2 })
    expect(board.rows[0].status).toBe('not-in')
  })
  it('plans nobody on a shop holiday', () => {
    const board = todayBoard({ employees: [person(2, 'B')], attendance: [], leave: [], roster: { ...roster, holidays: { [today]: 'Onam' } }, today, now: new Date(`${today}T10:00:00`) })
    expect(board.rows[0].status).toBe('holiday')
  })
})

describe('personCalendar and weeklyHours', () => {
  it('marks worked, late, leave, holidays, nothing and days to come', () => {
    const marks = personCalendar({
      employeeId: 1, from: '2026-12-01', to: '2026-12-07', today: '2026-12-05',
      attendance: [record(1, 1, at('2026-12-01', '09:00'), at('2026-12-01', '17:00')), record(2, 1, at('2026-12-02', '09:30'), at('2026-12-02', '17:00'), { late: true }), record(3, 2, at('2026-12-03', '09:00'), null)],
      leave: [leave(1, 1, '2026-12-03', '2026-12-03', 'sick'), leave(2, 1, '2026-12-06', '2026-12-06', 'unpaid')],
      holidays: [{ day: '2026-12-04', name: 'Fest' }],
    }).map((entry) => entry.mark)
    expect(marks).toEqual(['present', 'late', 'leave', 'holiday', 'none', 'unpaid', 'future'])
  })
  it('adds hours per Monday week', () => {
    const weeks = weeklyHours([
      record(1, 1, at('2026-12-01', '09:00'), at('2026-12-01', '17:00')),
      record(2, 1, at('2026-12-03', '09:00'), at('2026-12-03', '13:30')),
      record(3, 1, at('2026-12-09', '09:00'), null),
    ], '2026-11-30', '2026-12-13')
    expect(weeks).toEqual([{ week: '2026-11-30', hours: 12.5 }, { week: '2026-12-07', hours: 0 }])
  })
})

describe('scorecard helpers', () => {
  const scores = [
    score(1, 'cashier', { sales: 5000, bills: 40, daysPresent: 10, hoursWorked: 80 }),
    score(2, 'cashier', { sales: 3000, bills: 30, daysPresent: 12, hoursWorked: 90 }),
    score(3, 'cashier', { sales: 4000, bills: 35, daysPresent: 11, hoursWorked: 85 }),
    score(4, 'delivery', { delivered: 50 }),
  ]
  it('marks best and worst within a job only', () => {
    const marks = extremesByJob(scores, (entry) => entry.sales, true)
    expect(marks.get(1)).toBe('best')
    expect(marks.get(2)).toBe('worst')
    expect(marks.has(3)).toBe(false)
    expect(marks.has(4)).toBe(false)
    expect(extremesByJob(scores, (entry) => entry.cashShort, false).size).toBe(0)
  })
  it('compares with the average of the others in the same job', () => {
    const rows = compareWithJob(scores, 1)
    expect(rows.find((row) => row.label === 'Sales')).toEqual({ label: 'Sales', value: 5000, average: 3500, money: true })
    expect(rows.find((row) => row.label === 'Days present')?.average).toBe(11.5)
    expect(compareWithJob(scores, 4)).toEqual([])
  })
})

describe('advanceBalances', () => {
  const entry = (id: number, employeeId: number, kind: AdvanceEntry['kind'], amount: number, balance: number, time: string): AdvanceEntry =>
    ({ id, employeeId, employeeName: `P${employeeId}`, kind, amount, method: 'cash', note: '', createdBy: '', createdAt: at('2026-12-01', time), balance })
  it('gives each person their latest balance and totals, owing first', () => {
    const people = advanceBalances([
      entry(1, 1, 'advance', 1000, 1000, '09:00'),
      entry(2, 1, 'repaid', 300, 700, '10:00'),
      entry(3, 2, 'advance', 200, 200, '09:00'),
      entry(4, 2, 'deducted', 200, 0, '11:00'),
    ])
    expect(people.map((p) => [p.employeeId, p.balance, p.given, p.repaid, p.deducted])).toEqual([[1, 700, 1000, 300, 0], [2, 0, 200, 0, 200]])
    expect(people[0].entries.map((e) => e.id)).toEqual([2, 1])
  })
})

describe('leaveMonthGrid', () => {
  it('puts leave on the right days and keeps former staff only when they had leave', () => {
    const grid = leaveMonthGrid('2026-02', [person(1, 'A'), person(2, 'B', { active: false }), person(3, 'C', { active: false })], [
      leave(1, 1, '2026-01-30', '2026-02-02', 'sick'),
      leave(2, 2, '2026-02-27', '2026-03-03'),
    ])
    expect(grid.days.length).toBe(28)
    expect(grid.rows.map((row) => row.employeeId)).toEqual([1, 2])
    const a = grid.rows[0].cells
    expect(a[0]).toMatchObject({ kind: 'sick', first: true })
    expect(a[1]).toMatchObject({ kind: 'sick', first: false })
    expect(a[2]).toBeNull()
    expect(grid.rows[1].cells[26]).toMatchObject({ kind: 'paid', first: true })
    expect(grid.rows[1].cells[27]).toMatchObject({ kind: 'paid', first: false })
  })
})
