import { describe, expect, it } from 'vitest'
import { checkRowPrice, rupeesShort, salesTrend, sparkPoints, stockValueTotals } from '../src/productRow'

describe('products list row helpers', () => {
  it('adds up the stock value at cost and at selling price', () => {
    expect(stockValueTotals([
      { stockQty: 10, purchasePrice: 20, sellingPrice: 25, active: 1 },
      { stockQty: 2.5, purchasePrice: 0, sellingPrice: 100, active: 1 },
      { stockQty: -3, purchasePrice: 10, sellingPrice: 12, active: 1 },
      { stockQty: 5, purchasePrice: 10, sellingPrice: 12, active: 0 },
    ])).toEqual({ atCost: 200, atSelling: 500, inStock: 2, noCost: 1 })
  })

  it('writes rupees in Indian style, short when asked', () => {
    expect(rupeesShort(1234567)).toBe('₹12,34,567')
    expect(rupeesShort(1234567, true)).toBe('₹12.3 L')
    expect(rupeesShort(23456789, true)).toBe('₹2.3 Cr')
    expect(rupeesShort(9500.4, true)).toBe('₹9,500')
  })

  it('draws the sales line and works out the trend', () => {
    expect(sparkPoints([0, 2, 4], 10, 10)).toBe('0,9.5 5,5 10,0.5')
    expect(sparkPoints([0, 0], 10, 10)).toBe('0,9.5 10,9.5')
    expect(sparkPoints([], 10, 10)).toBe('')
    expect(salesTrend([1, 1, 1, 1, 2, 2, 2, 2])).toBe(100)
    expect(salesTrend([0, 0, 1, 0])).toBeNull()
    expect(salesTrend([0, 0, 3, 3])).toBeNull()
  })

  it('checks a price typed into the row', () => {
    const product = { mrp: 50, purchasePrice: 30 }
    expect(checkRowPrice('45.5', product)).toEqual({ price: 45.5, error: null, warning: null })
    expect(checkRowPrice('₹ 45', product).price).toBe(45)
    expect(checkRowPrice('51', product).error).toMatch(/MRP/)
    expect(checkRowPrice('25', product).warning).toMatch(/Below the cost/)
    expect(checkRowPrice('4.555', product).error).toMatch(/amount/)
    expect(checkRowPrice('0', product).error).toMatch(/more than/)
    expect(checkRowPrice('', product).error).toBeTruthy()
    expect(checkRowPrice('2000000', {}).error).toMatch(/at most/)
  })
})
