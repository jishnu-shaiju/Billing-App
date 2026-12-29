import { describe, expect, it } from 'vitest'
import { customerTypes, paymentHabit, paymentHabitText } from '../src/customerType'

const today = new Date(2026, 11, 6)

describe('customer types', () => {
  it('works out new, regular, away and B2B', () => {
    expect(customerTypes({ firstVisit: '2026-11-20', lastVisit: '2026-12-05', visits90: 9 }, today)).toEqual(['new'])
    expect(customerTypes({ firstVisit: '2025-01-01', lastVisit: '2026-12-05', visits90: 6 }, today)).toEqual(['regular'])
    expect(customerTypes({ firstVisit: '2025-01-01', lastVisit: '2026-12-05', visits90: 5 }, today)).toEqual([])
    expect(customerTypes({ firstVisit: '2025-01-01', lastVisit: '2026-09-01', visits90: 0, gstNumber: '32ABCDE1234F1Z5' }, today)).toEqual(['b2b', 'away'])
    expect(customerTypes({ visits90: 0 }, today)).toEqual([])
  })
})

describe('payment habit', () => {
  it('sets payments against the oldest bills', () => {
    const habit = paymentHabit(
      [{ date: '2026-11-01', amount: 100 }, { date: '2026-11-10', amount: 200 }],
      [{ date: '2026-11-11', amount: 100 }, { date: '2026-11-20', amount: 100 }],
      today,
    )
    // 100 paid after 10 days, 100 of the second bill after 10 days; 100 still open from 10 Nov.
    expect(habit).toEqual({ creditBills: 2, avgDaysToPay: 10, unpaid: 100, oldestUnpaidDays: 26, late: false })
    expect(paymentHabitText(habit)).toBe('Pays in about 10 days; oldest unpaid bill 26 days old.')
  })
  it('flags late payers', () => {
    const habit = paymentHabit([{ date: '2026-10-01', amount: 500 }], [], today)
    expect(habit).toMatchObject({ late: true, oldestUnpaidDays: 66, avgDaysToPay: null })
    expect(paymentHabitText(habit)).toMatch(/^Has not paid any credit bill yet; oldest unpaid bill 66 days old/)
    expect(paymentHabit([{ date: '2026-09-01', amount: 50 }], [{ date: '2026-10-20', amount: 50 }], today)).toMatchObject({ late: true, avgDaysToPay: 49, unpaid: 0 })
    expect(paymentHabitText(paymentHabit([], [], today))).toBeNull()
  })
})
