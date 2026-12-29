import { describe, expect, it } from 'vitest'
import {
  addLedgerRow, addPromise, checkTotals, closePromise, createCategory, createCustomer, createProduct, creditRules, creditStopReason, customerBalance, customerDues, customerLedger, customerPanel, customerTiles,
  deleteCustomer, duesMonths, duesOverview, duplicateCustomers, getCustomer, localDay, mergeCustomers, noteReminder, openCashDay, openCashDaySummary, receivePayment, reversePayment, saveBill, saveCreditRules,
  saveSettings, searchActivity, setCreditLimits, setCustomerTerms, shopContext, undoWriteOff, updateCustomer, Users, writeOffDues,
  type Actor, type Ctx,
} from '../src/index'
import { addDays } from '@shop/core/customerDues'
import { freshDatabase } from './helpers'

const DAY = 86_400_000

async function shop() {
  let clock = Date.parse('2026-06-10T06:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashier: Actor = { id: await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' }), name: 'Anu' }
  const manager: Actor = { id: await users.createUser(admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' }), name: 'Manu' }
  await saveSettings(ctx, admin, { roundOff: false })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '98470 12345' })
  const days = (n: number) => { clock += n * DAY }
  const today = () => localDay(new Date(clock))
  /** A bill on credit, as saveBill writes it on the account. */
  const credit = (customerId: string, amount: number) => addLedgerRow(ctx, cashier, { customerId, amount, kind: 'credit_sale' })
  return { ctx, users, admin, cashier, manager, latha, days, today, credit }
}

/** Three bills 35 days apart and a payment; "today" is 100 days after the first bill. */
async function aged() {
  const s = await shop()
  const start = s.today()
  await s.credit(s.latha, 1000)
  s.days(35)
  await s.credit(s.latha, 600)
  s.days(35)
  await s.credit(s.latha, 500)
  s.days(10)
  const payment = await receivePayment(s.ctx, s.cashier, s.latha, { amount: 700, method: 'cash' })
  s.days(20)
  return { ...s, start, payment }
}

describe('ageing and due dates', () => {
  it('sets payments against the oldest bill first and sorts what is left by age', async () => {
    const s = await aged()
    const dues = (await customerDues(s.ctx, s.latha))!
    expect(dues.row.owes).toBe(1400)
    expect(dues.row.open.map((b) => [b.date, b.credit, b.due, b.ageDays])).toEqual([[s.start, 1000, 300, 100], [addDays(s.start, 35), 600, 600, 65], [addDays(s.start, 70), 500, 500, 30]])
    expect(dues.row.age).toMatchObject({ total: 1400, d30: 500, d60: 0, d90: 600, older: 300, noBill: 0, oldestDays: 100 })
    expect(dues.row.lastPayment).toEqual({ date: addDays(s.start, 80), amount: 700 })
  })

  it("gives each open bill a due date from the shop's days to pay", async () => {
    const s = await aged()
    const row = (await customerDues(s.ctx, s.latha))!.row
    expect(row.open.map((b) => [b.dueDate, b.overdueDays])).toEqual([[addDays(s.start, 30), 70], [addDays(s.start, 65), 35], [addDays(s.start, 100), 0]])
    expect(row.age).toMatchObject({ overdue: 900, oldestOverdueDays: 70, nextDue: addDays(s.start, 100) })
    await saveCreditRules(s.ctx, s.admin, { defaultDays: 45 })
    expect((await customerDues(s.ctx, s.latha))!.row.open.map((b) => b.overdueDays)).toEqual([55, 20, 0])
  })

  it("uses the customer's own terms: days, or a day of the following month", async () => {
    const s = await aged()
    expect(await setCustomerTerms(s.ctx, s.manager, s.latha, { creditDays: 90 })).toEqual({ creditDays: 90, payDay: null })
    let row = (await customerDues(s.ctx, s.latha))!.row
    expect(row.open.map((b) => b.overdueDays)).toEqual([10, 0, 0])
    expect(row.age.overdue).toBe(300)

    // The first bill was made on 10 June: due on 5 July.
    expect(await setCustomerTerms(s.ctx, s.manager, s.latha, { creditDays: 90, payDay: 5 })).toEqual({ creditDays: 0, payDay: 5 })
    row = (await customerDues(s.ctx, s.latha))!.row
    expect(row.open[0].dueDate).toBe(`${addDays(s.start, 30).slice(0, 7)}-05`)
    expect((await getCustomer(s.ctx, s.latha))!).toMatchObject({ creditDays: 0, payDay: 5 })

    await expect(setCustomerTerms(s.ctx, s.manager, s.latha, { payDay: 31 })).rejects.toThrow('The pay day must be between 1 and 28.')
    await expect(setCustomerTerms(s.ctx, s.manager, s.latha, { creditDays: 400 })).rejects.toThrow('Days to pay must be between 0 and 365.')
    await expect(setCustomerTerms(s.ctx, s.cashier, s.latha, { creditDays: 10 })).rejects.toThrow('Only a Manager or the owner can change payment terms.')
  })

  it('ages a balance owed from before from the day the customer was added, and uses an advance on the next bill', async () => {
    const s = await shop()
    const old = await createCustomer(s.ctx, s.admin, { name: 'Rajan', openingBalance: 800 })
    s.days(40)
    let row = (await customerDues(s.ctx, old))!.row
    expect(row.open).toHaveLength(1)
    expect(row.open[0]).toMatchObject({ invoiceId: null, kind: 'opening', due: 800, ageDays: 40 })
    expect(row.age.d60).toBe(800)

    await receivePayment(s.ctx, s.cashier, old, { amount: 1000, method: 'upi' })
    expect((await customerDues(s.ctx, old))!.row).toMatchObject({ owes: 0, open: [] })
    s.days(5)
    await s.credit(old, 500)
    row = (await customerDues(s.ctx, old))!.row
    expect(row.open.map((b) => b.due)).toEqual([300])
    expect(row.owes).toBe(300)
  })

  it('reads a real bill on credit with its number', async () => {
    const s = await shop()
    const dresses = await createCategory(s.ctx, s.admin, { name: 'Dresses' })
    const kurti = await createProduct(s.ctx, s.admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, openingStock: 5, barcode: 'K1' })
    const bill = await saveBill(s.ctx, s.cashier, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    s.days(3)
    const row = (await customerDues(s.ctx, s.latha))!.row
    expect(row.open).toEqual([expect.objectContaining({ invoiceId: bill.id, number: bill.number, kind: 'credit_sale', credit: 900, due: 900, ageDays: 3, overdueDays: 0 })])
    const panel = await customerPanel(s.ctx, s.latha)
    expect(panel).toMatchObject({ bills: 1, bought: 900, averageBill: 900, daysSinceLastBill: 3 })
    expect(panel.months).toEqual([{ month: bill.billDate.slice(0, 7), bills: 1, total: 900 }])
    expect(await customerDues(s.ctx, 'no-such-customer')).toBeNull()
  })
})

describe('a payment entered by mistake', () => {
  it('is taken back by a Manager with an opposite row, never by deleting', async () => {
    const s = await aged()
    await expect(reversePayment(s.ctx, s.cashier, s.payment.id, 'Wrong customer')).rejects.toThrow('Only a Manager or the owner can remove a payment.')
    await expect(reversePayment(s.ctx, s.manager, s.payment.id, '  ')).rejects.toThrow('Write the reason.')
    expect(await reversePayment(s.ctx, s.manager, s.payment.id, 'Wrong customer')).toBe(2100)
    expect(await customerBalance(s.ctx, s.latha)).toBe(2100)

    const ledger = await customerLedger(s.ctx, s.latha)
    expect(ledger).toHaveLength(5)
    expect(ledger[0]).toMatchObject({ kind: 'payment', amount: 700, method: 'cash', note: 'Wrong customer', balance: 2100 })
    expect(ledger.find((row) => row.id === s.payment.id)).toMatchObject({ kind: 'payment', amount: -700 })
    expect(await s.ctx.db.get('SELECT COUNT(*) AS n FROM customer_ledger WHERE deleted_at IS NOT NULL')).toEqual({ n: 0 })
    expect(await checkTotals(s.ctx.db)).toEqual([])

    // The debt has the age it had before the mistake: the first bill is whole again, 100 days old.
    const dues = (await customerDues(s.ctx, s.latha))!
    expect(dues.row.open.map((b) => [b.due, b.ageDays])).toEqual([[1000, 100], [600, 65], [500, 30]])
    expect(dues.row.age).toMatchObject({ total: 2100, older: 1000, d90: 600, d30: 500 })
    expect(dues.row.lastPayment).toBeNull()
    expect(dues.undone).toEqual({ [s.payment.id]: 'undone', [ledger[0].id]: 'undo' })

    await expect(reversePayment(s.ctx, s.manager, s.payment.id, 'Again')).rejects.toThrow('This payment is already cancelled.')
    await expect(reversePayment(s.ctx, s.manager, ledger[0].id, 'The opposite row')).rejects.toThrow('This payment no longer exists.')
    await expect(reversePayment(s.ctx, s.manager, ledger[4].id, 'A bill, not a payment')).rejects.toThrow('This payment no longer exists.')
    const log = await searchActivity(s.ctx, { area: 'customer:payment_removed' })
    expect(log[0]).toMatchObject({ important: true, userName: 'Manu' })
  })

  it("takes the cash back out of today's register", async () => {
    const s = await shop()
    await s.credit(s.latha, 500)
    await openCashDay(s.ctx, s.admin, { openingCash: 1000 })
    const cash = await receivePayment(s.ctx, s.cashier, s.latha, { amount: 300, method: 'cash' })
    const upi = await receivePayment(s.ctx, s.cashier, s.latha, { amount: 100, method: 'upi', reference: 'UTR9' })
    expect(await openCashDaySummary(s.ctx)).toMatchObject({ dueCollectedCash: 300, collectedByMethod: { upi: 100 }, expectedCash: 1300 })
    await reversePayment(s.ctx, s.admin, cash.id, 'Typed twice')
    expect(await openCashDaySummary(s.ctx)).toMatchObject({ dueCollectedCash: 0, expectedCash: 1000 })
    await reversePayment(s.ctx, s.admin, upi.id, 'Typed twice')
    expect((await openCashDaySummary(s.ctx))!.collectedByMethod.upi ?? 0).toBe(0)
    expect(await customerBalance(s.ctx, s.latha)).toBe(500)
  })

  it('leaves the customer owing when the mistaken payment had made an advance', async () => {
    const s = await shop()
    const paid = await receivePayment(s.ctx, s.cashier, s.latha, { amount: 400, method: 'cash' })
    expect(await customerBalance(s.ctx, s.latha)).toBe(-400)
    await s.credit(s.latha, 250)
    expect((await customerDues(s.ctx, s.latha))!.row.open).toEqual([])
    expect(await reversePayment(s.ctx, s.manager, paid.id, 'Not hers')).toBe(250)
    expect((await customerDues(s.ctx, s.latha))!.row.open.map((b) => b.due)).toEqual([250])
  })
})

describe('undoing a write-off', () => {
  it('is for the owner only and gives the debt its age back', async () => {
    const s = await aged()
    expect(await writeOffDues(s.ctx, s.manager, s.latha, 300, 'Moved away')).toBe(1100)
    const row = (await customerLedger(s.ctx, s.latha))[0]
    expect(row).toMatchObject({ kind: 'write_off', amount: -300 })
    expect((await customerDues(s.ctx, s.latha))!.row.open.map((b) => b.due)).toEqual([600, 500])

    await expect(undoWriteOff(s.ctx, s.manager, row.id, 'Came back')).rejects.toThrow('Only the owner can undo a write-off.')
    expect(await undoWriteOff(s.ctx, s.admin, row.id, 'Came back')).toBe(1400)
    expect((await customerLedger(s.ctx, s.latha))[0]).toMatchObject({ kind: 'write_off_undone', amount: 300, note: 'Came back', balance: 1400 })
    expect((await customerDues(s.ctx, s.latha))!.row.open.map((b) => [b.due, b.ageDays])).toEqual([[300, 100], [600, 65], [500, 30]])
    await expect(undoWriteOff(s.ctx, s.admin, row.id)).rejects.toThrow('This write-off is already undone.')
    await expect(undoWriteOff(s.ctx, s.admin, s.payment.id)).rejects.toThrow('This write-off no longer exists.')
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })
})

describe('credit rules', () => {
  it('start from the usual values and are saved by a Manager or the owner', async () => {
    const s = await shop()
    expect(await creditRules(s.ctx)).toEqual({ defaultDays: 30, blockDays: 0, reminderGapDays: 7 })
    await expect(saveCreditRules(s.ctx, s.cashier, { blockDays: 5 })).rejects.toThrow('Only a Manager or the owner can change the credit rules.')
    expect(await saveCreditRules(s.ctx, s.manager, { blockDays: 15 })).toEqual({ defaultDays: 30, blockDays: 15, reminderGapDays: 7 })
    expect(await saveCreditRules(s.ctx, s.admin, { defaultDays: 21, reminderGapDays: 3 })).toEqual({ defaultDays: 21, blockDays: 15, reminderGapDays: 3 })
    expect(await creditRules(s.ctx)).toEqual({ defaultDays: 21, blockDays: 15, reminderGapDays: 3 })
    expect(await s.ctx.db.get('SELECT COUNT(*) AS n FROM credit_rules')).toEqual({ n: 1 })
    await expect(saveCreditRules(s.ctx, s.admin, { defaultDays: 0 })).rejects.toThrow('Days to pay must be between 1 and 365.')
    await expect(saveCreditRules(s.ctx, s.admin, { blockDays: -1 })).rejects.toThrow('Days late before credit is stopped must be between 0 and 365.')
    await expect(saveCreditRules(s.ctx, s.admin, { reminderGapDays: 61 })).rejects.toThrow('Days between reminders must be between 0 and 60.')
    await expect(saveCreditRules(s.ctx, s.admin, { defaultDays: 2.5 })).rejects.toThrow('Days to pay must be between 1 and 365.')
  })

  it('stop new credit only when the oldest bill is later than the shop allows', async () => {
    const s = await aged()
    const reason = 'This customer has an old bill that is long overdue. Collect it before giving more on credit.'
    // The rule is off until the shop sets the days.
    expect(await creditStopReason(s.ctx, s.latha)).toBeNull()
    await saveCreditRules(s.ctx, s.admin, { blockDays: 70 })
    // 70 days late is not yet more than 70.
    expect(await creditStopReason(s.ctx, s.latha)).toBeNull()
    await saveCreditRules(s.ctx, s.admin, { blockDays: 69 })
    expect(await creditStopReason(s.ctx, s.latha)).toBe(reason)
    expect((await duesOverview(s.ctx, { filter: 'stopped' })).rows.map((r) => r.name)).toEqual(['Latha'])

    // Paying the oldest bill leaves the next one 35 days late: credit is open again.
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 300, method: 'cash' })
    expect(await creditStopReason(s.ctx, s.latha)).toBeNull()
    await saveCreditRules(s.ctx, s.admin, { blockDays: 30 })
    expect(await creditStopReason(s.ctx, s.latha)).toBe(reason)
    // Their own longer terms lift it; a customer who owes nothing, or is unknown, is never stopped.
    await setCustomerTerms(s.ctx, s.admin, s.latha, { creditDays: 60 })
    expect(await creditStopReason(s.ctx, s.latha)).toBeNull()
    expect(await creditStopReason(s.ctx, await createCustomer(s.ctx, s.admin, { name: 'New' }))).toBeNull()
    expect(await creditStopReason(s.ctx, 'no-such-customer')).toBeNull()
  })
})

describe('promises to pay', () => {
  it('are followed up on their day, kept when paid, and replaced by a newer one', async () => {
    const s = await aged()
    const today = s.today()
    await expect(addPromise(s.ctx, s.cashier, s.latha, { amount: 2000, promiseDate: today })).rejects.toThrow('Latha owes only ₹1400.00.')
    await expect(addPromise(s.ctx, s.cashier, s.latha, { amount: 100, promiseDate: addDays(today, -1) })).rejects.toThrow('The day cannot be in the past.')
    await expect(addPromise(s.ctx, s.cashier, s.latha, { amount: 100, promiseDate: 'tomorrow' })).rejects.toThrow('Choose the day.')
    await expect(addPromise(s.ctx, s.cashier, s.latha, { amount: 100, promiseDate: addDays(today, 400) })).rejects.toThrow('The day can be at most one year from today.')

    const first = await addPromise(s.ctx, s.cashier, s.latha, { amount: 500, promiseDate: addDays(today, 3), note: '  after   salary ' })
    let dues = (await customerDues(s.ctx, s.latha))!
    expect(dues.row.promise).toMatchObject({ id: first, amount: 500, promiseDate: addDays(today, 3), note: 'after salary', state: 'open', by: 'Anu' })
    expect((await duesOverview(s.ctx, { filter: 'followUp' })).rows).toEqual([])
    expect((await duesOverview(s.ctx, { filter: 'promised' })).rows.map((r) => r.name)).toEqual(['Latha'])

    s.days(3)
    expect((await customerDues(s.ctx, s.latha))!.row.promise!.state).toBe('today')
    s.days(1)
    expect((await customerDues(s.ctx, s.latha))!.row.promise!.state).toBe('missed')
    const overview = await duesOverview(s.ctx, { filter: 'followUp' })
    expect(overview.rows.map((r) => r.name)).toEqual(['Latha'])
    expect(overview.totals.followUps).toBe(1)

    // A new promise takes the place of the missed one.
    const second = await addPromise(s.ctx, s.cashier, s.latha, { promiseDate: addDays(s.today(), 2) })
    dues = (await customerDues(s.ctx, s.latha))!
    expect(dues.promises.map((p) => [p.id, p.status])).toEqual([[second, 'open'], [first, 'replaced']])
    expect(dues.row.promise).toMatchObject({ id: second, amount: 0, state: 'open' })
    // A bill 70 days past its due date is risky whatever was promised.
    expect(dues.row.rating).toBe('risky')

    await closePromise(s.ctx, s.cashier, second)
    expect((await customerDues(s.ctx, s.latha))!.row.promise).toBeNull()
    await expect(closePromise(s.ctx, s.cashier, second)).rejects.toThrow('This promise is already closed.')
    await expect(closePromise(s.ctx, s.cashier, 'nothing')).rejects.toThrow('This promise no longer exists.')

    // Money paid earlier the same day does not count towards a promise written after it.
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 450, method: 'cash' })
    const third = await addPromise(s.ctx, s.cashier, s.latha, { amount: 400, promiseDate: addDays(s.today(), 1) })
    expect((await customerDues(s.ctx, s.latha))!.row.promise).toMatchObject({ state: 'open' })
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 400, method: 'cash' })
    expect((await customerDues(s.ctx, s.latha))!.row.promise).toMatchObject({ id: third, state: 'kept' })
    expect((await duesOverview(s.ctx)).totals.followUps).toBe(0)

    const clear = await createCustomer(s.ctx, s.admin, { name: 'Clear' })
    await expect(addPromise(s.ctx, s.cashier, clear, { promiseDate: s.today() })).rejects.toThrow('Clear does not owe anything now.')
  })
})

describe('payer tag and suggested limit', () => {
  it('calls a customer Good, Slow or Risky from how they pay', async () => {
    const s = await shop()
    const good = await createCustomer(s.ctx, s.admin, { name: 'Good payer' })
    const slow = await createCustomer(s.ctx, s.admin, { name: 'Slow payer' })
    const risky = await createCustomer(s.ctx, s.admin, { name: 'Risky payer' })
    const never = await createCustomer(s.ctx, s.admin, { name: 'Cash only' })
    for (const id of [good, slow, risky]) await s.credit(id, 1000)
    s.days(10)
    await receivePayment(s.ctx, s.cashier, good, { amount: 1000, method: 'cash' })
    s.days(35)
    await receivePayment(s.ctx, s.cashier, slow, { amount: 1000, method: 'cash' })
    s.days(60)
    const tag = async (id: string) => (await customerDues(s.ctx, id))!.row
    expect(await tag(good)).toMatchObject({ rating: 'good', avgDaysToPay: 10, owes: 0 })
    expect(await tag(slow)).toMatchObject({ rating: 'slow', avgDaysToPay: 45 })
    // 105 days old, 75 days past the due date.
    expect(await tag(risky)).toMatchObject({ rating: 'risky', avgDaysToPay: null })
    expect(await tag(never)).toMatchObject({ rating: null, suggestedLimit: null })
  })

  it('suggests a limit from what they buy in a month', async () => {
    const s = await shop()
    const dresses = await createCategory(s.ctx, s.admin, { name: 'Dresses' })
    const saree = await createProduct(s.ctx, s.admin, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, openingStock: 50, barcode: 'S1' })
    // ₹12,000 in six months is ₹2,000 a month; a good payer gets one and a half times that.
    await saveBill(s.ctx, s.cashier, { lines: [{ productId: saree, quantity: 10, unitPrice: 1200 }], paymentMethod: 'credit', customerId: s.latha })
    s.days(5)
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 12000, method: 'upi' })
    expect((await customerDues(s.ctx, s.latha))!.row).toMatchObject({ rating: 'good', suggestedLimit: 3000 })
  })
})

describe('money to collect', () => {
  it('adds up everyone who owes, and filters, searches and sorts the rows', async () => {
    const s = await aged()
    const binu = await createCustomer(s.ctx, s.admin, { name: 'Binu', phone: '9000011111', area: 'Market Road', creditLimit: 100 })
    const paidUp = await createCustomer(s.ctx, s.admin, { name: 'Paid up' })
    await s.credit(binu, 250.5)
    await s.credit(paidUp, 90)
    await receivePayment(s.ctx, s.cashier, paidUp, { amount: 90, method: 'cash' })

    const all = await duesOverview(s.ctx)
    expect(all.rows.map((r) => [r.name, r.owes])).toEqual([['Latha', 1400], ['Binu', 250.5]])
    expect(all.totals).toMatchObject({ customers: 2, total: 1650.5, d30: 750.5, d60: 0, d90: 600, older: 300, overdue: 900, oldestDays: 100, oldestOverdueDays: 70, overLimit: 1, stopped: 0, followUps: 0 })
    expect(all.totals.d30 + all.totals.d60 + all.totals.d90 + all.totals.older + all.totals.noBill).toBe(all.totals.total)

    expect((await duesOverview(s.ctx, { sort: 'name' })).rows.map((r) => r.name)).toEqual(['Binu', 'Latha'])
    expect((await duesOverview(s.ctx, { sort: 'oldest' })).rows.map((r) => r.name)).toEqual(['Latha', 'Binu'])
    expect((await duesOverview(s.ctx, { filter: 'overdue' })).rows.map((r) => r.name)).toEqual(['Latha'])
    const over = await duesOverview(s.ctx, { filter: 'overLimit' })
    expect(over.rows.map((r) => [r.name, r.overLimitBy])).toEqual([['Binu', 150.5]])
    expect(over.totals.customers).toBe(2)
    expect((await duesOverview(s.ctx, { search: 'market' })).rows.map((r) => r.name)).toEqual(['Binu'])
    expect((await duesOverview(s.ctx, { search: '98470' })).rows.map((r) => r.name)).toEqual(['Latha'])
    expect((await duesOverview(s.ctx, { search: 'zzz' })).rows).toEqual([])
  })

  it('offers a firmer reminder after each one sent, and not again too soon', async () => {
    const s = await aged()
    let row = (await customerDues(s.ctx, s.latha))!.row
    // 70 days late: the first reminder is already firm.
    expect(row).toMatchObject({ lastReminder: null, nextReminder: 'firm', remindNow: true })
    await noteReminder(s.ctx, s.cashier, s.latha, 'firm', 'ml')
    row = (await customerDues(s.ctx, s.latha))!.row
    expect(row).toMatchObject({ lastReminder: { date: s.today(), level: 'firm' }, nextReminder: 'final', remindNow: false })
    s.days(7)
    expect((await customerDues(s.ctx, s.latha))!.row.remindNow).toBe(true)
    expect(await s.ctx.db.get('SELECT level, language, owed_paise FROM customer_reminders')).toEqual({ level: 'firm', language: 'ml', owed_paise: 140000 })
  })

  it('shows month by month what was given on credit, collected and written off', async () => {
    const s = await aged()
    await writeOffDues(s.ctx, s.manager, s.latha, 200, 'Old')
    const months = await duesMonths(s.ctx, 5)
    expect(months.map((m) => m.month)).toEqual(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09'])
    // Bills on 10 June, 15 July and 19 August; ₹700 paid on 29 August; ₹200 written off on 18 September.
    expect(months.map((m) => [m.given, m.collected, m.writtenOff])).toEqual([[0, 0, 0], [1000, 0, 0], [600, 0, 0], [500, 700, 0], [0, 0, 200]])

    // A payment taken back and a write-off undone come off the month in which that was done.
    s.days(20)
    await reversePayment(s.ctx, s.manager, s.payment.id, 'Mistake')
    await undoWriteOff(s.ctx, s.admin, (await customerLedger(s.ctx, s.latha))[1].id)
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 50, method: 'cash' })
    const later = await duesMonths(s.ctx, 3)
    expect(later.map((m) => [m.month, m.collected, m.writtenOff])).toEqual([['2026-08', 700, 0], ['2026-09', 0, 200], ['2026-10', -650, -200]])
  })
})

describe('tiles', () => {
  it('count who owes, who is over the limit, birthdays this week and who has not come for 60 days', async () => {
    const s = await shop()
    const dresses = await createCategory(s.ctx, s.admin, { name: 'Dresses' })
    const kurti = await createProduct(s.ctx, s.admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, openingStock: 50, barcode: 'K1' })
    const soon = addDays(s.today(), 3).slice(5)
    const far = addDays(s.today(), 30).slice(5)
    await updateCustomer(s.ctx, s.admin, s.latha, { birthday: soon, anniversary: far, creditLimit: 500 })
    const binu = await createCustomer(s.ctx, s.admin, { name: 'Binu', anniversary: `1990-${addDays(s.today(), 1).slice(5)}` })
    await saveBill(s.ctx, s.admin, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    await saveBill(s.ctx, s.cashier, { lines: [{ productId: kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash', customerId: binu })

    let tiles = await customerTiles(s.ctx)
    expect(tiles.owing).toEqual({ count: 1, amount: 900 })
    expect(tiles.overLimit).toEqual([{ id: s.latha, name: 'Latha', phone: '9847012345', balance: 900, creditLimit: 500, overBy: 400 }])
    expect(tiles.specialDays.map((d) => [d.name, d.kind, d.days])).toEqual([['Binu', 'anniversary', 1], ['Latha', 'birthday', 3]])
    expect(tiles.notSeen).toEqual([])

    s.days(61)
    await saveBill(s.ctx, s.cashier, { lines: [{ productId: kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash', customerId: binu })
    tiles = await customerTiles(s.ctx)
    expect(tiles.notSeen.map((c) => [c.name, c.days, c.balance])).toEqual([['Latha', 61, 900]])
    expect(tiles.specialDays).toEqual([])
  })
})

describe('several customers at once', () => {
  it('sets one credit limit for the ticked customers', async () => {
    const s = await shop()
    const binu = await createCustomer(s.ctx, s.admin, { name: 'Binu' })
    await expect(setCreditLimits(s.ctx, s.cashier, [s.latha, binu], 3000)).rejects.toThrow('Only a Manager or the owner can change credit limits.')
    await expect(setCreditLimits(s.ctx, s.manager, [], 3000)).rejects.toThrow('Tick at least one customer.')
    await expect(setCreditLimits(s.ctx, s.manager, [binu], -5)).rejects.toThrow('The credit limit cannot be below zero.')
    expect(await setCreditLimits(s.ctx, s.manager, [s.latha, binu, binu, 'gone'], 3000)).toBe(2)
    expect((await getCustomer(s.ctx, s.latha))!.creditLimit).toBe(3000)
    expect((await getCustomer(s.ctx, binu))!.creditLimit).toBe(3000)
  })

  it('finds records that look like the same person', async () => {
    const s = await shop()
    const twin = await createCustomer(s.ctx, s.admin, { name: 'latha ', area: 'Town' })
    await createCustomer(s.ctx, s.admin, { name: 'Someone else' })
    const groups = await duplicateCustomers(s.ctx)
    expect(groups).toHaveLength(1)
    expect(groups[0].same).toBe('name')
    expect(groups[0].customers.map((c) => c.id).sort()).toEqual([s.latha, twin].sort())
  })

  it('merges duplicates: the kept customer owes the sum and every debt keeps its date', async () => {
    const s = await aged()
    const dresses = await createCategory(s.ctx, s.admin, { name: 'Dresses' })
    const kurti = await createProduct(s.ctx, s.admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, openingStock: 50, barcode: 'K1' })
    const twin = await createCustomer(s.ctx, s.admin, { name: 'Latha K', area: 'Town', creditLimit: 5000, notes: 'Pays monthly', openingBalance: 200 })
    const third = await createCustomer(s.ctx, s.admin, { name: 'Latha Kumari', email: 'latha@example.com' })
    await openCashDay(s.ctx, s.admin, { openingCash: 0 })
    const bill = await saveBill(s.ctx, s.cashier, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'credit', customerId: twin })
    const mistake = await receivePayment(s.ctx, s.cashier, twin, { amount: 150, method: 'cash' })
    await reversePayment(s.ctx, s.manager, mistake.id, 'Wrong entry')
    await receivePayment(s.ctx, s.cashier, twin, { amount: 100, method: 'cash' })
    await receivePayment(s.ctx, s.cashier, third, { amount: 60, method: 'upi' })
    const promise = await addPromise(s.ctx, s.cashier, twin, { amount: 300, promiseDate: s.today() })
    expect(await customerBalance(s.ctx, s.latha)).toBe(1400)
    expect(await customerBalance(s.ctx, twin)).toBe(1000)
    expect(await customerBalance(s.ctx, third)).toBe(-60)
    const registerBefore = await openCashDaySummary(s.ctx)

    await expect(mergeCustomers(s.ctx, s.manager, s.latha, [twin])).rejects.toThrow('Only the owner can merge customers.')
    await expect(mergeCustomers(s.ctx, s.admin, s.latha, [])).rejects.toThrow('Choose at least two customers to merge.')
    await expect(mergeCustomers(s.ctx, s.admin, s.latha, [twin, s.latha])).rejects.toThrow('The kept customer is also in the list to merge.')
    await expect(mergeCustomers(s.ctx, s.admin, 'gone', [twin])).rejects.toThrow('Choose the customer to keep.')
    await expect(mergeCustomers(s.ctx, s.admin, s.latha, ['gone'])).rejects.toThrow('This customer no longer exists.')

    // 1400 + 1000 − 60 advance.
    expect(await mergeCustomers(s.ctx, s.admin, s.latha, [twin, third])).toBe(2340)
    expect(await customerBalance(s.ctx, s.latha)).toBe(2340)
    expect(await customerBalance(s.ctx, twin)).toBe(0)
    expect(await customerBalance(s.ctx, third)).toBe(0)
    expect(await checkTotals(s.ctx.db)).toEqual([])
    expect(await getCustomer(s.ctx, twin)).toBeNull()
    expect(await getCustomer(s.ctx, third)).toBeNull()
    expect(await getCustomer(s.ctx, s.latha)).toMatchObject({ name: 'Latha', phone: '9847012345', area: 'Town', email: 'latha@example.com', creditLimit: 5000, notes: 'Pays monthly', balance: 2340 })

    // The account reads as one: its last row ends on the balance, and nothing was removed for good.
    const ledger = await customerLedger(s.ctx, s.latha)
    expect(ledger).toHaveLength(10)
    expect(ledger[0].balance).toBe(2340)
    expect(ledger.find((row) => row.invoiceId === bill.id)).toMatchObject({ kind: 'credit_sale', amount: 900, invoiceNumber: bill.number })
    expect(await s.ctx.db.get('SELECT COUNT(*) AS n, SUM(amount_paise) AS sum FROM customer_ledger WHERE customer_id IN (?, ?) AND deleted_at IS NULL', [twin, third])).toEqual({ n: 0, sum: null })
    expect(await s.ctx.db.get('SELECT customer_id FROM invoices WHERE id = ?', [bill.id])).toEqual({ customer_id: s.latha })

    // Oldest first still: the ₹700, ₹100 and ₹60 paid cleared ₹860 of the first bill; the mistaken ₹150 counts for nothing.
    const dues = (await customerDues(s.ctx, s.latha))!
    expect(dues.row.open.map((b) => [b.due, b.ageDays, b.kind])).toEqual([[140, 100, 'credit_sale'], [600, 65, 'credit_sale'], [500, 30, 'credit_sale'], [200, 0, 'opening'], [900, 0, 'credit_sale']])
    expect(dues.row.age.total).toBe(2340)
    expect(Object.values(dues.undone).sort()).toEqual(['undo', 'undone'])
    expect(dues.row.promise).toMatchObject({ id: promise, amount: 300 })
    // The register day still counts the same cash.
    expect(await openCashDaySummary(s.ctx)).toMatchObject({ dueCollectedCash: registerBefore!.dueCollectedCash, collectedByMethod: registerBefore!.collectedByMethod, expectedCash: registerBefore!.expectedCash })
    expect((await searchActivity(s.ctx, { area: 'customer:merge' }))[0]).toMatchObject({ important: true })
  })

  it('does not let a customer who owes be removed', async () => {
    const s = await aged()
    await expect(deleteCustomer(s.ctx, s.admin, s.latha)).rejects.toThrow('Latha still owes money. Collect or write it off first.')
  })
})
