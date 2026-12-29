import { describe, expect, it } from 'vitest'
import {
  budgetState,
  cleanCounts,
  closeReminderDue,
  countsTotal,
  differenceByHolder,
  isClockTime,
  isFromSafe,
  paymentCheck,
  reasonKey,
} from '../src/cashRegister'

describe('note counts', () => {
  it('keeps only whole, positive counts of known notes', () => {
    expect(cleanCounts({ 500: 2, 200: '3', 100: -1, 50: 1.5, 7: 4, 10: 0 })).toEqual({ 500: 2, 200: 3 })
    expect(cleanCounts(null)).toEqual({})
    expect(cleanCounts('500')).toEqual({})
    expect(cleanCounts({ 1: 100_001 })).toEqual({})
  })

  it('adds up notes and coins', () => {
    expect(countsTotal({ 500: 2, 20: 3, 1: 4 })).toBe(1064)
    expect(countsTotal({})).toBe(0)
  })
})

describe('differenceByHolder', () => {
  it('gives each person only the change since the count before', () => {
    expect(differenceByHolder([
      { holder: 'Asha', difference: -50 },
      { holder: 'Ravi', difference: -80 },
    ])).toEqual([{ holder: 'Asha', difference: -50 }, { holder: 'Ravi', difference: -30 }])
  })

  it('works in paise without float drift', () => {
    const result = differenceByHolder([{ holder: 'A', difference: 0.1 }, { holder: 'B', difference: 0.3 }])
    expect(result[1].difference).toBe(0.2)
  })

  it('a later count can make up an earlier shortage', () => {
    expect(differenceByHolder([{ holder: 'A', difference: -20 }, { holder: 'B', difference: 0 }])).toEqual([
      { holder: 'A', difference: -20 },
      { holder: 'B', difference: 20 },
    ])
  })
})

describe('closeReminderDue', () => {
  const now = new Date(2026, 11, 11, 22, 30)

  it('is due after the reminder time on the same day', () => {
    expect(closeReminderDue(new Date(2026, 11, 11, 8, 0).toISOString(), '22:00', now)).toBe(true)
    expect(closeReminderDue(new Date(2026, 11, 11, 8, 0).toISOString(), '23:00', now)).toBe(false)
  })

  it('is due for a day opened on an earlier date, even with no time set', () => {
    expect(closeReminderDue(new Date(2026, 11, 10, 8, 0).toISOString(), '', now)).toBe(true)
  })

  it('is not due with no open day, a bad date or the reminder off', () => {
    expect(closeReminderDue(null, '22:00', now)).toBe(false)
    expect(closeReminderDue('not a date', '22:00', now)).toBe(false)
    expect(closeReminderDue(new Date(2026, 11, 11, 8, 0).toISOString(), '', now)).toBe(false)
  })
})

describe('small rules', () => {
  it('checks clock times', () => {
    expect(isClockTime('22:00')).toBe(true)
    expect(isClockTime('09:05')).toBe(true)
    expect(isClockTime('24:00')).toBe(false)
    expect(isClockTime('9:00')).toBe(false)
    expect(isClockTime('')).toBe(false)
  })

  it('matches reasons ignoring case and outer spaces', () => {
    expect(reasonKey('  Tea & Snacks ')).toBe('tea & snacks')
    expect(isFromSafe(' from SAFE ')).toBe(true)
    expect(isFromSafe('Safe drop')).toBe(false)
  })

  it('budget state: ok, near from 80%, over past the limit', () => {
    expect(budgetState({ limit: 1000, spent: 500 })).toBe('ok')
    expect(budgetState({ limit: 1000, spent: 800 })).toBe('near')
    expect(budgetState({ limit: 1000, spent: 1000 })).toBe('near')
    expect(budgetState({ limit: 1000, spent: 1000.01 })).toBe('over')
    expect(budgetState({ limit: 0, spent: 50 })).toBe('ok')
  })
})

describe('paymentCheck', () => {
  const summary = { salesByMethod: { cash: 900, upi: 1200.5, card: 300 }, collectedByMethod: { upi: 100 } }

  it('compares the UPI app and card machine with sales plus dues collected', () => {
    expect(paymentCheck(summary, { upi: 1300.5, card: 250 })).toEqual([
      { method: 'upi', system: 1300.5, reported: 1300.5, difference: 0 },
      { method: 'card', system: 300, reported: 250, difference: -50 },
    ])
  })

  it('leaves a total that was not typed as null', () => {
    const [upi, card] = paymentCheck({ salesByMethod: {} }, { upi: null })
    expect(upi).toEqual({ method: 'upi', system: 0, reported: null, difference: null })
    expect(card.difference).toBeNull()
  })
})
