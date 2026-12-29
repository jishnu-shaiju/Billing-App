import { describe, expect, it } from 'vitest'
import { supplierScore } from '../src/supplierScore'

const base = { comparedLines: 10, priceRises: 0, lines: 12, datedLines: 0, shortDated: 0, shelfFlags: 0, products: 5, paymentDays: 30 }

describe('supplier score', () => {
  it('gives full marks to a steady supplier', () => {
    expect(supplierScore(base)).toMatchObject({ score: 100, grade: 'A' })
  })
  it('takes points off for rises, short-dated stock, empty shelves and no credit', () => {
    const score = supplierScore({ ...base, priceRises: 3, datedLines: 4, shortDated: 1, shelfFlags: 2, paymentDays: 0 })!
    expect(score.parts.map((part) => part.points)).toEqual([16, 15, 12, 0])
    expect(score).toMatchObject({ score: 43, grade: 'D' })
  })
  it('needs a few purchases first', () => {
    expect(supplierScore({ ...base, lines: 2 })).toBeNull()
  })
})
