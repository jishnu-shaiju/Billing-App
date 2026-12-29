import { describe, expect, it } from 'vitest'
import { DEFAULT_LOW_STOCK, effectiveLowStock } from '../src/stockLevel'

describe('effectiveLowStock', () => {
  it("uses the product's own level when it has one", () => {
    expect(effectiveLowStock(12, 5)).toBe(12)
  })
  it('uses the shop default when the product level is 0 or missing', () => {
    expect(effectiveLowStock(0, 8)).toBe(8)
    expect(effectiveLowStock(undefined, 8)).toBe(8)
    expect(effectiveLowStock(null, 0)).toBe(0)
  })
  it('falls back to the built-in default when the shop default is unreadable', () => {
    expect(effectiveLowStock(0, undefined)).toBe(DEFAULT_LOW_STOCK)
    expect(effectiveLowStock(0, -1)).toBe(DEFAULT_LOW_STOCK)
    expect(effectiveLowStock(0, 'x')).toBe(DEFAULT_LOW_STOCK)
  })
})
