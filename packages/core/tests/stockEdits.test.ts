import { describe, expect, it } from 'vitest'
import { parseCell, priceEditError, priceEditWarning, qtyEditError } from '../src/stockEdits'

describe('stock page cells', () => {
  it('reads typed numbers and refuses anything else', () => {
    expect(parseCell(' 12 ')).toBe(12)
    expect(parseCell('1.5')).toBe(1.5)
    expect(parseCell('.5')).toBe(0.5)
    expect(parseCell('')).toBeNaN()
    expect(parseCell('-3')).toBeNaN()
    expect(parseCell('1e3')).toBeNaN()
    expect(parseCell('12abc')).toBeNaN()
  })

  it('checks quantities', () => {
    expect(qtyEditError(0)).toBeNull()
    expect(qtyEditError(1.25)).toBeNull()
    expect(qtyEditError(Number.NaN)).toMatch(/0 or more/)
    expect(qtyEditError(-1)).toMatch(/0 or more/)
    expect(qtyEditError(1.2345)).toMatch(/3 decimals/)
    expect(qtyEditError(1e9)).toMatch(/too large/)
  })

  it('checks prices against zero and the MRP, and warns below cost', () => {
    expect(priceEditError(45, 50)).toBeNull()
    expect(priceEditError(50, 50)).toBeNull()
    expect(priceEditError(50.01, 50)).toMatch(/MRP ₹50.00/)
    expect(priceEditError(0, null)).toMatch(/above ₹0/)
    expect(priceEditError(1.005, null)).toMatch(/2 decimals/)
    expect(priceEditWarning(30, 35)).toMatch(/purchase price ₹35.00/)
    expect(priceEditWarning(40, 35)).toBeNull()
    expect(priceEditWarning(40, 0)).toBeNull()
  })
})
