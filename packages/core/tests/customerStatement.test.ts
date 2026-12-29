import { describe, expect, it } from 'vitest'
import { buildStatement, creditReminderText } from '../src/customerStatement'

describe('customer statement', () => {
  it('works back the opening balance and runs the balance', () => {
    const statement = buildStatement(
      150,
      [{ date: '2026-08-01', ref: 'INV-1', amount: 999 }, { date: '2026-11-01', ref: 'INV-2', amount: 200 }, { date: '2026-11-15', ref: 'INV-3', amount: 100 }],
      [{ date: '2026-11-15', ref: 'Cash', amount: 250 }],
      '2026-09-07',
      '2026-12-06',
    )
    expect(statement.opening).toBe(100)
    expect(statement.lines.map((line) => [line.ref, line.balance])).toEqual([['INV-2', 300], ['INV-3', 400], ['Cash', 150]])
    expect(statement.closing).toBe(150)
  })
  it('writes a polite reminder', () => {
    const text = creditReminderText({ customerName: 'Sunil Kumar', shopName: 'Asha Stores', owes: 1250, oldestUnpaidDays: 21, upiId: 'asha@okbank' })
    expect(text).toContain('Hello Sunil,')
    expect(text).toContain('*₹1,250.00* due (oldest bill 21 days ago)')
    expect(text).toContain('UPI to asha@okbank')
    expect(creditReminderText({ customerName: 'Reena', shopName: 'Asha', owes: 10 })).toContain('at the counter')
  })
})
