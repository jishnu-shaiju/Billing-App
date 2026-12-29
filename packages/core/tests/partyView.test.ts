import { describe, expect, it } from 'vitest'
import { avatarTone, creditUse, dueDays, quickAmounts } from '../src/partyView'
import type { SupplierDue } from '../src/supplierDue'

const due = (state: SupplierDue['state'], dueDate: string | null): SupplierDue => ({ state, dueDate, days: null, label: '' })

describe('partyView', () => {
  it('gives the same avatar colour to the same name', () => {
    expect(avatarTone('Sunil Kumar')).toBe(avatarTone(' sunil kumar '))
    expect(avatarTone('A')).toBeGreaterThanOrEqual(0)
    expect(avatarTone('A')).toBeLessThan(6)
  })

  it('colours the credit bar by how much of the limit is used', () => {
    expect(creditUse(0, 1000)).toEqual({ percent: 0, tone: 'none' })
    expect(creditUse(500, 0)).toEqual({ percent: 0, tone: 'ok' })
    expect(creditUse(500, 1000)).toEqual({ percent: 50, tone: 'ok' })
    expect(creditUse(850, 1000)).toEqual({ percent: 85, tone: 'warn' })
    expect(creditUse(1200, 1000)).toEqual({ percent: 100, tone: 'bad' })
  })

  it('puts supplier payments on the day they fall due, late ones first', () => {
    const today = new Date(2026, 11, 12)
    const days = dueDays([
      { due: due('late', '2026-12-01'), owed: 300 },
      { due: due('soon', '2026-12-12'), owed: 100 },
      { due: due('ok', '2026-12-15'), owed: 250.5 },
      { due: due('ok', '2026-12-30'), owed: 999 }, // after the 7 days
      { due: due('no-terms', null), owed: 50 },
      { due: due('soon', '2026-12-12'), owed: 0 },
    ], today)
    expect(days).toHaveLength(8)
    expect(days[0]).toMatchObject({ key: 'late', amount: 300, count: 1 })
    expect(days[1]).toMatchObject({ key: '2026-12-12', label: 'Today', amount: 100, count: 1 })
    expect(days[2].label).toBe('Tomorrow')
    expect(days.find((day) => day.key === '2026-12-15')).toMatchObject({ amount: 250.5, count: 1 })
    expect(days.reduce((sum, day) => sum + day.count, 0)).toBe(3)
  })

  it('offers quick amounts below what is due', () => {
    expect(quickAmounts(0)).toEqual([])
    expect(quickAmounts(1)).toEqual([{ label: 'Full', value: 1 }])
    expect(quickAmounts(1500).map((item) => item.label)).toEqual(['Full', 'Half', '₹500', '₹1,000'])
    expect(quickAmounts(1500)[1].value).toBe(750)
  })
})
