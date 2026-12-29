import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import { importVyaparExpenses } from '../src/import/vyaparExpenses'
import {
  addCashMovement, addExpense, cancelCashMovement, cashDaySummary, closeCashDay, expenseBudgets, expensesByMonth, expenseTotals, expenseTotalsByPaidFrom, getExpense, listExpenseCategories, listExpenses,
  openCashDay, openCashDaySummary, removeExpense, searchActivity, shopContext, updateExpense, updateExpenseCategory, Users,
  type Actor, type Ctx, type SqlDriver,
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
  return { ctx, admin, cashier, managerId, wait: (ms: number) => { clock += ms } }
}

describe('adding an expense', () => {
  it('records one not paid from the drawer on any past day, by anyone, without a register day', async () => {
    const s = await shop()
    const rent = await addExpense(s.ctx, s.cashier, { date: '2026-12-01', category: '  rent ', amount: 8000, paidFrom: 'bank', note: 'December' })
    expect(rent).toMatchObject({ date: '2026-12-01', category: 'rent', amount: 8000, paidFrom: 'bank', note: 'December', userName: 'Anu', cashSessionId: null, source: 'app' })
    // The same category whatever the capitals.
    const again = await addExpense(s.ctx, s.cashier, { category: 'RENT', amount: 500.5, paidFrom: 'upi' })
    expect(again).toMatchObject({ date: '2026-12-29', categoryId: rent.categoryId, category: 'rent' })
    const byId = await addExpense(s.ctx, s.admin, { categoryId: rent.categoryId, amount: 10, paidFrom: 'owner' })
    expect(byId.category).toBe('rent')
    expect((await listExpenseCategories(s.ctx)).map((c) => c.name)).toEqual(['rent'])
    expect((await searchActivity(s.ctx, { area: 'expense:add' })).length).toBe(3)
  })

  it('checks the amount, the date, the category and where the money came from', async () => {
    const s = await shop()
    const base = { category: 'Rent', amount: 100, paidFrom: 'bank' as const }
    await expect(addExpense(s.ctx, s.cashier, { ...base, amount: 0 })).rejects.toThrow('Enter the amount.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, amount: -3 })).rejects.toThrow('Enter the amount.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, amount: Number.NaN })).rejects.toThrow('Enter the amount.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, paidFrom: 'cheque' as 'bank' })).rejects.toThrow('Choose where the money came from.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, date: '2026-12-30' })).rejects.toThrow('An expense cannot be dated after today.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, date: '2026-02-30' })).rejects.toThrow('Choose the date of the expense.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, date: 'yesterday' })).rejects.toThrow('Choose the date of the expense.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, category: ' ' })).rejects.toThrow('Choose what the expense was for.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, category: 'x'.repeat(61) })).rejects.toThrow('A category name can have at most 60 characters.')
    await expect(addExpense(s.ctx, s.cashier, { ...base, category: null, categoryId: 'gone' })).rejects.toThrow('This category no longer exists.')
    expect(await listExpenses(s.ctx)).toEqual([])
    expect(await listExpenseCategories(s.ctx)).toEqual([])
  })

  it('takes an expense paid from the drawer off the expected cash exactly once', async () => {
    const s = await shop()
    await expect(addExpense(s.ctx, s.cashier, { category: 'Tea & snacks', amount: 40, paidFrom: 'drawer' })).rejects.toThrow('Open the day before paying an expense from the drawer.')
    const day = await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    await expect(addExpense(s.ctx, s.cashier, { category: 'Tea & snacks', amount: 40, paidFrom: 'drawer', date: '2026-12-28' })).rejects.toThrow('An expense paid from the drawer is entered on the day it is paid. For an earlier day choose another way it was paid.')
    await expect(addExpense(s.ctx, s.cashier, { category: 'Tea & snacks', amount: 1000.5, paidFrom: 'drawer' })).rejects.toThrow('Only ₹1000.00 should be in the drawer.')
    expect(await listExpenses(s.ctx)).toEqual([])

    const tea = await addExpense(s.ctx, s.cashier, { category: 'Tea & snacks', amount: 40, paidFrom: 'drawer', note: 'Evening tea' })
    expect(tea).toMatchObject({ paidFrom: 'drawer', cashSessionId: day.id, date: '2026-12-29' })
    await addExpense(s.ctx, s.cashier, { category: 'Rent', amount: 8000, paidFrom: 'bank' })
    await addCashMovement(s.ctx, s.cashier, { kind: 'out', amount: 60, reason: 'Taken by owner' })

    const summary = await openCashDaySummary(s.ctx)
    // 1000 − 40 − 60: the tea once, the rent not at all.
    expect(summary).toMatchObject({ expectedCash: 900, cashOut: 100, expensesCash: 40 })
    expect(summary?.movements.map((m) => [m.kind, m.amount, m.reason, m.note, m.expenseId])).toEqual([['out', 40, 'Tea & snacks', 'Evening tea', tea.id], ['out', 60, 'Taken by owner', null, null]])
    expect((await s.ctx.db.all('SELECT id FROM cash_movements')).length).toBe(2)
    // And once in what the shop spent.
    expect(await expenseTotals(s.ctx, '2026-12-29', '2026-12-29')).toEqual({ total: 8040, byCategory: [{ category: 'Rent', total: 8000 }, { category: 'Tea & snacks', total: 40 }] })
    // Its cash out row is not cancelled on its own: the two would no longer agree.
    await expect(cancelCashMovement(s.ctx, s.admin, summary!.movements[0].id, 'Wrong')).rejects.toThrow('This entry is an expense. Change or remove it under Expenses.')
  })
})

describe('changing and removing an expense', () => {
  it('is for a Manager or Admin, with a reason', async () => {
    const s = await shop()
    const rent = await addExpense(s.ctx, s.cashier, { category: 'Rent', amount: 8000, paidFrom: 'bank' })
    await expect(updateExpense(s.ctx, s.cashier, rent.id, { amount: 8500 }, 'Went up')).rejects.toThrow("Changing an expense needs a Manager's approval.")
    await expect(updateExpense(s.ctx, s.admin, rent.id, { amount: 8500 }, ' ')).rejects.toThrow('Write the reason.')
    await expect(updateExpense(s.ctx, s.admin, 'gone', { amount: 8500 }, 'x')).rejects.toThrow('This expense no longer exists.')
    await expect(removeExpense(s.ctx, s.cashier, rent.id, 'Twice')).rejects.toThrow("Removing an expense needs a Manager's approval.")
    await expect(removeExpense(s.ctx, s.admin, rent.id, '')).rejects.toThrow('Write the reason.')

    const changed = await updateExpense(s.ctx, s.cashier, rent.id, { amount: 8500, category: 'Shop rent', date: '2026-12-05', note: 'Went up', paidFrom: 'upi' }, 'Rent went up', s.managerId)
    expect(changed).toMatchObject({ amount: 8500, category: 'Shop rent', date: '2026-12-05', note: 'Went up', paidFrom: 'upi', cashSessionId: null })
    expect((await updateExpense(s.ctx, s.admin, rent.id, { note: '' }, 'No note needed')).note).toBeNull()
    expect((await searchActivity(s.ctx, { area: 'expense:update' }))[1]).toMatchObject({ important: true, details: { reason: 'Rent went up', approvedById: s.managerId, from: { amount: 8000, category: 'Rent' }, to: { amount: 8500, category: 'Shop rent' } } })

    await removeExpense(s.ctx, s.admin, rent.id, 'Entered twice')
    expect(await getExpense(s.ctx, rent.id)).toBeNull()
    expect(await listExpenses(s.ctx)).toEqual([])
    expect((await expenseTotals(s.ctx, '2026-12-01', '2026-12-31')).total).toBe(0)
    // Kept, marked deleted, with the reason.
    expect(await s.ctx.db.get('SELECT delete_reason, deleted_at IS NOT NULL AS gone FROM expenses WHERE id = ?', [rent.id])).toEqual({ delete_reason: 'Entered twice', gone: 1 })
    await expect(removeExpense(s.ctx, s.admin, rent.id, 'again')).rejects.toThrow('This expense no longer exists.')
    expect((await searchActivity(s.ctx, { area: 'expense:remove' }))[0]).toMatchObject({ important: true, details: { amount: 8500, reason: 'Entered twice' } })
  })

  it('keeps the drawer in step while the day is open', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    const tea = await addExpense(s.ctx, s.cashier, { category: 'Tea & snacks', amount: 400, paidFrom: 'drawer' })
    const expected = async () => (await openCashDaySummary(s.ctx))?.expectedCash

    // Only the words: the same cash out row, renamed.
    await updateExpense(s.ctx, s.admin, tea.id, { category: 'Staff tea', note: 'For six' }, 'Better name')
    expect((await openCashDaySummary(s.ctx))?.movements.map((m) => [m.amount, m.reason, m.note, m.cancelledAt])).toEqual([[400, 'Staff tea', 'For six', null]])

    // The amount: the old cash out is cancelled and a new one written, so the sum counts 40 and not 400 or 440.
    await updateExpense(s.ctx, s.admin, tea.id, { amount: 40 }, 'Typed 400 for 40')
    expect(await expected()).toBe(960)
    const rows = (await openCashDaySummary(s.ctx))!.movements
    expect(rows.map((m) => [m.amount, Boolean(m.cancelledAt), m.expenseId])).toEqual([[400, true, null], [40, false, tea.id]])
    expect(rows[0].cancelReason).toBe('Expense changed: Typed 400 for 40')
    await expect(updateExpense(s.ctx, s.admin, tea.id, { amount: 5000 }, 'More')).rejects.toThrow('Only ₹1000.00 should be in the drawer.')
    expect(await expected()).toBe(960)

    // No longer from the drawer: the cash is back.
    expect(await updateExpense(s.ctx, s.admin, tea.id, { paidFrom: 'owner' }, 'Owner paid')).toMatchObject({ paidFrom: 'owner', cashSessionId: null })
    expect(await expected()).toBe(1000)
    // And from the drawer again.
    expect((await updateExpense(s.ctx, s.admin, tea.id, { paidFrom: 'drawer' }, 'It was the drawer after all')).cashSessionId).toBeTruthy()
    expect(await expected()).toBe(960)

    await removeExpense(s.ctx, s.admin, tea.id, 'Never bought')
    expect(await openCashDaySummary(s.ctx)).toMatchObject({ expectedCash: 1000, cashOut: 0, expensesCash: 0 })
    expect((await expenseTotals(s.ctx, '2026-12-29', '2026-12-29')).total).toBe(0)
  })

  it('leaves the money of a closed day as it was', async () => {
    const s = await shop()
    const day = await openCashDay(s.ctx, s.cashier, { openingCash: 1000 })
    const tea = await addExpense(s.ctx, s.cashier, { category: 'Tea & snacks', amount: 40, paidFrom: 'drawer' })
    const closed = await closeCashDay(s.ctx, s.cashier, { countedCash: 960 })
    const frozen = 'This expense was paid from the drawer on a day that is now closed. Only its category and note can be changed.'
    await expect(updateExpense(s.ctx, s.admin, tea.id, { amount: 50 }, 'x')).rejects.toThrow(frozen)
    await expect(updateExpense(s.ctx, s.admin, tea.id, { paidFrom: 'owner' }, 'x')).rejects.toThrow(frozen)
    await expect(updateExpense(s.ctx, s.admin, tea.id, { date: '2026-12-28' }, 'x')).rejects.toThrow(frozen)
    await expect(removeExpense(s.ctx, s.admin, tea.id, 'x')).rejects.toThrow('This expense was paid from the drawer on a day that is now closed. It cannot be removed.')
    expect(await updateExpense(s.ctx, s.admin, tea.id, { category: 'Staff tea', note: 'For six' }, 'Better name')).toMatchObject({ category: 'Staff tea', note: 'For six', amount: 40, cashSessionId: day.id })
    expect(await cashDaySummary(s.ctx, day.id)).toEqual(closed)
  })
})

describe('lists and totals', () => {
  async function month() {
    const s = await shop()
    await addExpense(s.ctx, s.admin, { date: '2026-11-30', category: 'Rent', amount: 8000, paidFrom: 'bank' })
    await addExpense(s.ctx, s.admin, { date: '2026-12-01', category: 'Rent', amount: 8000, paidFrom: 'bank' })
    await addExpense(s.ctx, s.admin, { date: '2026-12-10', category: 'Electricity', amount: 1250.75, paidFrom: 'upi' })
    await addExpense(s.ctx, s.admin, { date: '2026-12-10', category: 'Tea & snacks', amount: 30, paidFrom: 'owner' })
    await addExpense(s.ctx, s.admin, { date: '2026-12-29', category: 'Tea & snacks', amount: 45.25, paidFrom: 'owner' })
    const gone = await addExpense(s.ctx, s.admin, { date: '2026-12-29', category: 'Transport', amount: 999, paidFrom: 'owner' })
    await removeExpense(s.ctx, s.admin, gone.id, 'Mistake')
    return s
  }

  it('lists by range, category and where the money came from, newest first', async () => {
    const s = await month()
    expect((await listExpenses(s.ctx)).map((e) => [e.date, e.category, e.amount])).toEqual([
      ['2026-12-29', 'Tea & snacks', 45.25], ['2026-12-10', 'Tea & snacks', 30], ['2026-12-10', 'Electricity', 1250.75], ['2026-12-01', 'Rent', 8000], ['2026-11-30', 'Rent', 8000],
    ])
    expect((await listExpenses(s.ctx, { from: '2026-12-10', to: '2026-12-10' })).length).toBe(2)
    expect((await listExpenses(s.ctx, { paidFrom: 'bank' })).length).toBe(2)
    const tea = (await listExpenseCategories(s.ctx)).find((c) => c.name === 'Tea & snacks')
    expect((await listExpenses(s.ctx, { categoryId: tea?.id, from: '2026-12-01', to: '2026-12-31' })).map((e) => e.amount)).toEqual([45.25, 30])
    expect((await listExpenses(s.ctx, { limit: 1, offset: 1 })).map((e) => e.amount)).toEqual([30])
  })

  it('adds up a range per category, per month and by where the money came from; removed ones are left out', async () => {
    const s = await month()
    expect(await expenseTotals(s.ctx, '2026-12-01', '2026-12-31')).toEqual({
      total: 9326, byCategory: [{ category: 'Rent', total: 8000 }, { category: 'Electricity', total: 1250.75 }, { category: 'Tea & snacks', total: 75.25 }],
    })
    // Both ends are included.
    expect((await expenseTotals(s.ctx, '2026-11-30', '2026-12-01')).total).toBe(16000)
    expect(await expenseTotals(s.ctx, '2027-01-01', '2027-01-31')).toEqual({ total: 0, byCategory: [] })
    expect(await expensesByMonth(s.ctx, '2026-01-01', '2026-12-31')).toEqual([{ month: '2026-11', total: 8000 }, { month: '2026-12', total: 9326 }])
    expect(await expenseTotalsByPaidFrom(s.ctx, '2026-12-01', '2026-12-31')).toEqual({ drawer: 0, owner: 75.25, bank: 8000, upi: 1250.75 })
  })

  it('compares a month with the limits a Manager set', async () => {
    const s = await month()
    const categories = await listExpenseCategories(s.ctx)
    const id = (name: string) => categories.find((c) => c.name === name)!.id
    await expect(updateExpenseCategory(s.ctx, s.cashier, id('Rent'), { monthlyLimit: 1 })).rejects.toThrow('Only a Manager or Admin can change expense categories.')
    await expect(updateExpenseCategory(s.ctx, s.admin, id('Rent'), { monthlyLimit: -1 })).rejects.toThrow('The monthly limit is not a valid amount.')
    await expect(updateExpenseCategory(s.ctx, s.admin, id('Rent'), { name: 'electricity' })).rejects.toThrow('There is already a category named electricity.')
    await expect(updateExpenseCategory(s.ctx, s.admin, id('Rent'), { name: ' ' })).rejects.toThrow('Give the category a name.')
    await expect(updateExpenseCategory(s.ctx, s.admin, 'gone', { name: 'x' })).rejects.toThrow('This category no longer exists.')
    await updateExpenseCategory(s.ctx, s.admin, id('Rent'), { name: 'Shop rent', monthlyLimit: 8000 })
    await updateExpenseCategory(s.ctx, s.admin, id('Electricity'), { monthlyLimit: 1000 })
    await updateExpenseCategory(s.ctx, s.admin, id('Tea & snacks'), { monthlyLimit: 500 })
    expect((await expenseBudgets(s.ctx)).map((b) => [b.category, b.limit, b.spent, b.state])).toEqual([['Electricity', 1000, 1250.75, 'over'], ['Shop rent', 8000, 8000, 'near'], ['Tea & snacks', 500, 75.25, 'ok']])
    expect((await expenseBudgets(s.ctx, '2026-11')).map((b) => [b.category, b.spent])).toEqual([['Electricity', 0], ['Shop rent', 8000], ['Tea & snacks', 0]])
    expect((await listExpenseCategories(s.ctx)).find((c) => c.name === 'Shop rent')?.monthlyLimit).toBe(8000)
  })
})

/** A small made-up file with the Vyapar tables and columns the importer reads. No real shop data. */
function vyaparFile(): { driver: SqlDriver; raw: Database.Database } {
  const raw = new Database(':memory:')
  raw.exec(`
    PRAGMA user_version = 112;
    CREATE TABLE kb_names (name_id INTEGER PRIMARY KEY, full_name TEXT, name_type INTEGER DEFAULT 1);
    CREATE TABLE kb_items (item_id INTEGER PRIMARY KEY, item_name TEXT, item_type INTEGER DEFAULT 1);
    CREATE TABLE kb_lineitems (lineitem_id INTEGER PRIMARY KEY, lineitem_txn_id INTEGER, item_id INTEGER, quantity REAL, total_amount REAL);
    CREATE TABLE kb_paymentTypes (paymentType_id INTEGER PRIMARY KEY, paymentType_type TEXT);
    CREATE TABLE txn_payment_mapping (id INTEGER PRIMARY KEY, payment_id INTEGER, txn_id INTEGER, amount REAL);
    CREATE TABLE kb_transactions (txn_id INTEGER PRIMARY KEY, txn_type INTEGER, txn_date TEXT, txn_cash_amount REAL, txn_balance_amount REAL, txn_description TEXT, txn_category_id INTEGER, txn_firm_id INTEGER DEFAULT 1, txn_payment_type_id INTEGER);

    INSERT INTO kb_names VALUES (1, 'A customer', 1), (10, 'Rent', 2), (11, 'Electricity', 2), (12, 'Never used', 2);
    INSERT INTO kb_items VALUES (1, 'Cotton churidar', 1), (20, 'Tea powder', 2), (21, 'Sugar', 2);
    INSERT INTO kb_paymentTypes VALUES (1, 'CASH'), (2, 'CHEQUE'), (3, 'BANK');
    INSERT INTO kb_transactions (txn_id, txn_type, txn_date, txn_cash_amount, txn_balance_amount, txn_description, txn_category_id, txn_firm_id) VALUES
      (1, 1, '2026-10-01 10:00:00', 900, 0, 'a sale', NULL, 1),
      (2, 7, '2026-10-05 11:30:00', 7500, 0, 'October', 10, 1),
      (3, 7, '2026-10-20 09:00:00', 1000, 250.5, '', 11, 1),
      (4, 7, '2026-11-02 18:45:10', 120, 0, NULL, NULL, 2),
      (5, 7, '2026-11-03 08:00:00', 0, 0, 'nothing', 10, 1),
      (6, 7, NULL, 50, 0, 'no date', 10, 1),
      (7, 65, '2026-11-04 08:00:00', 10, 0, 'another kind', NULL, 1);
    INSERT INTO txn_payment_mapping (payment_id, txn_id, amount) VALUES (3, 2, 7500), (1, 3, 400), (2, 3, 600), (1, 4, 120);
    INSERT INTO kb_lineitems (lineitem_txn_id, item_id, quantity, total_amount) VALUES (4, 20, 1, 80), (4, 21, 1, 40);
  `)
  return { driver: betterSqliteDriver(raw), raw }
}

describe('expenses from Vyapar', () => {
  it('brings in the expenses with their category, day, amount and how they were paid', async () => {
    const s = await shop()
    const report = await importVyaparExpenses(s.ctx, s.admin, vyaparFile().driver)
    expect(report).toMatchObject({ expenses: 3, categories: 3, total: 8870.5 })
    expect((await listExpenses(s.ctx)).map((e) => [e.date, e.category, e.amount, e.paidFrom, e.note, e.source, e.cashSessionId])).toEqual([
      ['2026-11-02', 'Other', 120, 'drawer', 'Tea powder, Sugar', 'vyapar', null],
      ['2026-10-20', 'Electricity', 1250.5, 'bank', null, 'vyapar', null],
      ['2026-10-05', 'Rent', 7500, 'bank', 'October', 'vyapar', null],
    ])
    // Only the categories that have an expense.
    expect((await listExpenseCategories(s.ctx)).map((c) => c.name)).toEqual(['Electricity', 'Other', 'Rent'])
    expect(await expenseTotals(s.ctx, '2026-10-01', '2026-10-31')).toEqual({ total: 8750.5, byCategory: [{ category: 'Rent', total: 7500 }, { category: 'Electricity', total: 1250.5 }] })
    const lines = report.notCarried.join('\n')
    expect(lines).toMatch(/1 expenses had no amount/)
    expect(lines).toMatch(/1 expenses had no date/)
    expect(lines).toMatch(/1 expenses had no category: they were put in "Other"/)
    expect(lines).toMatch(/1 expenses were not fully paid in Vyapar/)
    expect(lines).toMatch(/expenses of 2 firms/)
    expect(lines).toMatch(/paid from the drawer, without a register day/)
    expect((await searchActivity(s.ctx, { area: 'import:vyapar_expenses' }))[0]).toMatchObject({ important: true, details: { expenses: 3, categories: 3, total: 8870.5 } })
    // No register day is touched.
    expect(await s.ctx.db.all('SELECT id FROM cash_movements')).toEqual([])
  })

  it('adds nothing the second time, brings only what is new, and uses the categories the shop already has', async () => {
    const s = await shop()
    await addExpense(s.ctx, s.admin, { category: 'rent', amount: 1, paidFrom: 'bank' })
    const file = vyaparFile()
    expect(await importVyaparExpenses(s.ctx, s.admin, file.driver)).toMatchObject({ expenses: 3, categories: 2 })
    const second = await importVyaparExpenses(s.ctx, s.admin, file.driver)
    expect(second).toMatchObject({ expenses: 0, categories: 0, total: 0 })
    expect(second.notCarried.join('\n')).toMatch(/3 expenses were already brought in earlier/)
    expect((await listExpenses(s.ctx)).length).toBe(4)

    // One removed here stays removed; one added in Vyapar since comes in.
    const rent = (await listExpenses(s.ctx, { from: '2026-10-05', to: '2026-10-05' }))[0]
    await removeExpense(s.ctx, s.admin, rent.id, 'Not the shop’s')
    file.raw.exec("INSERT INTO kb_transactions (txn_id, txn_type, txn_date, txn_cash_amount, txn_balance_amount, txn_category_id) VALUES (8, 7, '2026-12-01 10:00:00', 300, 0, 12)")
    expect(await importVyaparExpenses(s.ctx, s.admin, file.driver)).toMatchObject({ expenses: 1, categories: 1, total: 300 })
    expect((await listExpenses(s.ctx)).map((e) => e.category).sort()).toEqual(['Electricity', 'Never used', 'Other', 'rent'])
  })

  it('can be changed afterwards without a register day, and refuses a file that is not from Vyapar', async () => {
    const s = await shop()
    await importVyaparExpenses(s.ctx, s.admin, vyaparFile().driver)
    const cash = (await listExpenses(s.ctx, { paidFrom: 'drawer' }))[0]
    expect(await updateExpense(s.ctx, s.admin, cash.id, { amount: 130 }, 'Was 130')).toMatchObject({ amount: 130, paidFrom: 'drawer', cashSessionId: null, date: '2026-11-02' })
    await removeExpense(s.ctx, s.admin, cash.id, 'Not needed')
    await expect(importVyaparExpenses(s.ctx, s.admin, betterSqliteDriver(new Database(':memory:')))).rejects.toThrow('This file is not a Vyapar backup.')
  })

  it('reads an older file that keeps the payment type on the transaction', async () => {
    const s = await shop()
    const file = vyaparFile()
    file.raw.exec('DROP TABLE txn_payment_mapping; UPDATE kb_transactions SET txn_payment_type_id = 2 WHERE txn_id = 2; UPDATE kb_transactions SET txn_payment_type_id = 1 WHERE txn_id = 3; DROP TABLE kb_lineitems;')
    await importVyaparExpenses(s.ctx, s.admin, file.driver)
    expect((await listExpenses(s.ctx)).map((e) => [e.category, e.paidFrom, e.note])).toEqual([['Other', 'drawer', null], ['Electricity', 'drawer', null], ['Rent', 'bank', 'October']])
  })
})
