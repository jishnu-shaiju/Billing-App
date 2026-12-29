import { describe, expect, it } from 'vitest'
import { cleanDayMonth, dayMonthText, daysUntil, specialDayText, upcomingSpecialDays, wishText } from '../src/customerDates'

const today = new Date(2026, 11, 6) // 6 Dec 2026

describe('customer special days', () => {
  it('checks day and month', () => {
    expect(cleanDayMonth('3-7')).toBe('03-07')
    expect(cleanDayMonth('02-29')).toBe('02-29')
    expect(cleanDayMonth('')).toBeNull()
    expect(() => cleanDayMonth('02-30')).toThrow(/real day/)
    expect(() => cleanDayMonth('13-01')).toThrow()
    expect(() => cleanDayMonth('1990-03-07')).toThrow()
    expect(dayMonthText('03-07')).toBe('7 Mar')
  })
  it('counts the days to the next one, across the new year', () => {
    expect(daysUntil('12-06', today)).toBe(0)
    expect(daysUntil('12-09', today)).toBe(3)
    expect(daysUntil('01-02', today)).toBe(27)
    expect(daysUntil('12-05', today)).toBe(364)
    expect(daysUntil('02-29', new Date(2027, 1, 20))).toBe(8) // 28 Feb 2027
  })
  it('lists what is coming this week and writes the wish', () => {
    expect(upcomingSpecialDays({ birthday: '12-10', anniversary: '12-06' }, today)).toEqual([{ kind: 'anniversary', days: 0 }, { kind: 'birthday', days: 4 }])
    expect(upcomingSpecialDays({ birthday: '12-20' }, today)).toEqual([])
    expect(specialDayText({ kind: 'birthday', days: 1 })).toBe('Birthday tomorrow')
    expect(wishText('birthday', 'Reena Patel', 'Asha Stores')).toBe('Happy birthday, Reena! 🎂 Wishing you a wonderful year. — Asha Stores')
  })
})
