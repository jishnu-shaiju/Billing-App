import { describe, expect, it } from 'vitest'
import { changePercent, compareRows, compareTotals, searchRows, showCell, sortRows } from '../src/reportCompare'
import { reportDef } from '../src/reportCatalog'
import { reportSheet } from '../src/reportTable'

const def = reportDef('product-sales')!

describe('report comparison', () => {
  it('adds the period before row by row, including products that stopped selling', () => {
    const now = [{ productId: 1, productName: 'Apple', totalSales: 150 }, { productId: 2, productName: 'Pear', totalSales: 40 }]
    const before = [{ productId: 1, productName: 'Apple', totalSales: 100 }, { productId: 3, productName: 'Chips', totalSales: 30 }]
    const rows = compareRows(def, now, before)
    expect(rows).toEqual([
      { productId: 1, productName: 'Apple', totalSales: 150, previous: 100, changePercent: 50 },
      { productId: 2, productName: 'Pear', totalSales: 40, previous: 0, changePercent: null },
      { productId: 0, productName: 'Chips', totalSales: 0, previous: 30, changePercent: -100 },
    ])
    expect(compareTotals(now, before)).toEqual([{ key: 'totalSales', label: 'Sales', now: 190, before: 130, change: 46.2 }])
    expect(changePercent(5, 0)).toBeNull()
    expect(showCell(def, 'changePercent', 50)).toBe('+50%')
    expect(showCell(def, 'previous', 100)).toBe('100.00')
  })

  it('sorts numbers and names with empty cells last, and searches every word', () => {
    const rows = [{ name: 'Pear 10', value: 2 }, { name: 'apple', value: null }, { name: 'Pear 9', value: 11 }]
    expect(sortRows(rows, 'value', 'desc').map((row) => row.value)).toEqual([11, 2, null])
    expect(sortRows(rows, 'name', 'asc').map((row) => row.name)).toEqual(['apple', 'Pear 9', 'Pear 10'])
    expect(searchRows(rows, 'pear 9', ['name'])).toEqual([{ name: 'Pear 9', value: 11 }])
  })

  it('builds an Excel sheet with labels, money columns and totals', () => {
    const sheet = reportSheet('Daily sales', [{ period: '2026-12-01', invoiceCount: 2, totalAmount: 100 }, { period: '2026-12-02', invoiceCount: 1, totalAmount: 50.5 }], ['Shop'])
    expect(sheet.columns).toEqual([{ label: 'Period', money: false }, { label: 'Invoices', money: false }, { label: 'Total amount', money: true }])
    expect(sheet.totals).toEqual(['Total', 3, 150.5])
  })
})
