import { describe, expect, it } from 'vitest'
import { APPROVAL_TTL_MS, DiscountApprovals, discountNeedsApproval, discountPercent, grossOfLines } from '../src/discountApproval'

describe('discount approval rule', () => {
  it('works out the bill before discounts', () => {
    expect(grossOfLines([{ quantity: 2, unitPrice: 50 }, { quantity: 0.5, unitPrice: 40 }])).toBe(120)
  })
  it('asks only above the limit', () => {
    expect(discountNeedsApproval(10, 100, 10)).toBe(false)
    expect(discountNeedsApproval(10.01, 100, 10)).toBe(true)
    expect(discountNeedsApproval(50, 100, 0)).toBe(false)
    expect(discountNeedsApproval(0, 100, 10)).toBe(false)
    expect(discountNeedsApproval(5, 0, 10)).toBe(true)
    expect(discountPercent(15, 120)).toBe(12.5)
  })
})

describe('approvals kept in the main process', () => {
  it('is used once, covers up to the amount approved, and runs out', () => {
    let now = 1000
    const approvals = new DiscountApprovals(() => now)
    approvals.grant({ cashierId: 3, approverId: 1, approverName: 'Manager', amount: 50 })
    expect(approvals.take(4, 20)).toBeNull()
    expect(approvals.take(3, 60)).toBeNull()
    expect(approvals.take(3, 50)?.approverName).toBe('Manager')
    expect(approvals.take(3, 50)).toBeNull()
    approvals.grant({ cashierId: 3, approverId: 1, approverName: 'Manager', amount: 50 })
    now += APPROVAL_TTL_MS + 1
    expect(approvals.take(3, 10)).toBeNull()
  })
})
