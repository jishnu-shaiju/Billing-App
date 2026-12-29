import { describe, expect, it } from 'vitest'
import { buildCategoryMonthly, marginAlerts, monthKeys, monthLabel, monthlyCsvRows } from '../src/categoryMonthly'

describe('monthly category margins', () => {
  it('lists the last months oldest first, across a year end', () => {
    expect(monthKeys(3, new Date(2027, 0, 15))).toEqual(['2026-11', '2026-12', '2027-01'])
    expect(monthKeys(99, new Date(2026, 11, 6))).toHaveLength(12)
    expect(monthLabel('2026-11')).toBe('Nov 2026')
  })

  it('builds per-month figures, totals and the change in margin', () => {
    const months = ['2026-10', '2026-11', '2026-12']
    const report = buildCategoryMonthly([
      { categoryId: 1, month: '2026-11', sales: 1000, profit: 150, costedSales: 1000 },
      { categoryId: 1, month: '2026-12', sales: 1000, profit: 100, costedSales: 1000 },
      { categoryId: 2, month: '2026-12', sales: 5000, profit: 600, costedSales: 1000 },
    ], [{ id: 1, name: 'Dairy' }, { id: 2, name: 'Rice' }, { id: 3, name: 'Empty' }], months)
    expect(report.map((entry) => entry.name)).toEqual(['Rice', 'Dairy'])
    const dairy = report[1]
    expect(dairy.months.map((month) => month.marginPercent)).toEqual([null, 15, 10])
    expect(dairy.total).toEqual({ sales: 2000, profit: 250, marginPercent: 12.5 })
    expect(dairy.marginChange).toBe(-5)
    // Too few sales with a purchase price: no margin shown.
    expect(report[0].months[2].marginPercent).toBeNull()
    expect(marginAlerts(report)).toEqual(['Dairy: margin fell from 15% to 10%. Check purchase prices and discounts.'])
    const [rice] = monthlyCsvRows(report, months)
    expect(rice).toMatchObject({ Category: 'Rice', 'Dec 2026 sales': 5000, 'Dec 2026 margin %': null, 'Total sales': 5000 })
  })
})
