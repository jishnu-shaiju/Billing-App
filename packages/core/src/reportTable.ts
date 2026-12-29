import type { XlsxSheet } from './xlsx'

export type ReportRow = Record<string, string | number | null | undefined>

const LABELS: Record<string, string> = {
  period: 'Period',
  invoiceCount: 'Invoices',
  totalAmount: 'Total amount',
  totalTax: 'Total tax',
  gstSlab: 'GST %',
  gstAmount: 'GST amount',
  taxableAmount: 'Taxable amount',
  productName: 'Product',
  quantitySold: 'Qty sold',
  totalSales: 'Sales',
  customerName: 'Customer',
  invoiceNumber: 'Invoice no.',
  purchaseDate: 'Purchase date',
  supplierName: 'Supplier',
  createdAt: 'Created',
  purchasePrice: 'Purchase price',
  quantity: 'Quantity',
  valuation: 'Value',
  reorderLevel: 'Reorder level',
  lowStockThreshold: 'Low-stock level',
  paymentMethod: 'Payment',
  cgst: 'CGST',
  sgst: 'SGST',
  igst: 'IGST',
  hsn: 'HSN',
  description: 'Description',
  unit: 'Unit',
  totalValue: 'Total value',
  gstin: 'GSTIN',
  invoiceDate: 'Invoice date',
  invoiceValue: 'Invoice value',
  placeOfSupply: 'Place of supply',
  returnNumber: 'Credit note no.',
  returnDate: 'Return date',
  dueAdjusted: 'Adjusted against due',
  refundAmount: 'Refunded',
  refundMethod: 'Refund method',
  reason: 'Reason',
  batchNo: 'Batch',
  expiryDate: 'Expiry date',
  daysLeft: 'Days left',
  quantityLeft: 'Qty left (est.)',
  valueAtCost: 'Value at cost',
  openingBalance: 'Opening balance',
  purchased: 'Purchased',
  paid: 'Paid',
  balance: 'Owed',
  lastPurchase: 'Last purchase',
  lastPayment: 'Last payment',
  paidDate: 'Paid on',
  amount: 'Amount',
  reference: 'Reference',
  purchaseRef: 'Against bill',
  createdBy: 'Entered by',
  averageBill: 'Average bill',
  hour: 'Hour',
  categoryName: 'Category',
  cost: 'Cost (est.)',
  profit: 'Profit (est.)',
  marginPercent: 'Margin %',
  source: 'Given as',
  totalDue: 'Total due',
  days0to30: '0–30 days',
  days31to60: '31–60 days',
  days61to90: '61–90 days',
  over90: 'Over 90 days',
  bills: 'Bills',
  oldestBill: 'Oldest bill',
  lastVisit: 'Last visit',
  opening: 'Opening',
  bought: 'Bought',
  sold: 'Sold',
  returned: 'Returned',
  corrected: 'Corrections',
  closing: 'Closing',
  cashier: 'Cashier',
  itemsPerBill: 'Items per bill',
  discount: 'Discount',
  approvedBy: 'Approved by',
  valueAtPrice: 'Value at selling price',
  stockQty: 'Stock',
  billNo: 'Bill no.',
  date: 'Date',
  time: 'Time',
  unitPrice: 'Price',
  due: 'Due',
  offer: 'Offer',
  lines: 'Lines',
  previous: 'Period before',
  changePercent: 'Change',
}

/** Money columns: shown with 2 decimals and right-aligned. */
const MONEY = new Set(['totalAmount', 'totalTax', 'gstAmount', 'taxableAmount', 'totalSales', 'purchasePrice', 'valuation', 'cgst', 'sgst', 'igst', 'totalValue', 'invoiceValue', 'dueAdjusted', 'refundAmount', 'valueAtCost', 'openingBalance', 'purchased', 'paid', 'balance', 'amount', 'averageBill', 'cost', 'profit', 'totalDue', 'days0to30', 'days31to60', 'days61to90', 'over90', 'discount', 'valueAtPrice', 'unitPrice', 'due', 'netSales', 'costOfGoods', 'stockLost', 'expenses', 'salaries'])
/** Columns whose sum is meaningful, shown in the totals row. */
// invoiceValue is left out: a B2B invoice with two GST rates has two rows.
const SUMMABLE = new Set(['invoiceCount', 'totalAmount', 'totalTax', 'gstAmount', 'taxableAmount', 'quantitySold', 'totalSales', 'valuation', 'cgst', 'sgst', 'igst', 'totalValue', 'dueAdjusted', 'refundAmount', 'valueAtCost', 'openingBalance', 'purchased', 'paid', 'balance', 'amount', 'cost', 'profit', 'totalDue', 'days0to30', 'days31to60', 'days61to90', 'over90', 'bills', 'discount', 'valueAtPrice', 'bought', 'sold', 'returned', 'corrected', 'due', 'netSales', 'costOfGoods', 'stockLost', 'expenses', 'salaries', 'entries'])

export function columnLabel(key: string): string {
  if (LABELS[key]) return LABELS[key]
  const words = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export const isMoneyColumn = (key: string) => MONEY.has(key)
export const isNumericColumn = (key: string, rows: ReportRow[]) =>
  MONEY.has(key) || SUMMABLE.has(key) || (rows.length > 0 && rows.every((row) => row[key] === null || row[key] === undefined || typeof row[key] === 'number'))

/** Internal ids are left out of the on-screen table (they stay in the CSV). */
export function visibleColumns(rows: ReportRow[]): string[] {
  if (!rows.length) return []
  return Object.keys(rows[0]).filter((key) => !/^id$|Id$/.test(key))
}

export function formatCell(key: string, value: ReportRow[string]): string {
  if (value === null || value === undefined || value === '') return '—'
  if (MONEY.has(key) && Number.isFinite(Number(value))) {
    return Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }
  if (typeof value === 'number' && !Number.isInteger(value)) return String(Math.round(value * 1000) / 1000)
  return String(value)
}

/** Sums of the summable columns present in the report. */
export function columnTotals(rows: ReportRow[]): Record<string, number> {
  const totals: Record<string, number> = {}
  if (!rows.length) return totals
  for (const key of Object.keys(rows[0])) {
    if (!SUMMABLE.has(key)) continue
    totals[key] = Math.round(rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0) * 100) / 100
  }
  return totals
}

const UTF8_BOM = String.fromCharCode(0xfeff)

/**
 * CSV that opens correctly in Excel: every value quoted (commas and quotes in
 * names do not break columns), a UTF-8 byte-order mark (Malayalam text), and
 * text starting with = + - @ prefixed with ' so Excel does not run it as a formula.
 */
export function toCsv(rows: ReportRow[]): string {
  if (!rows.length) return ''
  const keys = Object.keys(rows[0])
  const cell = (value: ReportRow[string]) => {
    if (value === null || value === undefined) return '""'
    let text = String(value)
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return `"${text.replace(/"/g, '""')}"`
  }
  const lines = [keys.map((key) => cell(columnLabel(key))).join(','), ...rows.map((row) => keys.map((key) => cell(row[key])).join(','))]
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`
}

/**
 * One Excel sheet for a report: the visible columns with their labels,
 * money columns formatted, a totals row, and title lines above.
 */
export function reportSheet(name: string, rows: ReportRow[], title: string[] = []): XlsxSheet {
  const keys = visibleColumns(rows)
  const totals = columnTotals(rows)
  return {
    name,
    title,
    columns: keys.map((key) => ({ label: columnLabel(key), money: isMoneyColumn(key) })),
    rows: rows.map((row) => keys.map((key) => {
      const value = row[key]
      if (value === null || value === undefined) return ''
      return typeof value === 'number' ? value : String(value)
    })),
    totals: Object.keys(totals).length ? keys.map((key, index) => (key in totals ? totals[key] : index === 0 ? 'Total' : '')) : undefined,
  }
}
