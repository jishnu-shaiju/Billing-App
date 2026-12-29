import { describe, expect, it } from 'vitest'
import { aiQuestionsText, cleanSavedReport, periodStart, reportFileName, scheduleDue } from '../src/savedReports'

describe('saved reports', () => {
  it('keeps only the filters the report has, and needs a folder for a schedule', () => {
    const clean = cleanSavedReport({ name: '  Daily   cash ', reportType: 'daily-sales', preset: 'yesterday', schedule: 'none', format: 'xlsx', filters: { paymentMethod: 'cash', supplierId: 4 } })
    expect(clean).toMatchObject({ name: 'Daily cash', filters: { paymentMethod: 'cash' } })
    expect(clean.filters).not.toHaveProperty('supplierId')
    expect(() => cleanSavedReport({ name: 'x', reportType: 'daily-sales', preset: 'yesterday', schedule: 'daily', format: 'xlsx' })).toThrow(/folder/)
    expect(() => cleanSavedReport({ name: 'x', reportType: 'nope', preset: 'yesterday' })).toThrow(/report/)
    expect(() => cleanSavedReport({ name: 'x', reportType: 'detailed', preset: 'yesterday' })).toThrow(/report/)
    expect(() => cleanSavedReport({ name: 'x', reportType: 'gst', preset: 'someday' })).toThrow(/date range/)
  })

  it('is due once a day, week (from Monday) or month', () => {
    const wed = new Date(2026, 11, 9, 10) // Wednesday 9 Dec 2026
    expect(periodStart('weekly', wed)).toBe('2026-12-07')
    expect(periodStart('monthly', wed)).toBe('2026-12-01')
    expect(scheduleDue('none', null, wed)).toBe(false)
    expect(scheduleDue('daily', null, wed)).toBe(true)
    expect(scheduleDue('daily', new Date(2026, 11, 9, 8).toISOString(), wed)).toBe(false)
    expect(scheduleDue('daily', new Date(2026, 11, 8, 23).toISOString(), wed)).toBe(true)
    expect(scheduleDue('weekly', new Date(2026, 11, 7, 9).toISOString(), wed)).toBe(false)
    expect(scheduleDue('weekly', new Date(2026, 11, 6, 9).toISOString(), wed)).toBe(true)
    expect(scheduleDue('monthly', new Date(2026, 10, 30, 9).toISOString(), wed)).toBe(true)
  })

  it('makes safe file names and question text', () => {
    expect(reportFileName('../Sales: cash/UPI', '2026-12-01', '2026-12-31', 'xlsx')).toBe('Sales-cash-UPI_2026-12-01_to_2026-12-31.xlsx')
    expect(reportFileName('മലയാളം', '2026-12-09', '2026-12-09', 'csv')).toBe('report_2026-12-09.csv')
    expect(aiQuestionsText('Customers')).toMatch(/codes[\s\S]*Customers:\n1\. /)
    expect(aiQuestionsText()).toContain('Staff, cash and delivery:')
  })
})
