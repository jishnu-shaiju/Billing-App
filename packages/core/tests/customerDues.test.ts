import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CREDIT_RULES, ageing, buildLedger, cleanCreditRules, cleanCreditTerms, cleanPromise, cleanWriteOff, creditRating, creditStopped, dueDay, duesReminderText,
  lastMonths, nextReminderLevel, openBills, paymentReceiptText, promiseState, splitPayment, suggestedLimit,
} from '../src/customerDues'

const rules = DEFAULT_CREDIT_RULES

describe('when a credit bill is due', () => {
  it('uses the shop\'s days, the customer\'s days, or a pay day of the next month', () => {
    expect(dueDay('2026-12-01', null, rules)).toBe('2026-12-31')
    expect(dueDay('2026-12-01', { creditDays: 15, payDay: null }, rules)).toBe('2026-12-16')
    expect(dueDay('2026-12-20', { creditDays: 0, payDay: 5 }, rules)).toBe('2027-01-05')
    expect(dueDay('2026-01-31', { creditDays: 0, payDay: 28 }, rules)).toBe('2026-02-28')
  })
  it('refuses terms and rules that make no sense', () => {
    expect(cleanCreditTerms({ creditDays: 20 })).toEqual({ creditDays: 20, payDay: null })
    expect(cleanCreditTerms({ creditDays: 20, payDay: 5 })).toEqual({ creditDays: 0, payDay: 5 })
    expect(() => cleanCreditTerms({ payDay: 31 })).toThrow(/1 to 28/)
    expect(() => cleanCreditTerms({ creditDays: 999 })).toThrow()
    expect(cleanCreditRules({ blockDays: 45 })).toEqual({ defaultDays: 30, blockDays: 45, reminderGapDays: 7 })
    expect(() => cleanCreditRules({ defaultDays: 0 })).toThrow()
  })
})

describe('open bills', () => {
  const bills = [
    { id: 1, ref: 'A', date: '2026-08-01', due: 500 },
    { id: 2, ref: 'B', date: '2026-10-25', due: 300 },
    { id: 3, ref: 'C', date: '2026-12-10', due: 200 },
  ]
  it('puts the balance on the newest bills: payments cleared the oldest first', () => {
    const open = openBills(400, bills, null, rules, '2026-12-20')
    expect(open.map((bill) => [bill.ref, bill.open])).toEqual([['B', 200], ['C', 200]])
    expect(open[0]).toMatchObject({ dueDate: '2026-11-24', overdueDays: 26, ageDays: 56 })
    expect(open[1].overdueDays).toBe(0)
  })
  it('shows a balance with no bill behind it', () => {
    const open = openBills(1500, bills, null, rules, '2026-12-20')
    expect(open[0]).toMatchObject({ id: null, open: 500, ageDays: null, overdueDays: 0 })
    expect(open.slice(1).map((bill) => bill.ref)).toEqual(['A', 'B', 'C'])
  })
  it('sorts the money by age and adds up what is overdue', () => {
    const age = ageing(openBills(1500, bills, null, rules, '2026-12-20'))
    expect(age).toMatchObject({ total: 1500, d30: 200, d60: 300, d90: 0, older: 500, noBill: 500, overdue: 800, oldestDays: 141, oldestOverdueDays: 111, nextDue: '2027-01-09' })
    expect(creditStopped(age, { ...rules, blockDays: 60 })).toBe(true)
    expect(creditStopped(age, { ...rules, blockDays: 0 })).toBe(false)
    expect(ageing(openBills(0, bills, null, rules, '2026-12-20')).total).toBe(0)
  })
})

describe('promises to pay', () => {
  const promise = { amount: 500, promiseDate: '2026-12-10', status: 'open' as const, createdDay: '2026-12-01' }
  it('is open, due today, missed, kept or paid late', () => {
    expect(promiseState(promise, [], '2026-12-05')).toBe('open')
    expect(promiseState(promise, [], '2026-12-10')).toBe('today')
    expect(promiseState(promise, [], '2026-12-11')).toBe('missed')
    expect(promiseState(promise, [{ date: '2026-12-09', amount: 500 }], '2026-12-11')).toBe('kept')
    expect(promiseState(promise, [{ date: '2026-12-15', amount: 500 }], '2026-12-16')).toBe('late')
    expect(promiseState(promise, [{ date: '2026-11-30', amount: 900 }], '2026-12-11')).toBe('missed') // paid before the promise was made
    expect(promiseState({ ...promise, amount: 0 }, [{ date: '2026-12-05', amount: 900 }], '2026-12-11')).toBe('missed') // a day to call again
    expect(promiseState({ ...promise, status: 'cancelled' }, [], '2026-12-11')).toBe('cancelled')
  })
  it('checks what is written down', () => {
    expect(cleanPromise({ amount: '250', promiseDate: '2026-12-25', note: '  after   salary ' }, 400, '2026-12-20')).toEqual({ amount: 250, promiseDate: '2026-12-25', note: 'after salary' })
    expect(cleanPromise({ promiseDate: '2026-12-25' }, 400, '2026-12-20').amount).toBe(0)
    expect(() => cleanPromise({ amount: 500, promiseDate: '2026-12-25' }, 400, '2026-12-20')).toThrow(/more than/)
    expect(() => cleanPromise({ promiseDate: '2026-12-19' }, 400, '2026-12-20')).toThrow(/past/)
    expect(() => cleanPromise({ promiseDate: '2026-02-30' }, 400, '2026-01-20')).toThrow(/Choose/)
  })
})

describe('rating', () => {
  const base = { creditBills: 4, avgDaysToPay: 10, oldestOverdueDays: 0, brokenPromises: 0, termDays: 30 }
  it('is good, slow or risky, and nothing for someone who never bought on credit', () => {
    expect(creditRating(base)).toBe('good')
    expect(creditRating({ ...base, oldestOverdueDays: 5 })).toBe('slow')
    expect(creditRating({ ...base, avgDaysToPay: 40 })).toBe('slow')
    expect(creditRating({ ...base, brokenPromises: 1 })).toBe('slow')
    expect(creditRating({ ...base, oldestOverdueDays: 61 })).toBe('risky')
    expect(creditRating({ ...base, brokenPromises: 2 })).toBe('risky')
    expect(creditRating({ ...base, creditBills: 0, avgDaysToPay: null })).toBeNull()
  })
  it('suggests a limit from a month\'s buying', () => {
    expect(suggestedLimit('good', 4000)).toBe(6000)
    expect(suggestedLimit('slow', 4200)).toBe(4000)
    expect(suggestedLimit('risky', 300)).toBe(500)
    expect(suggestedLimit(null, 4000)).toBeNull()
    expect(suggestedLimit('good', 0)).toBeNull()
  })
})

describe('ledger', () => {
  it('works the balances back from what is owed now', () => {
    const ledger = buildLedger(350, [
      { date: '2026-11-01', kind: 'bill', ref: 'OLD', amount: 999 },
      { date: '2026-12-02', kind: 'bill', ref: 'A', amount: 500 },
      { date: '2026-12-05', kind: 'payment', ref: 'R-1', amount: 300, method: 'cash' },
      { date: '2026-12-05', kind: 'return', ref: 'CN-1', amount: 50 },
      { date: '2026-12-08', kind: 'writeoff', ref: 'W-1', amount: 0.5 },
      { date: '2026-12-21', kind: 'bill', ref: 'LATER', amount: 100 },
    ], '2026-12-01', '2026-12-20')
    expect(ledger.opening).toBe(100.5)
    expect(ledger.lines.map((line) => [line.ref, line.balance])).toEqual([['A', 600.5], ['CN-1', 550.5], ['R-1', 250.5], ['W-1', 250]])
    expect(ledger).toMatchObject({ closing: 250, billed: 500, paid: 300 })
  })
  it('shows an advance as a balance below zero', () => {
    const ledger = buildLedger(-400, [{ date: '2026-12-05', kind: 'payment', ref: 'R-1', amount: 1000 }], '2026-12-01', '2026-12-20')
    expect(ledger).toMatchObject({ opening: 600, closing: -400 })
  })
  it('splits a payment between dues and advance', () => {
    expect(splitPayment(1000, 600)).toEqual({ toDues: 600, toAdvance: 400 })
    expect(splitPayment(200, 600)).toEqual({ toDues: 200, toAdvance: 0 })
    expect(splitPayment(200, 0)).toEqual({ toDues: 0, toAdvance: 200 })
  })
  it('refuses a write-off above what is owed or without a reason', () => {
    expect(cleanWriteOff({ amount: 0.5, reason: ' small change ' }, 100)).toEqual({ amount: 0.5, reason: 'small change' })
    expect(() => cleanWriteOff({ amount: 200, reason: 'gone' }, 100)).toThrow(/owes/)
    expect(() => cleanWriteOff({ amount: 50, reason: '' }, 100)).toThrow(/reason/)
    expect(() => cleanWriteOff({ amount: 0, reason: 'gone' }, 100)).toThrow()
  })
})

describe('words for the customer', () => {
  const input = { customerName: 'Anitha Varghese', shopName: 'Test Mart', shopPhone: '98470 00000', owes: 1250.5, overdue: 800, oldestOverdueDays: 12, upiId: 'shop@upi' }
  it('writes three reminders in English', () => {
    const gentle = duesReminderText({ ...input, level: 'gentle', language: 'en' })
    expect(gentle).toContain('Hello Anitha,')
    expect(gentle).toContain('*₹1,250.50*')
    expect(gentle).toContain('shop@upi')
    expect(duesReminderText({ ...input, level: 'firm', language: 'en' })).toContain('12 days past its due date')
    expect(duesReminderText({ ...input, level: 'final', language: 'en' })).toContain('cannot give more goods on credit')
    expect(duesReminderText({ ...input, level: 'gentle', language: 'en', overdue: 0, oldestOverdueDays: 0, upiId: null })).not.toContain('past its due date')
  })
  it('writes them in Malayalam with the same figures', () => {
    for (const level of ['gentle', 'firm', 'final'] as const) {
      const text = duesReminderText({ ...input, level, language: 'ml' })
      expect(text).toMatch(/[\u0D00-\u0D7F]/)
      expect(text).toContain('₹1,250.50')
      expect(text).toContain('shop@upi')
    }
  })
  it('moves to a firmer reminder each time', () => {
    expect(nextReminderLevel(null, 5)).toBe('gentle')
    expect(nextReminderLevel(null, 70)).toBe('firm')
    expect(nextReminderLevel('gentle', 5)).toBe('firm')
    expect(nextReminderLevel('firm', 5)).toBe('final')
    expect(nextReminderLevel('final', 5)).toBe('final')
  })
  it('writes a receipt with what is left', () => {
    const base = { shopName: 'Test Mart', customerName: 'Anitha', amount: 500, method: 'upi', date: '2026-12-20', receiptNo: 7 }
    expect(paymentReceiptText({ ...base, owesAfter: 100, advanceAfter: 0 })).toContain('Balance still due: ₹100.00')
    expect(paymentReceiptText({ ...base, owesAfter: 0, advanceAfter: 50 })).toContain('Advance kept for you: ₹50.00')
    expect(paymentReceiptText({ ...base, owesAfter: 0, advanceAfter: 0 })).toContain('now clear')
    expect(paymentReceiptText({ ...base, owesAfter: 0, advanceAfter: 0 })).toContain('R-7')
  })
  it('lists the last months', () => {
    expect(lastMonths('2027-02-10', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
  })
})
