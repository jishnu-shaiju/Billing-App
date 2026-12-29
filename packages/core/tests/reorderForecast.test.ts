import { describe, expect, it } from 'vitest'
import { addDays, cleanSeason, expectedDemand, lastYearRatio, reorderReason, seasonOn, suggestOrderQty, weekdayFactors, type SalesSeason } from '../src/reorder'

const FLAT = [1, 1, 1, 1, 1, 1, 1]
const season = (over: Partial<SalesSeason>): SalesSeason => ({ id: 1, name: 'Onam', startDate: '2026-12-20', endDate: '2026-12-26', extraPercent: 50, categoryId: null, ...over })

describe('weekdayFactors', () => {
  it('compares each weekday with the average day, once there are 3 weeks of sales', () => {
    // Saturdays and Sundays sell twice the weekdays.
    const sales = [2000, 1000, 1000, 1000, 1000, 1000, 2000].map((value) => value * 4)
    const days = [4, 4, 4, 4, 4, 4, 4]
    const factors = weekdayFactors(sales, days)
    expect(factors[0]).toBeCloseTo(1.56, 2)
    expect(factors[1]).toBeCloseTo(0.78, 2)
    expect(weekdayFactors(sales, [2, 2, 2, 2, 2, 2, 2])).toEqual(FLAT)
  })

  it('keeps each factor between 0.5 and 2, and 1 for a weekday with no sales days', () => {
    const factors = weekdayFactors([100, 100, 100, 100, 100, 100, 10000], [4, 4, 4, 4, 4, 4, 4])
    expect(factors[6]).toBe(2)
    expect(factors[0]).toBe(0.5)
    expect(weekdayFactors([0, 500, 500, 500, 500, 500, 500], [0, 4, 4, 4, 4, 4, 4])[0]).toBe(1)
  })
})

describe('seasons', () => {
  it('a season covers its days, for every product or one category; the biggest wins', () => {
    const list = [season({ id: 1, extraPercent: 30 }), season({ id: 2, name: 'Onam cakes', categoryId: 7, extraPercent: 200 })]
    expect(seasonOn(list, '2026-12-19', 7)).toBeNull()
    expect(seasonOn(list, '2026-12-20', 7)?.name).toBe('Onam cakes')
    expect(seasonOn(list, '2026-12-26', 3)?.name).toBe('Onam')
    expect(seasonOn(list, '2026-12-27', 3)).toBeNull()
  })

  it('checks what is typed', () => {
    expect(cleanSeason({ name: ' Onam ', startDate: '2026-08-20', endDate: '2026-08-30', extraPercent: 40, categoryId: '' }))
      .toEqual({ name: 'Onam', startDate: '2026-08-20', endDate: '2026-08-30', extraPercent: 40, categoryId: null })
    expect(() => cleanSeason({ name: '', startDate: '2026-08-20', endDate: '2026-08-30', extraPercent: 40 })).toThrow(/name/)
    expect(() => cleanSeason({ name: 'X', startDate: '2026-08-30', endDate: '2026-08-20', extraPercent: 40 })).toThrow(/before/)
    expect(() => cleanSeason({ name: 'X', startDate: '2026-01-01', endDate: '2026-06-01', extraPercent: 40 })).toThrow(/3 months/)
    expect(() => cleanSeason({ name: 'X', startDate: '2026-08-20', endDate: '2026-08-30', extraPercent: 0 })).toThrow(/percent/)
    expect(() => cleanSeason({ name: 'X', startDate: '2026-08-20', endDate: '2026-08-30', extraPercent: 12.5 })).toThrow(/percent/)
    expect(() => cleanSeason({ name: 'X', startDate: '20-08-2026', endDate: '2026-08-30', extraPercent: 10 })).toThrow(/day/)
    expect(cleanSeason({ name: 'Rain', startDate: '2026-07-01', endDate: '2026-07-31', extraPercent: -20, categoryId: 4 }).categoryId).toBe(4)
  })
})

describe('lastYearRatio', () => {
  it('compares last year\'s same weeks with the weeks before them, when there is enough to go on', () => {
    // 14 days at 3 a day vs 56 days at 1 a day.
    expect(lastYearRatio(42, 56, 14, 56)).toBe(3)
    expect(lastYearRatio(28, 56, 14, 56)).toBe(2)
    expect(lastYearRatio(15, 56, 14, 56)).toBeNull()
    expect(lastYearRatio(1, 56, 14, 56)).toBe(0.5)
    expect(lastYearRatio(10, 4, 14, 56)).toBeNull()
  })
})

describe('expectedDemand', () => {
  const today = '2026-12-19' // a Saturday

  it('without patterns it is the 30-day rate', () => {
    const demand = expectedDemand({ sold30: 30, weekday: FLAT, seasons: [], today })
    expect(demand).toEqual({ week: 7, cover: 14, notes: [] })
  })

  it('counts the weekdays ahead', () => {
    const weekend = [1.5, 0.8, 0.8, 0.8, 0.8, 0.8, 1.5]
    const demand = expectedDemand({ sold30: 30, weekday: weekend, seasons: [], today })
    // Two Saturdays and two Sundays in the 14 days: 4 × 1.5 + 10 × 0.8.
    expect(demand.cover).toBe(14)
    expect(demand.week).toBeCloseTo(1.5 + 1.5 + 5 * 0.8, 5)
    expect(demand.notes).toEqual(['Saturdays and Sundays sell 50% more'])
  })

  it('a season raises its days; last year raises the other days', () => {
    const demand = expectedDemand({ sold30: 30, weekday: FLAT, seasons: [season({ startDate: '2026-12-24', endDate: '2026-12-25', extraPercent: 100 })], lastYear: 2, today })
    // 2 season days at ×2, 12 other days at last year's ×2 as well.
    expect(demand.cover).toBe(28)
    expect(demand.notes).toEqual(['Onam: +100%', 'Last year these weeks sold 2× usual'])
    const quieter = expectedDemand({ sold30: 30, weekday: FLAT, seasons: [season({ startDate: '2026-12-19', endDate: '2027-01-10', extraPercent: -50, name: 'Rain' })], today })
    expect(quieter.cover).toBe(7)
    expect(quieter.notes).toEqual(['Rain: -50%'])
  })

  it('no notes for a product that does not sell', () => {
    expect(expectedDemand({ sold30: 0, weekday: [2, 1, 1, 1, 1, 1, 1], seasons: [season({})], lastYear: 2, today })).toEqual({ week: 0, cover: 0, notes: [] })
  })

  it('reason and quantity follow the expected sales', () => {
    // 30 a month, 10 in stock: fine on the plain rate, but a festival week doubles sales.
    const plain = { stockQty: 10, sold30: 30, lowLevel: 2 }
    expect(reorderReason(plain)).toBeNull()
    const demand = expectedDemand({ sold30: 30, weekday: FLAT, seasons: [season({ startDate: today, endDate: addDays(today, 6), extraPercent: 100 })], today })
    expect(demand.week).toBe(14)
    const busy = { ...plain, forecastWeek: demand.week, forecastCover: demand.cover }
    expect(reorderReason(busy)).toBe('running-out')
    expect(suggestOrderQty(busy)).toBe(21 - 10)
  })
})
