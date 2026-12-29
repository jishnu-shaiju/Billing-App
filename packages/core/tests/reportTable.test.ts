import { describe, expect, it } from 'vitest'
import { columnLabel, columnTotals, formatCell, isNumericColumn, toCsv, visibleColumns } from '../src/reportTable'

const BOM = String.fromCharCode(0xfeff)
const daily = [
  { period: '2026-11-01', invoiceCount: 13, totalAmount: 5764.5, totalTax: 0 },
  { period: '2026-11-02', invoiceCount: 2, totalAmount: 1445, totalTax: 12.345 },
]

describe('report table helpers', () => {
  it.each([
    ['invoiceCount', 'Invoices'],
    ['totalAmount', 'Total amount'],
    ['lowStockThreshold', 'Low-stock level'],
    ['someNewField', 'Some new field'],
    ['snake_case_key', 'Snake case key'],
  ])('label for %s', (key, label) => {
    expect(columnLabel(key)).toBe(label)
  })

  it('formats money with 2 decimals and Indian grouping', () => {
    expect(formatCell('totalAmount', 125000)).toBe('1,25,000.00')
    expect(formatCell('totalAmount', 5764.5)).toBe('5,764.50')
    expect(formatCell('period', '2026-11-01')).toBe('2026-11-01')
    expect(formatCell('quantity', 0.1 + 0.2)).toBe('0.3')
    expect(formatCell('customerName', null)).toBe('—')
  })

  it('totals only the columns where a sum makes sense', () => {
    expect(columnTotals(daily)).toEqual({ invoiceCount: 15, totalAmount: 7209.5, totalTax: 12.35 })
    expect(columnTotals([{ productName: 'Rice', purchasePrice: 40, quantity: 3, valuation: 120 }])).toEqual({ valuation: 120 })
  })

  it('hides internal ids from the screen table', () => {
    expect(visibleColumns([{ productId: 1, productName: 'Rice', id: 4, quantity: 2 }])).toEqual(['productName', 'quantity'])
  })

  it('right-aligns number columns', () => {
    expect(isNumericColumn('totalAmount', daily)).toBe(true)
    expect(isNumericColumn('period', daily)).toBe(false)
  })
})

describe('CSV export', () => {
  it('quotes every value so commas and quotes do not break columns', () => {
    const csv = toCsv([{ productName: 'Rice, 5kg "Gold"', totalSales: 300 }])
    expect(csv).toBe(`${BOM}"Product","Sales"\r\n"Rice, 5kg ""Gold""","300"\r\n`)
  })

  it('starts with a UTF-8 BOM so Excel shows Malayalam correctly', () => {
    expect(toCsv([{ productName: 'മുളക്' }]).startsWith(`${BOM}"Product"`)).toBe(true)
  })

  it.each(['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)'])('neutralises spreadsheet formulas in text: %s', (name) => {
    const csv = toCsv([{ customerName: name }])
    expect(csv).toContain(`"'${name.replace(/"/g, '""')}"`)
  })

  it('leaves negative numbers alone', () => {
    expect(toCsv([{ totalAmount: -5 }])).toContain('"-5"')
  })

  it('is empty when there are no rows', () => {
    expect(toCsv([])).toBe('')
  })
})
