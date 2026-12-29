import { describe, expect, it } from 'vitest'
import { daysIn, matchPreset, presetRange, previousRange } from '../src/reportDates'

// Wednesday 10 December 2026.
const now = new Date(2026, 11, 10, 15, 0)

describe('report date presets', () => {
  it('days, weeks (Monday first) and months', () => {
    expect(presetRange('today', now)).toEqual({ from: '2026-12-10', to: '2026-12-10' })
    expect(presetRange('yesterday', now)).toEqual({ from: '2026-12-09', to: '2026-12-09' })
    expect(presetRange('thisWeek', now)).toEqual({ from: '2026-12-07', to: '2026-12-10' })
    expect(presetRange('lastWeek', now)).toEqual({ from: '2026-11-30', to: '2026-12-06' })
    expect(presetRange('thisMonth', now)).toEqual({ from: '2026-12-01', to: '2026-12-10' })
    expect(presetRange('lastMonth', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(presetRange('thisWeek', new Date(2026, 11, 13))).toEqual({ from: '2026-12-07', to: '2026-12-13' }) // a Sunday
  })

  it('GST quarters and the April–March financial year', () => {
    expect(presetRange('thisQuarter', now)).toEqual({ from: '2026-10-01', to: '2026-12-10' })
    expect(presetRange('lastQuarter', now)).toEqual({ from: '2026-07-01', to: '2026-09-30' })
    expect(presetRange('thisQuarter', new Date(2027, 1, 5))).toEqual({ from: '2027-01-01', to: '2027-02-05' })
    expect(presetRange('lastQuarter', new Date(2027, 1, 5))).toEqual({ from: '2026-10-01', to: '2026-12-31' })
    expect(presetRange('lastQuarter', new Date(2026, 4, 5))).toEqual({ from: '2026-01-01', to: '2026-03-31' })
    expect(presetRange('thisYear', now)).toEqual({ from: '2026-04-01', to: '2026-12-10' })
    expect(presetRange('lastYear', now)).toEqual({ from: '2025-04-01', to: '2026-03-31' })
    expect(presetRange('thisYear', new Date(2027, 2, 31))).toEqual({ from: '2026-04-01', to: '2027-03-31' })
  })

  it('the previous period has the same length; a range is matched back to its preset', () => {
    expect(previousRange({ from: '2026-12-01', to: '2026-12-10' })).toEqual({ from: '2026-11-21', to: '2026-11-30' })
    expect(daysIn({ from: '2026-03-01', to: '2026-03-31' })).toBe(31)
    expect(matchPreset({ from: '2026-11-01', to: '2026-11-30' }, now)).toBe('lastMonth')
    expect(matchPreset({ from: '2026-11-02', to: '2026-11-30' }, now)).toBeNull()
  })
})
