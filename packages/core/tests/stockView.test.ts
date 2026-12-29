import { describe, expect, it } from 'vitest'
import { DEFAULT_STOCK_COLUMNS, countSummary, groupByCategory, parseStockColumns, shelvesOf, stockStatus, stockTotals, type StockProduct } from '../src/stockView'

const p = (over: Partial<StockProduct>): StockProduct => ({ id: 1, name: 'X', stockQty: 10, purchasePrice: 8, sellingPrice: 10, lowStockThreshold: null, ...over })

describe('stock status and totals', () => {
  it('uses the product level or the shop default', () => {
    expect(stockStatus({ stockQty: 0, lowStockThreshold: null }, 5)).toBe('out')
    expect(stockStatus({ stockQty: 5, lowStockThreshold: null }, 5)).toBe('low')
    expect(stockStatus({ stockQty: 5, lowStockThreshold: 2 }, 5)).toBe('in')
  })

  it('counts and values the stock, leaving negative stock out of the value', () => {
    const totals = stockTotals([
      p({ id: 1, stockQty: 10 }),
      p({ id: 2, stockQty: 2 }),
      p({ id: 3, stockQty: -3 }),
      p({ id: 4, stockQty: 4, purchasePrice: 0, sellingPrice: 5 }),
    ], 3)
    expect(totals).toEqual({ products: 4, inStock: 2, low: 1, out: 1, valueCost: 96, valueSell: 140, noCost: 1 })
  })
})

describe('grouping and counting', () => {
  it('groups by category A–Z with No category last', () => {
    const groups = groupByCategory([
      p({ id: 1, categoryId: 2, categoryName: 'Soap' }),
      p({ id: 2, categoryId: null }),
      p({ id: 3, categoryId: 1, categoryName: 'Atta', stockQty: 1 }),
      p({ id: 4, categoryId: 2, categoryName: 'Soap', stockQty: 5 }),
    ])
    expect(groups.map((g) => [g.name, g.products.length, g.valueCost])).toEqual([['Atta', 1, 8], ['Soap', 2, 120], ['No category', 1, 80]])
  })

  it('sums count differences in units and at cost', () => {
    expect(countSummary([
      { expected: 10, counted: 8, cost: 5 },
      { expected: 2, counted: 3, cost: 4 },
      { expected: 4, counted: 4, cost: 1 },
      { expected: 9, counted: null, cost: 1 },
    ])).toEqual({ counted: 3, total: 4, over: 1, short: 1, units: -1, value: -6 })
  })

  it('reads the saved column choice and lists shelves', () => {
    expect(parseStockColumns('["cost","bogus","value"]')).toEqual(['cost', 'value'])
    expect(parseStockColumns('not json')).toEqual(DEFAULT_STOCK_COLUMNS)
    expect(parseStockColumns('[]')).toEqual([])
    expect(shelvesOf([p({ shelf_location: 'A10' }), p({ shelf_location: 'A2' }), p({ shelf_location: ' ' }), p({ shelf_location: 'A2' })])).toEqual(['A2', 'A10'])
  })
})
