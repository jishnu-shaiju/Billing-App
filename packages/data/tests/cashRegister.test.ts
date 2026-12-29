import { describe, expect, it } from 'vitest'
import {
  addCashMovement, addExpense, cancelBill, cancelCashMovement, cashCloseReminder, cashDaySummary, cashDifferenceNeedsApproval, cashMovementReport, closeCashDay, createCategory, createCustomer, createProduct,
  createReturnWithoutBill, createSalesReturn, createSupplier, paySupplier,
  drawerOverLimit, getCashDay, getOpenCashDay, listCashDays, openCashDay, openCashDaySummary, openingSuggestion, receivePayment, refundAdvance, saveBill, saveSettings, searchActivity, shopContext, Users,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

async function shop() {
  // Local time, so the tests mean the same day wherever they run.
  let clock = new Date(2026, 11, 29, 10, 0, 0).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const managerId = await users.createUser(admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' })
  const cashier: Actor = { id: cashierId, name: 'Anu' }
  await saveSettings(ctx, admin, { roundOff: false })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti Blue M', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, openingStock: 50, barcode: 'K1' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '98470 12345', creditLimit: 5000 })
  const sell = (quantity: number, rest: Record<string, unknown> = {}) => saveBill(ctx, cashier, { lines: [{ productId: kurti, quantity, unitPrice: 450 }], paymentMethod: 'cash', ...rest } as Parameters<typeof saveBill>[2])
  return { ctx, users, admin, cashier, managerId, kurti, latha, sell, wait: (ms: number) => { clock += ms } }
}
const HOUR = 3_600_000

describe('opening the day', () => {
  it('opens with a typed amount, and refuses a second open day on the phone', async () => {
    const s = await shop()
    expect(await getOpenCashDay(s.ctx)).toBeNull()
    const day = await openCashDay(s.ctx, s.cashier, { openingCash: 1500, note: 'Change from the bank inside' })
    expect(day).toMatchObject({ status: 'open', openingCash: 1500, openingExpected: null, openingCounts: null, openedBy: 'Anu', notes: 'Change from the bank inside', closedAt: null, difference: null })
    expect((await getOpenCashDay(s.ctx))?.id).toBe(day.id)
    await expect(openCashDay(s.ctx, s.admin, { openingCash: 10 })).rejects.toThrow('The day is already open on this phone. Close it before opening a new one.')
    expect((await searchActivity(s.ctx, { area: 'cash:open' })).length).toBe(1)
  })

  it('takes the total of the notes counted, and drops counts that make no sense', async () => {
    const s = await shop()
    const day = await openCashDay(s.ctx, s.cashier, { openingCash: 1, counts: { 500: 2, 100: 3, 10: 5, 7: 4, 20: -1, 50: 1.5 } })
    expect(day.openingCash).toBe(1350)
    expect(day.openingCounts).toEqual({ 500: 2, 100: 3, 10: 5 })
  })

  it('refuses an amount that is not money, and allows an empty drawer', async () => {
    const s = await shop()
    await expect(openCashDay(s.ctx, s.cashier, {})).rejects.toThrow('Enter the cash in the drawer.')
    await expect(openCashDay(s.ctx, s.cashier, { openingCash: -5 })).rejects.toThrow('Enter the cash in the drawer.')
    await expect(openCashDay(s.ctx, s.cashier, { openingCash: Number.NaN })).rejects.toThrow('Enter the cash in the drawer.')
    expect((await openCashDay(s.ctx, s.cashier, { openingCash: 0 })).openingCash).toBe(0)
  })

  it('records what the day before left, and marks the log when the drawer does not hold it', async () => {
    const s = await shop()
    expect(await openingSuggestion(s.ctx)).toBeNull()
    await openCashDay(s.ctx, s.admin, { openingCash: 1000 })
    await closeCashDay(s.ctx, s.admin, { countedCash: 1000, floatLeft: 400, restTo: 'owner' })
    expect(await openingSuggestion(s.ctx)).toMatchObject({ left: 400, closedBy: 'Sneha' })
    const next = await openCashDay(s.ctx, s.cashier, { openingCash: 350 })
    expect(next).toMatchObject({ openingCash: 350, openingExpected: 400 })
    const log = await searchActivity(s.ctx, { area: 'cash:open' })
    expect(log[0]).toMatchObject({ important: true, details: { openingCash: 350, expected: 400 } })
    expect(log[1].important).toBe(false)
    // Without a float, everything counted stays in the drawer.
    await closeCashDay(s.ctx, s.admin, { countedCash: 350 })
    expect((await openingSuggestion(s.ctx))?.left).toBe(350)
  })
})

describe('cash in and cash out', () => {
  it('needs an open day, a kind, a reason and an amount', async () => {
    const s = await shop()
    await expect(addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: 100, reason: 'Change from bank' })).rejects.toThrow('Open the day before recording cash in or out.')
    await openCashDay(s.ctx, s.cashier, { openingCash: 500 })
    await expect(addCashMovement(s.ctx, s.cashier, { kind: 'sideways' as 'in', amount: 100, reason: 'x' })).rejects.toThrow('Choose cash in or cash out.')
    await expect(addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: 100, reason: '  ' })).rejects.toThrow('Write the reason.')
    await expect(addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: 100, reason: 'x'.repeat(201) })).rejects.toThrow('Keep the reason under 200 characters.')
    await expect(addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: 0, reason: 'Change' })).rejects.toThrow('Enter the amount.')
    await expect(addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: -4, reason: 'Change' })).rejects.toThrow('Enter the amount.')
    expect((await openCashDaySummary(s.ctx))?.movements).toEqual([])
  })

  it('adds to and takes from the expected cash, with a safe drop on its own line', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 500 })
    const added = await addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: 2000, reason: 'Change from bank', note: 'Tens and twenties' })
    expect(added).toMatchObject({ kind: 'in', amount: 2000, reason: 'Change from bank', note: 'Tens and twenties', createdBy: 'Anu', cancelledAt: null, expenseId: null })
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 120.5, reason: 'Taken by owner' })
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 1000, reason: ' safe DROP ' })
    const summary = await openCashDaySummary(s.ctx)
    expect(summary).toMatchObject({ cashIn: 2000, cashOut: 120.5, safeDrops: 1000, expensesCash: 0, expectedCash: 1379.5 })
    expect(summary?.movements.map((m) => [m.kind, m.amount])).toEqual([['in', 2000], ['out', 120.5], ['out', 1000]])
    const log = await searchActivity(s.ctx, { area: 'cash:' })
    expect(log.filter((entry) => entry.action === 'cash:out').every((entry) => entry.important)).toBe(true)
  })

  it('does not let more cash out than the drawer should hold', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 300 })
    await expect(addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 300.01, reason: 'Transport' })).rejects.toThrow('Only ₹300.00 should be in the drawer.')
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 300, reason: 'Transport' })
    expect((await openCashDaySummary(s.ctx))?.expectedCash).toBe(0)
  })

  it('cancels an entry with a reason: it stays in the list and leaves the sums', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 500 })
    const wrong = await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 400, reason: 'Transport' })
    await expect(cancelCashMovement(s.ctx, s.cashier, wrong.id, 'Typed 400 for 40')).rejects.toThrow("Cancelling a cash entry needs a Manager's approval.")
    await expect(cancelCashMovement(s.ctx, s.admin, wrong.id, ' ')).rejects.toThrow('Write the reason.')
    await expect(cancelCashMovement(s.ctx, s.admin, 'no-such-id', 'x')).rejects.toThrow('This entry no longer exists.')
    // A Cashier with a Manager's approval.
    await cancelCashMovement(s.ctx, s.cashier, wrong.id, 'Typed 400 for 40', s.managerId)
    const summary = await openCashDaySummary(s.ctx)
    expect(summary).toMatchObject({ cashOut: 0, expectedCash: 500 })
    expect(summary?.movements[0]).toMatchObject({ id: wrong.id, cancelledBy: 'Anu', cancelReason: 'Typed 400 for 40' })
    expect(summary?.movements[0].cancelledAt).toBeTruthy()
    await expect(cancelCashMovement(s.ctx, s.admin, wrong.id, 'again')).rejects.toThrow('This entry is already cancelled.')
    expect((await searchActivity(s.ctx, { area: 'cash:cancel_entry' }))[0]).toMatchObject({ important: true, details: { amount: 400, why: 'Typed 400 for 40', approvedById: s.managerId } })
  })

  it('does not cancel a cash in whose money is already spent, nor an entry of a closed day', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 0 })
    const added = await addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: 500, reason: 'Added by owner' })
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 200, reason: 'Transport' })
    await expect(cancelCashMovement(s.ctx, s.admin, added.id, 'Wrong')).rejects.toThrow('Cancelling this would leave less than nothing in the drawer.')
    await closeCashDay(s.ctx, s.admin, { countedCash: 300 })
    await expect(cancelCashMovement(s.ctx, s.admin, added.id, 'Wrong')).rejects.toThrow('Only entries of the open day can be cancelled. Past days stay as they were closed.')
  })

  it('adds up cash in and out by reason for a report', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 50, reason: 'Transport' })
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 70, reason: 'transport ' })
    const wrong = await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 500, reason: 'Transport' })
    await cancelCashMovement(s.ctx, s.admin, wrong.id, 'Mistake')
    await addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: 300, reason: 'Added by owner' })
    expect(await cashMovementReport(s.ctx, '2026-12-29', '2026-12-29')).toEqual([{ kind: 'in', reason: 'Added by owner', entries: 1, total: 300 }, { kind: 'out', reason: 'Transport', entries: 2, total: 120 }])
    expect(await cashMovementReport(s.ctx, '2026-12-30', '2026-12-31')).toEqual([])
    expect(await cashMovementReport(s.ctx, 'nonsense', '2026-12-31')).toEqual([])
  })
})

describe("the day's figures", () => {
  it('works out the day from its rows', async () => {
    const s = await shop()
    // A bill before the day is opened belongs to no day.
    const early = await s.sell(1)
    const day = await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    await s.sell(2)                                                                             // cash 900
    await s.sell(1, { paymentMethod: 'upi', reference: 'UTR1' })                                 // upi 450
    await s.sell(2, { paymentMethod: 'split', payments: [{ method: 'cash', amount: 400 }, { method: 'card', amount: 500 }] }) // cash 400, card 500
    await s.sell(2, { customerId: s.latha, amountReceived: 300 })                                // cash 300, credit 600
    await s.sell(1, { customerId: s.latha, paymentMethod: 'credit' })                            // credit 450
    const mistake = await s.sell(1)                                                              // cash 450, then cancelled: nothing left
    await cancelBill(s.ctx, s.admin, mistake.id, 'Rung up twice')
    await cancelBill(s.ctx, s.admin, early.id, 'Customer brought it back')                       // 450 cash handed back for a bill of no day
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 500, method: 'cash' })
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 200, method: 'upi', reference: 'UTR2' })
    await addCashMovement(s.ctx, s.cashier, { kind: 'in', amount: 100, reason: 'Added by owner' })
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 60, reason: 'Transport' })
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 1000, reason: 'Safe drop' })
    await addExpense(s.ctx, s.cashier, { category: 'Tea & snacks', amount: 40, paidFrom: 'drawer' })
    await addExpense(s.ctx, s.cashier, { category: 'Rent', amount: 8000, paidFrom: 'bank' })

    const summary = await cashDaySummary(s.ctx, day.id)
    expect(summary).toMatchObject({
      invoiceCount: 5, totalSales: 3600, creditSales: 1050, cancelledCount: 2, returnsCount: 0, returnsTotal: 0, cashRefunds: 450,
      dueCollectedCash: 500, collectedByMethod: { upi: 200 }, supplierPaymentsCash: 0, cashIn: 100, cashOut: 100, expensesCash: 40, safeDrops: 1000,
      countedCash: null, difference: null,
    })
    expect(summary?.salesByMethod).toEqual({ cash: 1600, upi: 450, card: 500 })
    // 1000 + 1600 + 500 − 450 − 0 + 100 − 100 − 1000
    expect(summary?.expectedCash).toBe(1650)
    // Sales = money received on the bills + what went on credit.
    expect(summary!.salesByMethod.cash + summary!.salesByMethod.upi + summary!.salesByMethod.card + summary!.creditSales).toBe(summary!.totalSales)
    expect(summary?.session).toMatchObject({ id: day.id, status: 'open', openingCash: 1000 })
    expect(await cashDaySummary(s.ctx, 'no-such-day')).toBeNull()
  })

  it('takes UPI handed back for an earlier bill off the UPI total, and an advance paid back off the cash', async () => {
    const s = await shop()
    const early = await s.sell(1, { paymentMethod: 'upi' })
    await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    await s.sell(2, { paymentMethod: 'upi' })
    await cancelBill(s.ctx, s.admin, early.id, 'Returned')
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 300, method: 'cash' })   // nothing owed: an advance
    await refundAdvance(s.ctx, s.admin, s.latha, 120, 'Asked for it back')
    const summary = await openCashDaySummary(s.ctx)
    expect(summary).toMatchObject({ salesByMethod: { upi: 450 }, cancelledCount: 1, cashRefunds: 120, dueCollectedCash: 300, expectedCash: 1180 })
  })

  it('reads cash paid to suppliers only when that table exists', async () => {
    const s = await shop()
    const day = await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    expect((await openCashDaySummary(s.ctx))?.supplierPaymentsCash).toBe(0)
    const has = await s.ctx.db.get("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'supplier_payments'")
    // The real table comes with purchases; until then a stand-in with the columns the day reads.
    if (!has) await s.ctx.db.exec('CREATE TABLE supplier_payments (id TEXT PRIMARY KEY, amount_paise INTEGER NOT NULL, method TEXT, cash_session_id TEXT, at TEXT, deleted_at TEXT)')
    const columns = (await s.ctx.db.all<{ name: string; notnull: number; dflt_value: unknown; pk: number }>('PRAGMA table_info(supplier_payments)'))
    const fill = (extra: Record<string, unknown>) => {
      const values: Record<string, unknown> = {}
      // Whatever other columns the real table insists on get a harmless value.
      for (const c of columns) if (c.notnull && c.dflt_value === null) values[c.name] = 'x'
      return { ...values, ...extra }
    }
    const rows = [
      fill({ id: 'p1', amount_paise: 25_000, method: 'cash', cash_session_id: day.id, deleted_at: null }),
      fill({ id: 'p2', amount_paise: 90_000, method: 'upi', cash_session_id: day.id, deleted_at: null }),
      fill({ id: 'p3', amount_paise: 10_000, method: 'cash', cash_session_id: day.id, deleted_at: '2026-12-29T00:00:00.000Z' }),
      fill({ id: 'p4', amount_paise: 70_000, method: 'cash', cash_session_id: 'another-day', deleted_at: null }),
    ]
    await s.ctx.db.exec('PRAGMA foreign_keys = OFF')
    for (const row of rows) await s.ctx.db.run(`INSERT INTO supplier_payments (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row) as never[])
    expect(await openCashDaySummary(s.ctx)).toMatchObject({ supplierPaymentsCash: 250, expectedCash: 750 })
  })

  it('takes off cash paid to a supplier and cash handed back for returned items, with or without a bill', async () => {
    const s = await shop()
    const early = await s.sell(2)                                   // before the day: 900 in cash, in no day
    await openCashDay(s.ctx, s.cashier, { openingCash: 2000 })
    const today = await s.sell(2)                                   // cash 900
    const supplier = await createSupplier(s.ctx, s.admin, { name: 'Kannur Textiles', openingBalance: 5000 })
    await paySupplier(s.ctx, s.admin, supplier, { amount: 300, method: 'cash' })
    await paySupplier(s.ctx, s.admin, supplier, { amount: 1000, method: 'upi', reference: 'UTR9' })
    // One kurti of today's bill and one of the earlier bill come back for cash; one more without a bill, by UPI.
    await createSalesReturn(s.ctx, s.admin, { invoiceId: today.id, lines: [{ invoiceItemId: today.lines[0].id, quantity: 1 }], refundMethod: 'cash', reason: 'Wrong size' })
    await createSalesReturn(s.ctx, s.admin, { invoiceId: early.id, lines: [{ invoiceItemId: early.lines[0].id, quantity: 1 }], refundMethod: 'cash', reason: 'Wrong size' })
    await createReturnWithoutBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 400 }], refundMethod: 'cash', reason: 'Lost the bill' })
    const summary = await openCashDaySummary(s.ctx)
    expect(summary).toMatchObject({
      invoiceCount: 1, totalSales: 900, salesByMethod: { cash: 900 }, supplierPaymentsCash: 300, returnsCount: 3, returnsTotal: 1300, cashRefunds: 1300, cancelledCount: 0,
      // 2000 + 900 − 300 − 1300
      expectedCash: 1300,
    })
  })

  it('says when the drawer holds more than the shop wants in it', () => {
    expect(drawerOverLimit(10_000.01, 10_000)).toBe(true)
    expect(drawerOverLimit(10_000, 10_000)).toBe(false)
    expect(drawerOverLimit(50_000, 0)).toBe(false)
  })
})

describe('closing the day', () => {
  it('needs an open day and the cash counted', async () => {
    const s = await shop()
    await expect(closeCashDay(s.ctx, s.admin, { countedCash: 100 })).rejects.toThrow('No day is open on this phone.')
    await openCashDay(s.ctx, s.cashier, { openingCash: 500 })
    await expect(closeCashDay(s.ctx, s.admin, {})).rejects.toThrow('Enter the cash counted in the drawer.')
    await expect(closeCashDay(s.ctx, s.admin, { countedCash: -1 })).rejects.toThrow('Enter the cash counted in the drawer.')
  })

  it('freezes the figures, keeps the count by notes, and leaves a float', async () => {
    const s = await shop()
    const day = await openCashDay(s.ctx, s.cashier, { openingCash: 500 })
    await s.sell(2)
    await s.sell(1, { paymentMethod: 'upi' })
    const closed = await closeCashDay(s.ctx, s.cashier, { countedCash: 1, counts: { 500: 2, 100: 3, 50: 1, 20: 2 }, floatLeft: 390, restTo: 'safe', upiReported: 450, cardReported: 0, notes: 'All fine' })
    expect(closed).toMatchObject({ expectedCash: 1400, countedCash: 1390, difference: -10, invoiceCount: 2, totalSales: 1350 })
    expect(closed.session).toMatchObject({
      status: 'closed', closedBy: 'Anu', expectedCash: 1400, countedCash: 1390, difference: -10, closingCounts: { 500: 2, 100: 3, 50: 1, 20: 2 }, floatLeft: 390, restTo: 'safe',
      upiReported: 450, cardReported: 0, differenceApprovedBy: null, notes: 'All fine',
    })
    expect(closed.session.closedAt).toBe(closed.to)
    expect(await getOpenCashDay(s.ctx)).toBeNull()

    // What happens afterwards does not change the closed day.
    const later = await s.sell(1)
    expect(later.id).toBeTruthy()
    const again = await cashDaySummary(s.ctx, day.id)
    expect(again).toEqual(closed)
    expect((await getCashDay(s.ctx, day.id))?.status).toBe('closed')
    expect((await searchActivity(s.ctx, { area: 'cash:close' }))[0]).toMatchObject({ important: true, details: { expected: 1400, counted: 1390, difference: -10, floatLeft: 390, restTo: 'safe' } })
  })

  it('asks for a reason and a Manager when the difference is above the limit', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    // The limit is ₹50: exactly 50 passes, more does not.
    expect(cashDifferenceNeedsApproval(-50, 50)).toBe(false)
    expect(cashDifferenceNeedsApproval(-50.01, 50)).toBe(true)
    expect(cashDifferenceNeedsApproval(50.01, 50)).toBe(true)
    expect(cashDifferenceNeedsApproval(9000, 0)).toBe(false)
    await expect(closeCashDay(s.ctx, s.cashier, { countedCash: 900 })).rejects.toThrow('The drawer is short by ₹100.00. Write the reason before closing.')
    await expect(closeCashDay(s.ctx, s.cashier, { countedCash: 1100.5 })).rejects.toThrow('The drawer is over by ₹100.50. Write the reason before closing.')
    await expect(closeCashDay(s.ctx, s.cashier, { countedCash: 900, notes: 'Gave wrong change' })).rejects.toThrow("A difference of ₹100.00 needs a Manager's approval.")
    await expect(closeCashDay(s.ctx, s.cashier, { countedCash: 900, notes: 'Gave wrong change', approvedById: s.cashier.id })).rejects.toThrow("A difference of ₹100.00 needs a Manager's approval.")
    expect((await getOpenCashDay(s.ctx))?.status).toBe('open')
    const closed = await closeCashDay(s.ctx, s.cashier, { countedCash: 900, notes: 'Gave wrong change', approvedById: s.managerId })
    expect(closed.session).toMatchObject({ difference: -100, differenceApprovedBy: 'Manu', closedBy: 'Anu', notes: 'Gave wrong change' })
  })

  it('lets a Manager close with a large difference on their own, and follows the limit in Settings', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    await expect(closeCashDay(s.ctx, s.admin, { countedCash: 800 })).rejects.toThrow('The drawer is short by ₹200.00. Write the reason before closing.')
    const closed = await closeCashDay(s.ctx, s.admin, { countedCash: 800, notes: 'Owner took 200 in the afternoon' })
    expect(closed.session.differenceApprovedBy).toBe('Sneha')

    await saveSettings(s.ctx, s.admin, { cashDifferenceLimit: 500 })
    await openCashDay(s.ctx, s.cashier, { openingCash: 800 })
    expect((await closeCashDay(s.ctx, s.cashier, { countedCash: 400 })).session).toMatchObject({ difference: -400, differenceApprovedBy: null })
  })

  it('checks the float and the UPI and card totals', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    await expect(closeCashDay(s.ctx, s.cashier, { countedCash: 1000, floatLeft: 1200 })).rejects.toThrow('The cash left for tomorrow cannot be more than the cash counted.')
    await expect(closeCashDay(s.ctx, s.cashier, { countedCash: 1000, floatLeft: -1 })).rejects.toThrow('The cash left for tomorrow is not a valid amount.')
    await expect(closeCashDay(s.ctx, s.cashier, { countedCash: 1000, upiReported: -1 })).rejects.toThrow('The UPI app total is not a valid amount.')
    await expect(closeCashDay(s.ctx, s.cashier, { countedCash: 1000, cardReported: Number.NaN })).rejects.toThrow('The card machine total is not a valid amount.')
    // All of it left in the drawer: nothing went anywhere.
    const closed = await closeCashDay(s.ctx, s.cashier, { countedCash: 1000, floatLeft: 1000, restTo: 'owner' })
    expect(closed.session).toMatchObject({ floatLeft: 1000, restTo: null, upiReported: null, cardReported: null })
  })
})

describe('past days and the reminder', () => {
  it('lists days newest first, by date and by difference', async () => {
    const s = await shop()
    const one = await openCashDay(s.ctx, s.cashier, { openingCash: 100 })
    await closeCashDay(s.ctx, s.cashier, { countedCash: 100 })
    s.wait(24 * HOUR)
    const two = await openCashDay(s.ctx, s.cashier, { openingCash: 100 })
    await closeCashDay(s.ctx, s.cashier, { countedCash: 80 })
    s.wait(24 * HOUR)
    const three = await openCashDay(s.ctx, s.cashier, { openingCash: 80 })
    expect((await listCashDays(s.ctx)).map((d) => d.id)).toEqual([three.id, two.id, one.id])
    expect((await listCashDays(s.ctx, { from: '2026-12-30', to: '2026-12-30' })).map((d) => d.id)).toEqual([two.id])
    expect((await listCashDays(s.ctx, { to: '2026-12-29' })).map((d) => d.id)).toEqual([one.id])
    expect((await listCashDays(s.ctx, { differencesOnly: true })).map((d) => [d.id, d.difference, d.closedBy])).toEqual([[two.id, -20, 'Anu']])
    expect((await listCashDays(s.ctx, { limit: 1, offset: 1 })).map((d) => d.id)).toEqual([two.id])
  })

  it('reminds after the closing time, and for a day left open overnight', async () => {
    const s = await shop()
    expect(await cashCloseReminder(s.ctx)).toEqual({ due: false, openedAt: null })
    const day = await openCashDay(s.ctx, s.cashier, { openingCash: 100 })   // 10:00, reminder at 22:00
    expect(await cashCloseReminder(s.ctx)).toEqual({ due: false, openedAt: day.openedAt })
    s.wait(11 * HOUR)
    expect((await cashCloseReminder(s.ctx)).due).toBe(false)
    s.wait(1.5 * HOUR)
    expect((await cashCloseReminder(s.ctx)).due).toBe(true)
    await saveSettings(s.ctx, s.admin, { closeReminderTime: '23:30' })
    expect((await cashCloseReminder(s.ctx)).due).toBe(false)
    // No time set: still reminded the next morning.
    await saveSettings(s.ctx, s.admin, { closeReminderTime: '' })
    expect((await cashCloseReminder(s.ctx)).due).toBe(false)
    s.wait(10 * HOUR)
    expect((await cashCloseReminder(s.ctx)).due).toBe(true)
    await closeCashDay(s.ctx, s.cashier, { countedCash: 100 })
    expect((await cashCloseReminder(s.ctx)).due).toBe(false)
  })
})
