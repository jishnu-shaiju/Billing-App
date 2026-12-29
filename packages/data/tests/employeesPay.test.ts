import { describe, expect, it } from 'vitest'
import {
  advancesGiven, advancesPaidBack, attendanceRegister, bonusBase, cancelBill, cancelSalaryPayment, clockWithPin, createCategory, createProduct, getEmployee, getPayRules, giveAdvanceToMany,
  giveBonusToMany, lateCutDays, leaveJob, leavingCheck, linkLogin, listAdvances, listAlertReviews, listAttendance, listBonuses, listLeave, listSalaryPayments, newId, paySalary, payslipFigures,
  payslipHtml, payslipText, recordAdvance, registerHtml, registerText, rejoinEmployee, removeBonus, reviewStaffAlert, rosterHtml, rosterText, rosterWeek, salaryPaid, salarySheet, saveAttendance,
  saveBill, saveEmployee, saveHoliday, saveLeave, savePayRules, saveSettings, saveStaffShift, setClockPin, setRoster, shopContext, staffAlerts, staffScorecard, Users,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

/** A moment on the shop's own clock, so the tests give the same answer in any time zone. */
const at = (year: number, month: number, day: number, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute)

async function shop() {
  let clock = at(2026, 11, 1, 8).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashier: Actor = { id: await users.createUser(admin, { username: 'anu', fullName: 'Anu login', password: 'cashier-pass-1', role: 'Cashier' }), name: 'Anu login' }
  const manager: Actor = { id: await users.createUser(admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' }), name: 'Manu' }
  const setTime = (year: number, month: number, day: number, hour = 0, minute = 0) => { clock = at(year, month, day, hour, minute).getTime() }
  // Anu: ₹30,000 a month, so a day of November (30 days) is ₹1,000.
  const anu = await saveEmployee(ctx, manager, { name: 'Anu Nair', job: 'cashier', joinedOn: '2026-01-01', dayStart: '09:00', dayEnd: '18:00', payType: 'monthly', payRate: 30000, overtimeRate: 100 })
  const worked = (employeeId: string, month: number, day: number, inH: number, inM: number, outH: number, outM: number) =>
    saveAttendance(ctx, manager, { employeeId, clockIn: at(2026, month, day, inH, inM).toISOString(), clockOut: at(2026, month, day, outH, outM).toISOString(), note: 'from the book' })
  return { ctx, users, admin, cashier, manager, setTime, anu, worked }
}

const line = async (s: { ctx: Ctx }, month: string, employeeId: string) => {
  const found = (await salarySheet(s.ctx, month)).find((entry) => entry.employeeId === employeeId)
  if (!found) throw new Error('not on the sheet')
  return found
}

describe('advances', () => {
  it('keeps what each person owes as given less paid back', async () => {
    const s = await shop()
    await expect(recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'advance', amount: 0, method: 'cash' })).rejects.toThrow('Enter the amount.')
    await expect(recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'advance', amount: 500, method: 'cheque' as 'cash' })).rejects.toThrow('Choose cash, UPI or bank.')
    await expect(recordAdvance(s.ctx, s.cashier, { employeeId: s.anu.id, kind: 'advance', amount: 500, method: 'cash' })).rejects.toThrow('Only a Manager')
    await expect(recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'repaid', amount: 1, method: 'cash' })).rejects.toThrow('Anu Nair owes only ₹0.00.')
    const given = await recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'advance', amount: 2000.5, method: 'cash', note: 'school fees' })
    expect(given).toMatchObject({ kind: 'advance', amount: 2000.5, method: 'cash', note: 'school fees', by: 'Manu', day: '2026-11-01', balance: 2000.5 })
    await expect(recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'repaid', amount: 2000.51, method: 'cash' })).rejects.toThrow('Anu Nair owes only ₹2000.50.')
    s.setTime(2026, 11, 3, 10)
    await recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'repaid', amount: 500.5, method: 'upi' })
    expect((await getEmployee(s.ctx, s.anu.id))?.advanceDue).toBe(1500)
    expect((await listAdvances(s.ctx, s.anu.id)).map((entry) => [entry.kind, entry.amount, entry.balance])).toEqual([['repaid', 500.5, 1500], ['advance', 2000.5, 2000.5]])
    expect(await advancesGiven(s.ctx, '2026-11-01', '2026-11-30')).toBe(2000.5)
    expect(await advancesGiven(s.ctx, '2026-11-02', '2026-11-30')).toBe(0)
    expect(await advancesGiven(s.ctx, '2026-11-01', '2026-11-30', 'upi')).toBe(0)
    expect(await advancesPaidBack(s.ctx, '2026-11-01', '2026-11-30')).toBe(500.5)
    expect(await advancesPaidBack(s.ctx, '2026-11-01', '2026-11-30', 'cash')).toBe(0)
    await expect(advancesGiven(s.ctx, '2026-11-30', '2026-11-01')).rejects.toThrow('Choose a valid date range.')
  })

  it('gives the same advance to several people, all or none', async () => {
    const s = await shop()
    const binu = await saveEmployee(s.ctx, s.manager, { name: 'Binu', job: 'helper' })
    const gone = await saveEmployee(s.ctx, s.manager, { name: 'Gopi', job: 'helper' })
    await leaveJob(s.ctx, s.manager, { employeeId: gone.id, leftOn: '2026-11-01' })
    await expect(giveAdvanceToMany(s.ctx, s.manager, { employeeIds: [], amount: 1000, method: 'cash' })).rejects.toThrow('Choose who gets the advance.')
    // One of them has left: nobody gets it.
    await expect(giveAdvanceToMany(s.ctx, s.manager, { employeeIds: [s.anu.id, gone.id], amount: 1000, method: 'cash' })).rejects.toThrow('Gopi no longer works here.')
    expect(await listAdvances(s.ctx)).toEqual([])
    expect(await giveAdvanceToMany(s.ctx, s.manager, { employeeIds: [s.anu.id, binu.id, s.anu.id], amount: 1000, method: 'cash', note: 'Onam advance' })).toBe(2)
    expect((await listAdvances(s.ctx)).map((entry) => [entry.employeeName, entry.amount, entry.note]).sort()).toEqual([['Anu Nair', 1000, 'Onam advance'], ['Binu', 1000, 'Onam advance']])
    expect(await advancesGiven(s.ctx, '2026-11-01', '2026-11-01', 'cash')).toBe(2000)
  })
})

describe('the salary sheet', () => {
  it('pays a monthly salary for the days employed, less unpaid leave and rostered days not worked', async () => {
    const s = await shop()
    const chitra = await saveEmployee(s.ctx, s.manager, { name: 'Chitra', job: 'helper', joinedOn: '2026-11-16', payType: 'monthly', payRate: 15000 })
    const later = await saveEmployee(s.ctx, s.manager, { name: 'Deepa', job: 'helper', joinedOn: '2026-12-01', payRate: 9000 })
    const morning = await saveStaffShift(s.ctx, s.manager, { name: 'Morning', start: '09:00', end: '18:00' })
    s.setTime(2026, 12, 5, 10)
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ employedDays: 30, basePay: 30000, overtimePay: 0, lateCut: 0, runBonus: 0, incentive: 0, due: 30000, paid: null, target: null })
    // Joined on the 16th: 15 of 30 days.
    expect(await line(s, '2026-11', chitra.id)).toMatchObject({ employedDays: 15, basePay: 7500, due: 7500 })
    // Not yet working in November: not on that sheet.
    expect((await salarySheet(s.ctx, '2026-11')).map((entry) => entry.name)).toEqual(['Anu Nair', 'Chitra'])
    expect((await salarySheet(s.ctx, '2026-12')).map((entry) => entry.employeeId)).toContain(later.id)

    await saveLeave(s.ctx, s.manager, { employeeId: s.anu.id, fromDay: '2026-11-24', toDay: '2026-11-25', kind: 'unpaid' })
    await saveLeave(s.ctx, s.manager, { employeeId: s.anu.id, fromDay: '2026-11-26', kind: 'paid' })
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ unpaidLeave: 2, paidLeave: 1, basePay: 28000 })
    // On the roster for a shift on the 16th and 17th, came only on the 17th.
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-11-16', morning.id)
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-11-17', morning.id)
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-11-18', 'off')
    await s.worked(s.anu.id, 11, 17, 9, 0, 18, 0)
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ absent: 1, daysPresent: 1, basePay: 27000 })
    // A shop holiday on a rostered day is nobody's absence.
    await saveHoliday(s.ctx, s.manager, '2026-11-16', 'Hartal')
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ absent: 0, holidays: 1, basePay: 28000 })
    await expect(salarySheet(s.ctx, '2027-01')).rejects.toThrow('That month has not started yet.')
    await expect(salarySheet(s.ctx, 'November')).rejects.toThrow('Choose the month.')
  })

  it('pays a daily wage for days worked and paid leave', async () => {
    const s = await shop()
    const binu = await saveEmployee(s.ctx, s.manager, { name: 'Binu', job: 'helper', joinedOn: '2026-01-01', payType: 'daily', payRate: 550.5 })
    s.setTime(2026, 12, 5, 10)
    await s.worked(binu.id, 11, 2, 9, 0, 17, 0)
    await s.worked(binu.id, 11, 3, 9, 0, 13, 0)
    // Two stretches on one day are one day.
    await s.worked(binu.id, 11, 3, 15, 0, 18, 0)
    await s.worked(binu.id, 11, 4, 9, 0, 17, 0)
    await saveLeave(s.ctx, s.manager, { employeeId: binu.id, fromDay: '2026-11-05', kind: 'sick' })
    await saveLeave(s.ctx, s.manager, { employeeId: binu.id, fromDay: '2026-11-06', kind: 'unpaid' })
    expect(await line(s, '2026-11', binu.id)).toMatchObject({ payType: 'daily', daysPresent: 3, paidLeave: 1, unpaidLeave: 1, basePay: 2202, due: 2202 })
    expect(bonusBase({ payType: 'daily', payRate: 550.5 })).toBe(14313)
  })

  it('adds overtime past the planned day, from fifteen minutes', async () => {
    const s = await shop()
    const evening = await saveStaffShift(s.ctx, s.manager, { name: 'Late', start: '20:00', end: '02:00' })
    s.setTime(2026, 12, 5, 10)
    // The usual day is 09:00 to 18:00: nine hours.
    await s.worked(s.anu.id, 11, 9, 9, 0, 19, 30)
    await s.worked(s.anu.id, 11, 10, 9, 0, 18, 14)
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ overtimeHours: 1.5, overtimePay: 150, due: 30150 })
    // A rostered shift is the plan of its day, also when it runs past midnight (six hours).
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-11-11', evening.id)
    await saveAttendance(s.ctx, s.manager, { employeeId: s.anu.id, clockIn: at(2026, 11, 11, 20).toISOString(), clockOut: at(2026, 11, 12, 3).toISOString(), note: 'stock taking' })
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ overtimeHours: 2.5, overtimePay: 250 })
    // On a rostered day off there is no plan to go past.
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-11-13', 'off')
    await s.worked(s.anu.id, 11, 13, 6, 0, 22, 0)
    expect((await line(s, '2026-11', s.anu.id)).overtimeHours).toBe(2.5)
  })

  it('cuts pay for coming late by the late rule, never more than the pay', async () => {
    const s = await shop()
    expect(await getPayRules(s.ctx)).toEqual({ lateEvery: 0, cutDays: 0.5 })
    expect(lateCutDays({ lateEvery: 0, cutDays: 1 }, 9)).toBe(0)
    expect(lateCutDays({ lateEvery: 3, cutDays: 0.5 }, 2)).toBe(0)
    expect(lateCutDays({ lateEvery: 3, cutDays: 0.5 }, 7)).toBe(1)
    expect(lateCutDays({ lateEvery: 2, cutDays: 1 }, 5)).toBe(2)
    await expect(savePayRules(s.ctx, s.manager, { lateEvery: 40, cutDays: 0.5 })).rejects.toThrow('Enter how many late days cost a cut (0 to 31; 0 = no cut).')
    await expect(savePayRules(s.ctx, s.manager, { lateEvery: 2, cutDays: 2 })).rejects.toThrow('A cut is half a day or one day of pay.')
    await expect(savePayRules(s.ctx, s.cashier, { lateEvery: 2, cutDays: 1 })).rejects.toThrow('Only a Manager or an Admin can do this.')
    s.setTime(2026, 12, 5, 10)
    for (const day of [9, 10, 11]) await s.worked(s.anu.id, 11, day, 9, 30, 18, 0)
    await s.worked(s.anu.id, 11, 12, 9, 10, 18, 0)
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ lateDays: 3, lateCutDays: 0, lateCut: 0, due: 30000 })
    await savePayRules(s.ctx, s.manager, { lateEvery: 2, cutDays: 0.5 })
    expect(await getPayRules(s.ctx)).toEqual({ lateEvery: 2, cutDays: 0.5 })
    // Three late days, a cut for every two: half a day of ₹1,000.
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ lateDays: 3, lateCutDays: 0.5, lateCut: 500, due: 29500 })
    await savePayRules(s.ctx, s.manager, { lateEvery: 1, cutDays: 1 })
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ lateCutDays: 3, lateCut: 3000, due: 27000 })
    // A daily worker who came late on both of two days cannot lose more than was earned.
    const binu = await saveEmployee(s.ctx, s.manager, { name: 'Binu', job: 'helper', joinedOn: '2026-01-01', dayStart: '09:00', payType: 'daily', payRate: 500 })
    await s.worked(binu.id, 11, 9, 10, 0, 17, 0)
    expect(await line(s, '2026-11', binu.id)).toMatchObject({ basePay: 500, lateCut: 500, due: 0 })
  })

  it('gives a bonus to many: an amount each or a share of pay, until the month is paid', async () => {
    const s = await shop()
    const binu = await saveEmployee(s.ctx, s.manager, { name: 'Binu', job: 'helper', joinedOn: '2026-01-01', payType: 'daily', payRate: 500 })
    const unpaid = await saveEmployee(s.ctx, s.manager, { name: 'Trainee', job: 'helper', joinedOn: '2026-01-01' })
    s.setTime(2026, 12, 5, 10)
    const run = { month: '2026-11', name: 'Onam bonus', mode: 'percent' as const, value: 10, employeeIds: [s.anu.id, binu.id] }
    await expect(giveBonusToMany(s.ctx, s.manager, { ...run, name: '' })).rejects.toThrow('Give the bonus a name, for example Onam bonus.')
    await expect(giveBonusToMany(s.ctx, s.manager, { ...run, value: 250 })).rejects.toThrow('Enter the percentage (up to 200).')
    await expect(giveBonusToMany(s.ctx, s.manager, { ...run, mode: 'amount', value: 0 })).rejects.toThrow('Enter the bonus amount.')
    await expect(giveBonusToMany(s.ctx, s.manager, { ...run, employeeIds: [] })).rejects.toThrow('Choose who gets the bonus.')
    await expect(giveBonusToMany(s.ctx, s.cashier, run)).rejects.toThrow('Only a Manager or an Admin can do this.')
    await expect(giveBonusToMany(s.ctx, s.manager, { ...run, employeeIds: [s.anu.id, unpaid.id] })).rejects.toThrow('Trainee has no pay set, so a percentage gives nothing. Set their pay or give an amount.')
    expect(await listBonuses(s.ctx, '2026-11')).toEqual([])
    // 10% of ₹30,000, and of 26 days at ₹500.
    expect((await giveBonusToMany(s.ctx, s.manager, run)).map((bonus) => [bonus.employeeName, bonus.amount])).toEqual([['Anu Nair', 3000], ['Binu', 1300]])
    const gift = await giveBonusToMany(s.ctx, s.manager, { month: '2026-11', name: 'Gift', mode: 'amount', value: 250, employeeIds: [s.anu.id] })
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ runBonus: 3250, bonusNames: ['Onam bonus', 'Gift'], due: 33250 })
    await removeBonus(s.ctx, s.manager, gift[0].id)
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ runBonus: 3000, bonusNames: ['Onam bonus'], due: 33000 })
    await paySalary(s.ctx, s.manager, { month: '2026-11', employeeId: s.anu.id, method: 'bank' })
    const onam = (await listBonuses(s.ctx, '2026-11')).find((bonus) => bonus.employeeId === s.anu.id)
    await expect(removeBonus(s.ctx, s.manager, onam?.id as string)).rejects.toThrow('Anu Nair is already paid for 2026-11: the bonus went with that salary.')
    await expect(giveBonusToMany(s.ctx, s.manager, { ...run, name: 'Second' })).rejects.toThrow('Anu Nair is already paid for 2026-11.')
  })

  it('adds the incentive when the bills of the person’s login reach the month’s sales target', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { roundOff: false })
    const dresses = await createCategory(s.ctx, s.admin, { name: 'Dresses' })
    const kurti = await createProduct(s.ctx, s.admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 100, barcode: 'K1' })
    await linkLogin(s.ctx, s.manager, s.anu.id, s.cashier.id)
    await saveEmployee(s.ctx, s.manager, { name: 'Anu Nair', job: 'cashier', joinedOn: '2026-01-01', targetGoal: 5000, targetIncentive: 1000 }, s.anu.id)
    const sell = (quantity: number, who: Actor = s.cashier) => saveBill(s.ctx, who, { lines: [{ productId: kurti, quantity, unitPrice: 450 }], paymentMethod: 'cash', amountReceived: quantity * 450 })
    s.setTime(2026, 10, 31, 23, 50)
    await sell(5)
    s.setTime(2026, 11, 1, 0, 5)
    await sell(4)
    s.setTime(2026, 11, 12, 11)
    await sell(6)
    const wrong = await sell(3)
    await cancelBill(s.ctx, s.admin, wrong.id, 'wrong size')
    // A bill made on the manager's login is not Anu's sale.
    await sell(20, s.manager)
    s.setTime(2026, 12, 1, 9)
    await sell(7)
    s.setTime(2026, 12, 5, 10)
    // November: 4 + 6 kurtis = ₹4,500. Not there yet.
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ target: { goal: 5000, done: 4500, offered: 1000 }, incentive: 0, due: 30000 })
    s.setTime(2026, 11, 30, 23, 55)
    await sell(2)
    s.setTime(2026, 12, 5, 10)
    expect(await line(s, '2026-11', s.anu.id)).toMatchObject({ target: { goal: 5000, done: 5400, offered: 1000 }, incentive: 1000, due: 31000 })
    expect((await line(s, '2026-12', s.anu.id)).target).toMatchObject({ done: 3150 })
    const paid = await paySalary(s.ctx, s.manager, { month: '2026-11', employeeId: s.anu.id, method: 'upi' })
    expect(paid).toMatchObject({ incentive: 1000, net: 31000 })
  })
})

describe('paying a salary', () => {
  it('works the pay out again, takes the advance off, and keeps the month from being paid twice', async () => {
    const s = await shop()
    await recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'advance', amount: 2000, method: 'cash' })
    s.setTime(2026, 12, 5, 10)
    await s.worked(s.anu.id, 11, 9, 9, 0, 19, 30)
    await giveBonusToMany(s.ctx, s.manager, { month: '2026-11', name: 'Onam bonus', mode: 'amount', value: 3000, employeeIds: [s.anu.id] })
    const pay = { month: '2026-11', employeeId: s.anu.id, method: 'cash' as const }
    await expect(paySalary(s.ctx, s.cashier, pay)).rejects.toThrow('Only a Manager or an Admin can do this.')
    await expect(paySalary(s.ctx, s.manager, { ...pay, method: 'card' as 'cash' })).rejects.toThrow('Choose cash, UPI or bank.')
    await expect(paySalary(s.ctx, s.manager, { ...pay, bonus: 200 })).rejects.toThrow('Say what the bonus or other deduction is for.')
    await expect(paySalary(s.ctx, s.manager, { ...pay, advanceDeducted: 2000.01 })).rejects.toThrow('Anu Nair owes only ₹2000.00 in advances.')
    await expect(paySalary(s.ctx, s.manager, { ...pay, otherDeducted: 40000, note: 'broken shelf' })).rejects.toThrow('What is taken off is more than the pay.')
    await expect(paySalary(s.ctx, s.manager, { ...pay, month: '2025-12' })).rejects.toThrow('Anu Nair did not work here in that month.')
    expect(await listSalaryPayments(s.ctx, '2026-11')).toEqual([])
    expect(payslipFigures(await line(s, '2026-11', s.anu.id))).toMatchObject({ gross: 33150, off: 0, net: 33150, draft: true })

    // 30,000 + overtime 150 + Onam 3,000 + 200 typed − advance 1,500 − 50.75 other.
    const paid = await paySalary(s.ctx, s.manager, { ...pay, bonus: 200, advanceDeducted: 1500, otherDeducted: 50.75, note: 'good month; broken hanger' })
    expect(paid).toMatchObject({ basePay: 30000, overtimePay: 150, runBonus: 3000, bonus: 200, incentive: 0, lateCut: 0, advanceDeducted: 1500, otherDeducted: 50.75, net: 31799.25, method: 'cash', paidOn: '2026-12-05', by: 'Manu' })
    expect(await s.ctx.db.get('SELECT net_paise, advance_deducted_paise FROM salary_payments WHERE id = ?', [paid.id])).toEqual({ net_paise: 3179925, advance_deducted_paise: 150000 })
    expect((await getEmployee(s.ctx, s.anu.id))?.advanceDue).toBe(500)
    expect((await listAdvances(s.ctx, s.anu.id))[0]).toMatchObject({ kind: 'deducted', amount: 1500, method: 'salary', balance: 500 })
    await expect(paySalary(s.ctx, s.manager, pay)).rejects.toThrow('Anu Nair is already paid for 2026-11.')
    // Paid: the slip no longer moves with attendance entered afterwards.
    await s.worked(s.anu.id, 11, 10, 9, 0, 22, 0)
    const after = await line(s, '2026-11', s.anu.id)
    expect(after.paid).toMatchObject({ net: 31799.25 })
    expect(payslipFigures(after)).toMatchObject({ gross: 33350, off: 1550.75, net: 31799.25, draft: false })

    // What left the shop: the salary handed over on the day it was paid, and the advance on its own day.
    expect(await salaryPaid(s.ctx, '2026-12-05', '2026-12-05')).toBe(31799.25)
    expect(await salaryPaid(s.ctx, '2026-12-01', '2026-12-31', 'cash')).toBe(31799.25)
    expect(await salaryPaid(s.ctx, '2026-12-01', '2026-12-31', 'upi')).toBe(0)
    expect(await salaryPaid(s.ctx, '2026-11-01', '2026-11-30')).toBe(0)
    expect(await advancesGiven(s.ctx, '2026-11-01', '2026-12-31')).toBe(2000)
    await expect(salaryPaid(s.ctx, '2026-12', '2026-12-31')).rejects.toThrow('Choose a valid date range.')

    // Taken back: a draft again, and the advance is owed again.
    await expect(cancelSalaryPayment(s.ctx, s.manager, paid.id, '')).rejects.toThrow('Say why the payment is taken back.')
    await cancelSalaryPayment(s.ctx, s.manager, paid.id, 'paid the wrong person')
    expect((await line(s, '2026-11', s.anu.id)).paid).toBeNull()
    expect((await getEmployee(s.ctx, s.anu.id))?.advanceDue).toBe(2000)
    expect(await salaryPaid(s.ctx, '2026-12-01', '2026-12-31')).toBe(0)
    // Paid again, now with the overtime of the 10th that was entered since: 30,000 + 5.5 hours at 100 + 3,000.
    expect((await paySalary(s.ctx, s.manager, { ...pay, method: 'bank' })).net).toBe(33550)
  })

  it('writes the payslip as a draft until paid, and escapes names in the page', async () => {
    const s = await shop()
    const odd = await saveEmployee(s.ctx, s.manager, { name: 'Anu <b>Nair</b>', job: 'cashier', joinedOn: '2026-01-01', payRate: 12000 })
    s.setTime(2026, 12, 5, 10)
    const shopHead = { name: 'Sneha & "Co"', phone: '0484 1234', address: '<Main Road>' }
    const draft = await line(s, '2026-11', odd.id)
    expect(payslipText(draft, '2026-11', 'Sneha Dresses')).toContain('*DRAFT. Net to pay: ₹12,000.00* (not paid yet')
    const draftPage = payslipHtml(draft, '2026-11', shopHead)
    expect(draftPage).toContain('DRAFT: not paid yet.')
    expect(draftPage).toContain('Anu &lt;b&gt;Nair&lt;/b&gt;')
    expect(draftPage).toContain('Sneha &amp; &quot;Co&quot;')
    expect(draftPage).toContain('&lt;Main Road&gt;')
    expect(draftPage).not.toContain('<b>Nair')
    await paySalary(s.ctx, s.manager, { month: '2026-11', employeeId: odd.id, method: 'upi', otherDeducted: 100, note: '<i>uniform</i>' })
    const paid = await line(s, '2026-11', odd.id)
    const text = payslipText(paid, '2026-11', 'Sneha Dresses')
    expect(text).toContain('*Net paid: ₹11,900.00* (UPI, 2026-12-05)')
    expect(text).toContain('Other: - ₹100.00')
    expect(text).not.toContain('DRAFT')
    const page = payslipHtml(paid, '2026-11', shopHead)
    expect(page).not.toContain('DRAFT')
    expect(page).toContain('Net paid')
    expect(page).toContain('&lt;i&gt;uniform&lt;/i&gt;')
  })

  it('writes the roster and the register as text and as a page', async () => {
    const s = await shop()
    const morning = await saveStaffShift(s.ctx, s.manager, { name: 'Morning <1>', start: '09:00', end: '14:00' })
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-11-02', morning.id)
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-11-03', 'off')
    await saveHoliday(s.ctx, s.manager, '2026-11-04', 'Festival & fair')
    const week = await rosterWeek(s.ctx, '2026-11-02')
    const everyone = rosterText(week, 'Sneha Dresses') as string
    expect(everyone).toContain('*Sneha Dresses: duty roster*')
    expect(everyone).toContain('Morning <1> (09:00–14:00): Anu Nair')
    expect(everyone).toContain('Off: Anu Nair')
    expect(everyone).toContain('(holiday: Festival & fair)')
    const own = rosterText(week, 'Sneha Dresses', s.anu.id) as string
    expect(own).toContain('Anu Nair, your duty this week:')
    expect(own).toContain('Holiday (Festival & fair)')
    expect(rosterText(week, 'Sneha Dresses', 'someone-else')).toBeNull()
    const page = rosterHtml(week, { name: 'Sneha Dresses' })
    expect(page).toContain('Morning &lt;1&gt;')
    expect(page).toContain('Festival &amp; fair')
    expect(page).not.toContain('<1>')
    s.setTime(2026, 11, 20, 10)
    await s.worked(s.anu.id, 11, 2, 9, 0, 14, 0)
    const register = await attendanceRegister(s.ctx, '2026-11')
    expect(registerText(register, 'Sneha Dresses')).toContain('Anu Nair: present 1, absent 0, leave 0, 5 h')
    expect(registerText(register, 'Sneha Dresses')).toContain('Shop holidays: 4: Festival & fair')
    const sheet = registerHtml(register, { name: 'Sneha <Dresses>' })
    expect(sheet).toContain('Sneha &lt;Dresses&gt;')
    expect(sheet).toContain('4: Festival &amp; fair')
    expect(sheet).toContain('<td class="name">Anu Nair</td>')
  })
})

describe('scorecard and alerts', () => {
  it('counts attendance and the bills of each login, and flags what stands out', async () => {
    const s = await shop()
    const manu = await saveEmployee(s.ctx, s.manager, { name: 'Manu', job: 'manager', dayStart: '09:00' })
    const third: Actor = { id: await s.users.createUser(s.admin, { username: 'chitra', fullName: 'Chitra', password: 'cashier-pass-2', role: 'Cashier' }), name: 'Chitra' }
    const chitra = await saveEmployee(s.ctx, s.manager, { name: 'Chitra', job: 'cashier' })
    await linkLogin(s.ctx, s.manager, s.anu.id, s.cashier.id)
    await linkLogin(s.ctx, s.admin, manu.id, s.manager.id)
    await linkLogin(s.ctx, s.manager, chitra.id, third.id)
    let number = 0
    const bills = async (userId: string | null, count: number, total: number, discount: number, status = 'paid') => {
      for (let i = 0; i < count; i += 1) {
        number += 1
        await s.ctx.db.run(
          "INSERT INTO invoices (id, number, bill_date, status, payment_method, total_paise, discount_paise, user_id, created_at, updated_at, device_id) VALUES (?, ?, '2026-11-20T11:00:00', ?, 'cash', ?, ?, ?, ?, ?, ?)",
          [newId(), `T-${number}`, status, total * 100, discount * 100, userId, '2026-11-20T05:30:00.000Z', '2026-11-20T05:30:00.000Z', s.ctx.device.id])
      }
    }
    // Anu gives ten times the discount of the others, and cancels a lot.
    await bills(s.cashier.id, 20, 1000, 100)
    await bills(s.cashier.id, 4, 1000, 0, 'cancelled')
    await bills(s.manager.id, 20, 1000, 10)
    await bills(third.id, 25, 1000, 10)
    await bills(third.id, 1, 1000, 0, 'cancelled')
    s.setTime(2026, 12, 5, 10)
    for (const day of [16, 17, 18]) await s.worked(manu.id, 11, day, 9, 30, 18, 0)
    // Two days nobody clocked Manu out.
    for (const day of [19, 20]) await saveAttendance(s.ctx, s.manager, { employeeId: manu.id, clockIn: at(2026, 11, day, 9).toISOString(), note: 'from the book' })

    const scores = await staffScorecard(s.ctx, '2026-11-01', '2026-11-30')
    const of = (name: string) => scores.find((score) => score.name === name)
    expect(of('Anu Nair')).toMatchObject({ bills: 20, sales: 20000, discounts: 2000, cancelledBills: 4, daysPresent: 0, flags: [{ kind: 'discounts', value: 0.1 }, { kind: 'cancelled', value: 4 }] })
    expect(of('Chitra')).toMatchObject({ bills: 25, sales: 25000, discounts: 250, cancelledBills: 1, flags: [] })
    expect(of('Manu')).toMatchObject({ bills: 20, daysPresent: 5, hoursWorked: 25.5, lateDays: 3, missingClockOuts: 2, flags: [{ kind: 'late', value: 3 }, { kind: 'clock-out', value: 2 }] })
    // Outside the dates there is nothing.
    expect((await staffScorecard(s.ctx, '2026-12-01', '2026-12-05')).every((score) => score.bills === 0 && score.flags.length === 0)).toBe(true)

    // The alerts look at the last 30 days: 6 November to 5 December.
    const alerts = await staffAlerts(s.ctx)
    expect(alerts.map((alert) => [alert.name, alert.kind, alert.level])).toEqual([['Anu Nair', 'discounts', 'high'], ['Anu Nair', 'cancelled', 'high'], ['Manu', 'late', 'medium'], ['Manu', 'clock-out', 'medium']])
    await expect(reviewStaffAlert(s.ctx, s.manager, alerts[0].key, '  ')).rejects.toThrow('Write what you found or did')
    await expect(reviewStaffAlert(s.ctx, s.manager, 'nonsense', 'x')).rejects.toThrow('This alert no longer exists.')
    await expect(reviewStaffAlert(s.ctx, s.cashier, alerts[0].key, 'x')).rejects.toThrow('Only a Manager')
    await reviewStaffAlert(s.ctx, s.manager, alerts[0].key, 'Festival offer week, discounts were approved')
    expect((await staffAlerts(s.ctx)).map((alert) => alert.kind)).toEqual(['cancelled', 'late', 'clock-out'])
    expect(await listAlertReviews(s.ctx, s.anu.id)).toMatchObject([{ name: 'Anu Nair', kind: 'discounts', note: 'Festival offer week, discounts were approved', by: 'Manu' }])
    // Looked into: hidden for 30 days. It would come back if it went on, but by then these bills are out of the 30 days.
    s.setTime(2026, 12, 19, 10)
    expect((await staffAlerts(s.ctx)).map((alert) => alert.kind)).toEqual(['cancelled'])
  })
})

describe('leaving the shop', () => {
  it('shows what is still open, then closes the login, the PIN, the roster and leave ahead in one step', async () => {
    const s = await shop()
    const morning = await saveStaffShift(s.ctx, s.manager, { name: 'Morning', start: '09:00', end: '18:00' })
    await linkLogin(s.ctx, s.manager, s.anu.id, s.cashier.id)
    await s.users.setPermissions(s.admin, s.cashier.id as string, ['returns'])
    await setClockPin(s.ctx, s.manager, s.anu.id, '4826')
    await recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'advance', amount: 500, method: 'cash' })
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-04', morning.id)
    await setRoster(s.ctx, s.manager, s.anu.id, '2026-12-20', morning.id)
    await saveLeave(s.ctx, s.manager, { employeeId: s.anu.id, fromDay: '2026-12-04', toDay: '2026-12-08', kind: 'paid' })
    await saveLeave(s.ctx, s.manager, { employeeId: s.anu.id, fromDay: '2026-12-22', toDay: '2026-12-23', kind: 'unpaid' })
    s.setTime(2026, 12, 5, 9)
    await clockWithPin(s.ctx, s.anu.id, '4826')
    s.setTime(2026, 12, 5, 13)
    const check = await leavingCheck(s.ctx, s.anu.id)
    expect(check).toMatchObject({ name: 'Anu Nair', login: { username: 'anu', role: 'Cashier' }, advanceDue: 500, leaveLeft: 7, rosterDaysAfter: 1 })
    expect(check.unpaidSalary).toEqual([{ month: '2026-11', pay: 30000 }, { month: '2026-12', pay: 28064.52 }])

    await expect(leaveJob(s.ctx, s.cashier, { employeeId: s.anu.id, leftOn: '2026-12-05' })).rejects.toThrow('Only a Manager or an Admin can do this.')
    await expect(leaveJob(s.ctx, s.manager, { employeeId: s.anu.id, leftOn: 'today' })).rejects.toThrow('Choose the last working day.')
    await expect(leaveJob(s.ctx, s.manager, { employeeId: s.anu.id, leftOn: '2026-12-06' })).rejects.toThrow('Mark someone as left on or after their last day, not before.')
    const left = await leaveJob(s.ctx, s.manager, { employeeId: s.anu.id, leftOn: '2026-12-05', reason: 'moving to Kochi' })
    expect(left).toMatchObject({ active: false, leftOn: '2026-12-05', leaveReason: 'moving to Kochi', hasPin: false, clockedInAt: null, advanceDue: 500, userId: s.cashier.id })
    await expect(s.users.signIn('anu', 'cashier-pass-1')).rejects.toThrow('This login is switched off. Ask the Admin.')
    expect((await s.users.listUsers()).find((user) => user.id === s.cashier.id)).toMatchObject({ active: false, permissions: [] })
    await expect(clockWithPin(s.ctx, s.anu.id, '4826')).rejects.toThrow('This person has no clock-in PIN. Ask a manager to set one.')
    // Today's clock-in was closed at the moment of leaving: four hours.
    expect((await listAttendance(s.ctx, '2026-12-05', '2026-12-05'))[0].minutes).toBe(240)
    // The roster after the last day is gone, the past stays. Leave is cut at the last day.
    expect(await s.ctx.db.all('SELECT day FROM staff_roster WHERE employee_id = ? AND deleted_at IS NULL', [s.anu.id])).toEqual([{ day: '2026-12-04' }])
    expect((await listLeave(s.ctx, 2026)).map((entry) => [entry.fromDay, entry.toDay])).toEqual([['2026-12-04', '2026-12-05']])
    await expect(leaveJob(s.ctx, s.manager, { employeeId: s.anu.id, leftOn: '2026-12-05' })).rejects.toThrow('Anu Nair is already marked as left.')
    // Pay stops at the last day: 5 of 31 days less the absent day… the 4th was leave, so five days.
    expect(await line(s, '2026-12', s.anu.id)).toMatchObject({ employedDays: 5, paidLeave: 2, basePay: 4838.71 })
    // They still owe the advance, and can pay it back, but get no new one.
    await expect(recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'advance', amount: 100, method: 'cash' })).rejects.toThrow('Anu Nair no longer works here.')
    await recordAdvance(s.ctx, s.manager, { employeeId: s.anu.id, kind: 'repaid', amount: 500, method: 'cash' })
    await expect(setRoster(s.ctx, s.manager, s.anu.id, '2026-12-10', 'off')).rejects.toThrow('Anu Nair no longer works here.')
    await expect(setClockPin(s.ctx, s.manager, s.anu.id, '4826')).rejects.toThrow('Anu Nair no longer works here.')

    expect(await rejoinEmployee(s.ctx, s.manager, s.anu.id)).toMatchObject({ active: true, leftOn: null, hasPin: false })
  })

  it('lets nobody mark themselves as left, and only an Admin close a Manager’s login', async () => {
    const s = await shop()
    const manu = await saveEmployee(s.ctx, s.manager, { name: 'Manu', job: 'manager' })
    const owner = await saveEmployee(s.ctx, s.manager, { name: 'Sneha', job: 'other' })
    const second: Actor = { id: await s.users.createUser(s.admin, { username: 'latha', fullName: 'Latha', password: 'manager-pass-2', role: 'Manager' }), name: 'Latha' }
    await linkLogin(s.ctx, s.admin, manu.id, s.manager.id)
    await linkLogin(s.ctx, s.admin, owner.id, s.admin.id)
    await expect(leaveJob(s.ctx, s.manager, { employeeId: manu.id, leftOn: '2026-11-01' })).rejects.toThrow('You cannot mark yourself as left. Ask another manager or an Admin.')
    await expect(leaveJob(s.ctx, second, { employeeId: manu.id, leftOn: '2026-11-01' })).rejects.toThrow('Manu has a Manager login: only an Admin can close it.')
    await expect(leaveJob(s.ctx, second, { employeeId: owner.id, leftOn: '2026-11-01' })).rejects.toThrow('Sneha has an Admin login. Switch that login off first.')
    expect((await leaveJob(s.ctx, s.admin, { employeeId: manu.id, leftOn: '2026-11-01' })).active).toBe(false)
    // Switched off, the Manager login can no longer manage staff.
    await expect(saveEmployee(s.ctx, s.manager, { name: 'New', job: 'helper' })).rejects.toThrow('Only a Manager')
  })
})
