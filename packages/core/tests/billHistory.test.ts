import { describe, expect, it } from 'vitest'
import { billStatus, billTime, cancelReason, cleanHistoryQuery, historyRange, paymentText, shiftTotals } from '../src/billHistory'

describe('previous bills helpers', () => {
  it('cleans the query sent by the screen', () => {
    expect(cleanHistoryQuery({ search: '  milk   500 ', limit: 9999, offset: -4, from: 'nonsense', status: 'weird', mine: 'yes' }))
      .toEqual({ search: 'milk 500', from: null, to: null, mine: false, creditDue: false, status: 'active', limit: 200, offset: 0 })
    expect(cleanHistoryQuery(null).limit).toBe(50)
    expect(cleanHistoryQuery({ search: 'x'.repeat(200) }).search).toHaveLength(60)
  })

  it('works out local day spans', () => {
    const now = new Date(2026, 11, 7, 15, 30)
    expect(historyRange('today', now)).toEqual({ from: new Date(2026, 11, 7).toISOString(), to: new Date(2026, 11, 8).toISOString() })
    expect(historyRange('yesterday', now).from).toBe(new Date(2026, 11, 6).toISOString())
    expect(historyRange('week', now).from).toBe(new Date(2026, 11, 1).toISOString())
    expect(historyRange('date', now, '2026-11-30')).toEqual({ from: new Date(2026, 10, 30).toISOString(), to: new Date(2026, 11, 1).toISOString() })
    expect(historyRange('all', now)).toEqual({ from: null, to: null })
  })

  it('writes payment and status', () => {
    expect(paymentText({ paymentMethod: 'upi', paymentSplit: null })).toBe('UPI')
    expect(paymentText({ paymentMethod: 'split', paymentSplit: '[{"method":"cash","amount":100},{"method":"voucher","amount":40}]' })).toBe('Cash ₹100.00 + Gift voucher ₹40.00')
    expect(paymentText({ paymentMethod: 'split', paymentSplit: 'broken' })).toBe('Split')
    expect(paymentText({ paymentMethod: 'split', paymentSplit: '[{"method":"cash","amount":100},{"method":"upi","amount":40}]' }, true)).toBe('Split')
    expect(billStatus({ status: 'cancelled', remainingDue: 0, totalAmount: 10, returnedAmount: 0 }).label).toBe('Cancelled')
    expect(billStatus({ status: 'completed', remainingDue: 100, totalAmount: 100, returnedAmount: 0 })).toEqual({ label: 'Credit ₹100.00', tone: 'warn' })
    expect(billStatus({ status: 'completed', remainingDue: 40, totalAmount: 100, returnedAmount: 0 }).label).toBe('Due ₹40.00')
    expect(billStatus({ status: 'completed', remainingDue: 0, totalAmount: 100, returnedAmount: 100 }).label).toBe('Returned')
    expect(billStatus({ status: 'completed', remainingDue: 0, totalAmount: 100, returnedAmount: 30 }).label).toBe('Part returned')
    expect(billStatus({ status: 'completed', remainingDue: 0, totalAmount: 100, returnedAmount: 0 }).label).toBe('Paid')
    expect(cancelReason('Some note\nCancelled 2026-12-06T10:00:00.000Z: wrong customer')).toBe('wrong customer')
    expect(cancelReason('Cancelled 2026-12-06T10:00:00.000Z')).toBeNull()
    expect(cancelReason(null)).toBeNull()
  })

  it('adds up the takings by method, leaving out cancelled bills', () => {
    expect(shiftTotals([
      { status: 'completed', totalAmount: 100, remainingDue: 0, paymentMethod: 'cash', paymentSplit: null },
      { status: 'completed', totalAmount: 300, remainingDue: 0, paymentMethod: 'split', paymentSplit: '[{"method":"cash","amount":100},{"method":"upi","amount":200}]' },
      { status: 'completed', totalAmount: 80, remainingDue: 80, paymentMethod: 'credit', paymentSplit: null },
      { status: 'completed', totalAmount: 50, remainingDue: 20, paymentMethod: 'upi', paymentSplit: null },
      { status: 'cancelled', totalAmount: 999, remainingDue: 0, paymentMethod: 'cash', paymentSplit: null },
    ])).toEqual({
      bills: 4, total: 530, due: 100,
      byMethod: [{ method: 'upi', label: 'UPI', amount: 230 }, { method: 'cash', label: 'Cash', amount: 200 }],
    })
  })

  it('shows the time, with the day when not today', () => {
    const now = new Date(2026, 11, 7, 15, 30)
    expect(billTime(new Date(2026, 11, 7, 9, 5).toISOString(), now)).toBe('09:05')
    expect(billTime(new Date(2026, 11, 6, 21, 0).toISOString(), now)).toBe('Yesterday 21:00')
    expect(billTime(new Date(2026, 11, 3, 8, 0).toISOString(), now)).toMatch(/^3 Dec, 08:00$/)
    expect(billTime('bad', now)).toBe('—')
  })
})
