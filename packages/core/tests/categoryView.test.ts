import { describe, expect, it } from 'vitest'
import { hsnProblem, marginColour, previousSales, rollUp, salesTrend } from '../src/categoryView'

const stat = (products: number, sales: number, lowStock = 0, stockValue = 0) => ({ products, sales, lowStock, stockValue })

describe('categoryView', () => {
  it('adds sub-categories into their main category', () => {
    const map = rollUp(
      [{ id: 1 }, { id: 2, parentId: 1 }, { id: 3, parentId: 1 }, { id: 4 }],
      { 1: stat(2, 100, 1, 50), 2: stat(3, 50.5, 0, 20), 3: stat(1, 10, 2, 5), 4: stat(9, 999) },
    )
    expect(map.get(1)).toEqual({ subs: 2, products: 6, sales: 160.5, lowStock: 3, stockValue: 75 })
    expect(map.has(4)).toBe(false)
  })

  it('works out the period before and the change', () => {
    const before = previousSales({ 1: { sales: 300 }, 2: { sales: 50 } }, { 1: { sales: 500 }, 2: { sales: 50 }, 3: { sales: 20 } })
    expect(before).toEqual({ 1: 200, 2: 0, 3: 20 })
    expect(salesTrend(300, 200)).toBe(50)
    expect(salesTrend(100, 200)).toBe(-50)
    expect(salesTrend(100, 0)).toBeNull()
    expect(salesTrend(100, undefined)).toBeNull()
  })

  it('colours margins and checks HSN codes', () => {
    expect(marginColour(null)).toBe('muted')
    expect(marginColour(-2)).toBe('bad')
    expect(marginColour(7)).toBe('warn')
    expect(marginColour(12)).toBe('ok')
    expect(hsnProblem('')).toBeNull()
    expect(hsnProblem('0401')).toBeNull()
    expect(hsnProblem('04012')).toMatch(/4, 6 or 8/)
  })
})
