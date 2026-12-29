import { describe, expect, it } from 'vitest'
import { cashierSpeed, cleanStartedAt, durationText } from '../src/cashierSpeed'

const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 11, 6, 10, minute, second)).toISOString()

describe('cashier speed', () => {
  it('uses the median bill time and items per minute, leaving out untimed and very long bills', () => {
    const rows = cashierSpeed([
      { cashier: 'Anu', startedAt: at(0), savedAt: at(1), items: 6 },
      { cashier: 'Anu', startedAt: at(2), savedAt: at(2, 30), items: 3 },
      { cashier: 'Anu', startedAt: at(3), savedAt: at(5), items: 9 },
      { cashier: 'Anu', startedAt: null, savedAt: at(6), items: 4 },
      { cashier: 'Anu', startedAt: at(0), savedAt: at(45), items: 2 },
      { cashier: 'Babu', startedAt: at(0), savedAt: at(0, 40), items: 4 },
      { cashier: null, startedAt: null, savedAt: at(1), items: 1 },
    ])
    expect(rows[0]).toEqual({ cashier: 'Anu', bills: 5, timedBills: 3, items: 24, medianSeconds: 60, itemsPerMinute: 5.1 })
    expect(rows.find((row) => row.cashier === 'Babu')).toMatchObject({ medianSeconds: 40, itemsPerMinute: 6 })
    expect(rows.find((row) => row.cashier === 'Unknown')).toMatchObject({ bills: 1, timedBills: 0, medianSeconds: null, itemsPerMinute: null })
  })

  it('writes durations and checks the start time sent by the till', () => {
    expect(durationText(95)).toBe('1m 35s')
    expect(durationText(40)).toBe('40s')
    expect(durationText(null)).toBe('—')
    const now = new Date(at(30))
    expect(cleanStartedAt(at(20), now)).toBe(at(20))
    expect(cleanStartedAt(at(35), now)).toBeNull()
    expect(cleanStartedAt('2026-12-05T08:00:00.000Z', now)).toBeNull()
    expect(cleanStartedAt('yesterday', now)).toBeNull()
    expect(cleanStartedAt(12345, now)).toBeNull()
  })
})
