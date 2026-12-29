import { describe, expect, it } from 'vitest'
import { mergeError, planCustomerMerge } from '../src/customerMerge'

const keep = { id: 1, name: 'Ammu', phone: '8086734078', creditLimit: 500, outstandingBalance: 120.5, loyaltyPoints: 40, notes: 'Prefers brown bread' }
const dup = { id: 2, name: 'ammu ', email: 'ammu@example.com', address: 'MG Road', creditLimit: 1000, outstandingBalance: 30, loyaltyPoints: 12, notes: 'Pays on the 5th' }
const other = { id: 3, name: 'Ammu K', phone: '7594078114', outstandingBalance: 0, loyaltyPoints: 3, notes: 'Prefers brown bread' }

describe('customer merge', () => {
  it('adds up money owed and points, keeps the highest limit and joins the notes', () => {
    const plan = planCustomerMerge(keep, [dup, other])
    expect(plan.keepId).toBe(1)
    expect(plan.removeIds).toEqual([2, 3])
    expect(plan.set).toMatchObject({ outstandingBalance: 150.5, loyaltyPoints: 55, creditLimit: 1000, notes: 'Prefers brown bread\nPays on the 5th' })
  })
  it('fills empty details on the kept customer but never replaces them', () => {
    const plan = planCustomerMerge(keep, [dup, other])
    expect(plan.set.email).toBe('ammu@example.com')
    expect(plan.set.address).toBe('MG Road')
    expect(plan.set.phone).toBeUndefined()
  })
  it('refuses the walk-in customer and empty choices', () => {
    expect(mergeError(keep, [])).toBeTruthy()
    expect(mergeError(keep, [keep])).toBeTruthy()
    expect(mergeError(keep, [{ id: 9, name: 'Walk-in Customer' }])).toMatch(/walk-in/)
    expect(() => planCustomerMerge(keep, [])).toThrow()
  })
})
