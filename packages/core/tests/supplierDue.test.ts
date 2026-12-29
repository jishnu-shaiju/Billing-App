import { describe, expect, it } from 'vitest'
import { oldestUnpaid, similarSupplierNames, supplierDue, supplierIssues, supplierNameKey } from '../src/supplierDue'

describe('oldestUnpaid', () => {
  const bills = [{ date: '2026-11-20', amount: 1000 }, { date: '2026-11-28', amount: 2397.19 }, { date: null, amount: 0 }]
  it('counts payments against the oldest bills first', () => {
    expect(oldestUnpaid(bills, 0)).toBe('2026-11-20')
    expect(oldestUnpaid(bills, 1000)).toBe('2026-11-28')
    expect(oldestUnpaid(bills, 3397.19)).toBeNull()
  })
  it('puts the opening balance before every bill', () => {
    expect(oldestUnpaid([{ date: '2026-11-20', amount: 100 }, { date: null, amount: 50 }], 20)).toBe('opening')
    expect(oldestUnpaid([{ date: '2026-11-20', amount: 100 }, { date: null, amount: 50 }], 50)).toBe('2026-11-20')
  })
})

describe('supplierDue', () => {
  const today = new Date(2026, 11, 10)
  it('says late, soon or fine from the payment days', () => {
    expect(supplierDue('2026-11-13', 397.19, 15, today)).toMatchObject({ state: 'late', days: -12, label: '12 days late', dueDate: '2026-11-28' })
    expect(supplierDue('2026-11-28', 200, 15, today)).toMatchObject({ state: 'soon', days: 3, label: 'Due in 3 days' })
    expect(supplierDue('2026-12-07', 78.75, 15, today)).toMatchObject({ state: 'ok', label: 'Due in 12 days' })
    expect(supplierDue('2026-11-25', 10, 15, today).label).toBe('Due today')
  })
  it('without terms, says how long it has been owed', () => {
    expect(supplierDue('2026-12-01', 50, 0, today)).toMatchObject({ state: 'no-terms', label: 'Owed for 9 days' })
  })
  it('says nothing when nothing is owed', () => {
    expect(supplierDue(null, 0, 15, today).state).toBe('none')
    expect(supplierDue('2026-12-01', 0, 15, today).state).toBe('none')
  })
})

describe('supplier problems', () => {
  const list = [
    { name: 'Fresh Farms Pvt. Ltd.', phone: '9820002222', gstin: '27AAPFU0939F1ZV' },
    { name: 'fresh farms', email: 'a@b.com' },
    { name: 'Kerala Spices & Co' },
  ]
  const similar = similarSupplierNames(list)
  it('spots the same supplier written twice', () => {
    expect(supplierNameKey('M/s. Fresh Farms Pvt Ltd')).toBe('freshfarms')
    expect(supplierIssues(list[0], similar).map((i) => i.code)).toEqual(['similar-name'])
    expect(supplierIssues(list[1], similar).map((i) => i.code)).toEqual(['similar-name', 'no-gstin'])
  })
  it('flags no phone and no email', () => {
    expect(supplierIssues(list[2], similar).map((i) => i.code)).toEqual(['no-contact', 'no-gstin'])
  })
})
