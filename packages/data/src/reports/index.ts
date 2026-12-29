import { splitCgstSgst } from '@shop/core/billing'
import type { ReportRow } from '@shop/core/reportTable'
import type { Ctx } from '../context'
import type { SqlValue } from '../driver'
import { getSettings } from '../settings'
import { expiryReport } from '../stockTasks/expiry'
import { ACCOUNT_REPORTS } from './accounts'
import { SLOW_STOCK_REPORT } from './slowStock'
import { SUPPLIER_REPORTS } from './suppliers'

/*
 * Reports. Each one is a list of plain rows worked out by the database for
 * a range of local days; the column names are the ones the old report table
 * knows (@shop/core/reportTable gives their labels, totals, CSV and Excel).
 * Cancelled bills are left out everywhere. Money is in rupees.
 */

export type ReportGroup = 'sales' | 'gst' | 'customers' | 'stock' | 'suppliers' | 'staff' | 'accounts'

export interface ReportRange {
  /** Local days, YYYY-MM-DD, both included. */
  from: string
  to: string
}

export interface ReportDefinition {
  id: string
  group: ReportGroup
  title: string
  description: string
  /** False for reports of how things stand now (stock value, dues): the dates are not used. */
  usesDates: boolean
  run: (ctx: Ctx, range: ReportRange) => Promise<ReportRow[]>
}

const rs = (paise: number | null | undefined): number => Math.round(paise ?? 0) / 100
const units = (milli: number | null | undefined): number => Math.round(milli ?? 0) / 1000
const span = (range: ReportRange): SqlValue[] => [range.from, `${range.to}T99`]
/** The bills of the range that count. */
const LIVE = "i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.bill_date >= ? AND i.bill_date < ?"

async function salesBy(ctx: Ctx, range: ReportRange, period: string): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ period: string; n: number; total: number; tax: number; discount: number }>(
    `SELECT ${period} AS period, COUNT(*) AS n, SUM(i.total_paise) AS total, SUM(i.tax_paise) AS tax, SUM(i.discount_paise) AS discount FROM invoices i WHERE ${LIVE} GROUP BY 1 ORDER BY 1`,
    span(range),
  )
  return rows.map((r) => ({ period: r.period, invoiceCount: r.n, totalAmount: rs(r.total), totalTax: rs(r.tax), discount: rs(r.discount), averageBill: r.n ? rs(r.total / r.n) : 0 }))
}

async function productSales(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ name: string; category: string | null; qty: number; sales: number; cost: number | null }>(
    `SELECT l.name AS name, c.name AS category, SUM(l.qty_m) AS qty, SUM(l.taxable_paise + l.tax_paise) AS sales, SUM(l.cost_paise * l.qty_m / 1000.0) AS cost
     FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN products p ON p.id = l.product_id LEFT JOIN categories c ON c.id = p.category_id
     WHERE l.deleted_at IS NULL AND ${LIVE} GROUP BY COALESCE(l.product_id, l.name) ORDER BY sales DESC`,
    span(range),
  )
  return rows.map((r) => ({ productName: r.name, categoryName: r.category ?? '', quantitySold: units(r.qty), totalSales: rs(r.sales) }))
}

/** Profit as far as the purchase prices on record tell it: what was paid without GST, less the cost of the goods at the time of sale. */
async function profitBy(ctx: Ctx, range: ReportRange, by: 'product' | 'category'): Promise<ReportRow[]> {
  const key = by === 'product' ? 'COALESCE(l.product_id, l.name)' : "COALESCE(c.id, '')"
  const rows = await ctx.db.all<{ name: string | null; qty: number; taxable: number; cost: number | null }>(
    `SELECT ${by === 'product' ? 'l.name' : 'c.name'} AS name, SUM(l.qty_m) AS qty, SUM(l.taxable_paise) AS taxable, SUM(COALESCE(l.cost_paise, 0) * l.qty_m / 1000.0) AS cost
     FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN products p ON p.id = l.product_id LEFT JOIN categories c ON c.id = p.category_id
     WHERE l.deleted_at IS NULL AND ${LIVE} GROUP BY ${key} ORDER BY SUM(l.taxable_paise) - SUM(COALESCE(l.cost_paise, 0) * l.qty_m / 1000.0) DESC`,
    span(range),
  )
  return rows.map((r) => {
    const profit = r.taxable - (r.cost ?? 0)
    return { [by === 'product' ? 'productName' : 'categoryName']: r.name ?? 'Not in Products', quantitySold: units(r.qty), taxableAmount: rs(r.taxable), cost: rs(r.cost), profit: rs(profit), marginPercent: r.taxable > 0 ? Math.round((profit / r.taxable) * 1000) / 10 : 0 }
  })
}

async function paymentMethods(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ method: string; n: number; amount: number }>(
    `SELECT p.method AS method, COUNT(DISTINCT p.invoice_id) AS n, SUM(p.amount_paise) AS amount FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
     WHERE p.deleted_at IS NULL AND ${LIVE} GROUP BY p.method ORDER BY amount DESC`,
    span(range),
  )
  const credit = await ctx.db.get<{ n: number; amount: number | null }>(`SELECT COUNT(*) AS n, SUM(i.credit_paise) AS amount FROM invoices i WHERE ${LIVE} AND i.credit_paise > 0`, span(range))
  const out: ReportRow[] = rows.map((r) => ({ paymentMethod: r.method, invoiceCount: r.n, totalAmount: rs(r.amount) }))
  if (credit && (credit.amount ?? 0) > 0) out.push({ paymentMethod: 'credit', invoiceCount: credit.n, totalAmount: rs(credit.amount) })
  return out
}

async function byCashier(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ cashier: string | null; n: number; total: number; discount: number; lines: number }>(
    `SELECT i.user_name AS cashier, COUNT(*) AS n, SUM(i.total_paise) AS total, SUM(i.discount_paise) AS discount,
            (SELECT COUNT(*) FROM invoice_items l JOIN invoices j ON j.id = l.invoice_id WHERE j.user_name IS i.user_name AND j.deleted_at IS NULL AND j.status <> 'cancelled' AND j.bill_date >= ? AND j.bill_date < ?) AS lines
     FROM invoices i WHERE ${LIVE} GROUP BY i.user_name ORDER BY total DESC`,
    [...span(range), ...span(range)],
  )
  return rows.map((r) => ({ cashier: r.cashier ?? '', invoiceCount: r.n, totalAmount: rs(r.total), discount: rs(r.discount), averageBill: r.n ? rs(r.total / r.n) : 0, itemsPerBill: r.n ? Math.round((r.lines / r.n) * 10) / 10 : 0 }))
}

async function cancelledBills(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ number: string; bill_date: string; total: number; user_name: string | null; notes: string | null }>(
    "SELECT number, bill_date, total_paise AS total, user_name, notes FROM invoices i WHERE i.deleted_at IS NULL AND i.status = 'cancelled' AND i.bill_date >= ? AND i.bill_date < ? ORDER BY bill_date",
    span(range),
  )
  return rows.map((r) => ({ billNo: r.number, date: r.bill_date.slice(0, 10), amount: rs(r.total), cashier: r.user_name ?? '', reason: (r.notes ?? '').split('\n').find((line) => line.startsWith('Cancelled: '))?.slice(11) ?? '' }))
}

async function gstByRate(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ rate: number; taxable: number; tax: number }>(
    `SELECT l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id
     WHERE l.deleted_at IS NULL AND ${LIVE} GROUP BY l.gst_rate ORDER BY l.gst_rate`,
    span(range),
  )
  return rows.map((r) => ({ gstSlab: r.rate, taxableAmount: rs(r.taxable), ...splitCgstSgst(rs(r.tax)), gstAmount: rs(r.tax), totalAmount: rs(r.taxable + r.tax) }))
}

async function hsnSummary(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ hsn: string | null; unit: string | null; rate: number; qty: number; taxable: number; tax: number; name: string }>(
    `SELECT l.hsn AS hsn, l.unit AS unit, l.gst_rate AS rate, SUM(l.qty_m) AS qty, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax, MIN(l.name) AS name
     FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id WHERE l.deleted_at IS NULL AND ${LIVE} GROUP BY COALESCE(l.hsn, ''), COALESCE(l.unit, ''), l.gst_rate ORDER BY 1, 3`,
    span(range),
  )
  return rows.map((r) => ({ hsn: r.hsn ?? '', description: r.hsn ? '' : 'No HSN code', unit: r.unit ?? '', quantity: units(r.qty), gstSlab: r.rate, taxableAmount: rs(r.taxable), ...splitCgstSgst(rs(r.tax)), totalValue: rs(r.taxable + r.tax) }))
}

async function customerSales(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ name: string | null; n: number; total: number; credit: number; last: string }>(
    `SELECT c.name AS name, COUNT(*) AS n, SUM(i.total_paise) AS total, SUM(i.credit_paise) AS credit, MAX(i.bill_date) AS last
     FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id WHERE ${LIVE} GROUP BY i.customer_id ORDER BY total DESC`,
    span(range),
  )
  return rows.map((r) => ({ customerName: r.name ?? 'Walk-in', invoiceCount: r.n, totalAmount: rs(r.total), due: rs(r.credit), lastVisit: r.last.slice(0, 10) }))
}

/** What each customer owes today, split by how old the debt is (payments go to the oldest debt first). */
async function duesByAge(ctx: Ctx, _range: ReportRange): Promise<ReportRow[]> {
  const today = ctx.now().getTime()
  const owing = await ctx.db.all<{ id: string; name: string; phone: string | null }>(
    'SELECT c.id, c.name, c.phone FROM customers c JOIN customer_balances b ON b.customer_id = c.id WHERE c.deleted_at IS NULL AND b.total > 0 ORDER BY b.total DESC',
  )
  const out: ReportRow[] = []
  for (const customer of owing) {
    const rows = await ctx.db.all<{ amount_paise: number; at: string; kind: string }>('SELECT amount_paise, at, kind FROM customer_ledger WHERE customer_id = ? AND deleted_at IS NULL ORDER BY at, id', [customer.id])
    // A plus payment row is a payment taken back and an undone write-off puts an old debt back: they lower what was paid, they are not new debts.
    const undoes = (r: { amount_paise: number; kind: string }) => r.amount_paise > 0 && (r.kind === 'payment' || r.kind === 'write_off_undone')
    let paid = rows.reduce((sum, r) => sum + (r.amount_paise < 0 || undoes(r) ? -r.amount_paise : 0), 0)
    const buckets = [0, 0, 0, 0]
    let bills = 0
    let oldest = ''
    for (const row of rows) {
      if (row.amount_paise <= 0 || undoes(row)) continue
      const used = Math.min(paid, row.amount_paise)
      paid -= used
      const left = row.amount_paise - used
      if (left <= 0) continue
      bills += 1
      if (!oldest) oldest = row.at.slice(0, 10)
      const age = Math.floor((today - new Date(row.at).getTime()) / 86_400_000)
      buckets[age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3] += left
    }
    out.push({ customerName: customer.name, phone: customer.phone ?? '', totalDue: rs(buckets[0] + buckets[1] + buckets[2] + buckets[3]), days0to30: rs(buckets[0]), days31to60: rs(buckets[1]), days61to90: rs(buckets[2]), over90: rs(buckets[3]), bills, oldestBill: oldest })
  }
  return out
}

async function stockValue(ctx: Ctx, _range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ name: string; category: string; size: string | null; colour: string | null; stock: number | null; cost: number; price: number }>(
    `SELECT p.name, c.name AS category, p.size, p.colour, s.total AS stock, p.purchase_price_paise AS cost, p.selling_price_paise AS price
     FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN stock_levels s ON s.product_id = p.id
     WHERE p.deleted_at IS NULL AND p.track_stock = 1 AND COALESCE(s.total, 0) <> 0 ORDER BY c.name, p.name`,
  )
  return rows.map((r) => ({ productName: [r.name, r.size, r.colour].filter(Boolean).join(' '), categoryName: r.category, stockQty: units(r.stock), purchasePrice: rs(r.cost), valueAtCost: rs(((r.stock ?? 0) * r.cost) / 1000), valueAtPrice: rs(((r.stock ?? 0) * r.price) / 1000) }))
}

async function lowStock(ctx: Ctx, _range: ReportRange): Promise<ReportRow[]> {
  const settings = await getSettings(ctx)
  const rows = await ctx.db.all<{ name: string; category: string; size: string | null; colour: string | null; stock: number | null; low: number; unit: string }>(
    `SELECT p.name, c.name AS category, p.size, p.colour, s.total AS stock, COALESCE(NULLIF(p.low_stock_m, 0), ?) AS low, p.unit
     FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN stock_levels s ON s.product_id = p.id
     WHERE p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND COALESCE(s.total, 0) <= COALESCE(NULLIF(p.low_stock_m, 0), ?) ORDER BY COALESCE(s.total, 0), p.name`,
    [Math.round(settings.lowStockDefault * 1000), Math.round(settings.lowStockDefault * 1000)],
  )
  return rows.map((r) => ({ productName: [r.name, r.size, r.colour].filter(Boolean).join(' '), categoryName: r.category, stockQty: units(r.stock), lowStockThreshold: units(r.low), unit: r.unit }))
}

/** How each product's stock moved in the range: what it opened with, came in, went out, and closed with. */
async function stockMovement(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const from = new Date(`${range.from}T00:00:00`).toISOString()
  const to = new Date(new Date(`${range.to}T00:00:00`).getTime() + 86_400_000).toISOString()
  const rows = await ctx.db.all<{ name: string; opening: number | null; bought: number | null; sold: number | null; returned: number | null; corrected: number | null }>(
    `SELECT p.name,
            SUM(CASE WHEN m.at < ? THEN m.qty_m ELSE 0 END) AS opening,
            SUM(CASE WHEN m.at >= ? AND m.at < ? AND m.kind IN ('purchase', 'purchase_return') THEN m.qty_m ELSE 0 END) AS bought,
            SUM(CASE WHEN m.at >= ? AND m.at < ? AND m.kind IN ('sale', 'cancel') AND m.ref_table = 'invoices' THEN -m.qty_m ELSE 0 END) AS sold,
            SUM(CASE WHEN m.at >= ? AND m.at < ? AND m.kind = 'sale_return' THEN m.qty_m ELSE 0 END) AS returned,
            SUM(CASE WHEN m.at >= ? AND m.at < ? AND NOT (m.kind IN ('purchase', 'purchase_return', 'sale_return') OR (m.kind IN ('sale', 'cancel') AND m.ref_table = 'invoices')) THEN m.qty_m ELSE 0 END) AS corrected
     FROM stock_movements m JOIN products p ON p.id = m.product_id WHERE m.deleted_at IS NULL AND m.at < ? GROUP BY m.product_id
     HAVING bought <> 0 OR sold <> 0 OR returned <> 0 OR corrected <> 0 ORDER BY p.name`,
    [from, from, to, from, to, from, to, from, to, to],
  )
  return rows.map((r) => ({ productName: r.name, opening: units(r.opening), bought: units(r.bought), sold: units(r.sold), returned: units(r.returned), corrected: units(r.corrected), closing: units((r.opening ?? 0) + (r.bought ?? 0) - (r.sold ?? 0) + (r.returned ?? 0) + (r.corrected ?? 0)) }))
}

async function wastage(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const from = new Date(`${range.from}T00:00:00`).toISOString()
  const to = new Date(new Date(`${range.to}T00:00:00`).getTime() + 86_400_000).toISOString()
  const rows = await ctx.db.all<{ name: string; at: string; qty_m: number; reason: string | null; cost: number | null }>(
    `SELECT p.name, m.at, m.qty_m, m.reason, COALESCE(m.unit_cost_paise, p.purchase_price_paise) AS cost FROM stock_movements m JOIN products p ON p.id = m.product_id
     WHERE m.deleted_at IS NULL AND m.at >= ? AND m.at < ? AND m.qty_m < 0 AND m.kind IN ('wastage', 'adjust', 'count') ORDER BY m.at`,
    [from, to],
  )
  return rows.map((r) => ({ date: r.at.slice(0, 10), productName: r.name, quantity: units(-r.qty_m), reason: r.reason ?? '', valueAtCost: rs((-r.qty_m * (r.cost ?? 0)) / 1000) }))
}

/** Stock lost in the range, at cost: for the profit report. */
export async function wastageValue(ctx: Ctx, range: ReportRange): Promise<number> {
  return (await wastage(ctx, range)).reduce((sum, row) => sum + Number(row.valueAtCost ?? 0), 0)
}

export const SALES_REPORTS: ReportDefinition[] = [
  { id: 'sales-daily', group: 'sales', title: 'Sales by day', description: 'Bills, sales, GST and discounts of each day.', usesDates: true, run: (ctx, range) => salesBy(ctx, range, 'substr(i.bill_date, 1, 10)') },
  { id: 'sales-monthly', group: 'sales', title: 'Sales by month', description: 'One line for each month.', usesDates: true, run: (ctx, range) => salesBy(ctx, range, 'substr(i.bill_date, 1, 7)') },
  { id: 'sales-hourly', group: 'sales', title: 'Sales by hour', description: 'Which hours of the day are busy.', usesDates: true, run: async (ctx, range) => (await salesBy(ctx, range, "substr(i.bill_date, 12, 2) || ':00'")).map(({ period, ...rest }) => ({ hour: period, ...rest })) },
  { id: 'sales-products', group: 'sales', title: 'Sales by product', description: 'What sold and how much, best first.', usesDates: true, run: productSales },
  { id: 'profit-products', group: 'sales', title: 'Profit by product', description: 'Sales without GST less the purchase cost, for each product.', usesDates: true, run: (ctx, range) => profitBy(ctx, range, 'product') },
  { id: 'profit-categories', group: 'sales', title: 'Profit by category', description: 'Sales without GST less the purchase cost, for each category.', usesDates: true, run: (ctx, range) => profitBy(ctx, range, 'category') },
  { id: 'payment-methods', group: 'sales', title: 'Payment methods', description: 'Cash, UPI, card and credit.', usesDates: true, run: paymentMethods },
  { id: 'gst-rates', group: 'gst', title: 'GST by rate', description: 'Taxable value and GST for each rate.', usesDates: true, run: gstByRate },
  { id: 'gst-hsn', group: 'gst', title: 'HSN summary', description: 'Quantity, taxable value and GST for each HSN code, as GSTR-1 asks.', usesDates: true, run: hsnSummary },
  { id: 'customer-sales', group: 'customers', title: 'Sales by customer', description: 'Who bought how much.', usesDates: true, run: customerSales },
  { id: 'customer-dues', group: 'customers', title: 'Customers who owe, by age', description: 'What each customer owes today and how old it is.', usesDates: false, run: duesByAge },
  { id: 'stock-value', group: 'stock', title: 'Stock value', description: 'What is in the shop now, at purchase price and at selling price.', usesDates: false, run: stockValue },
  { id: 'stock-low', group: 'stock', title: 'Low stock', description: 'Products at or below their warning level.', usesDates: false, run: lowStock },
  { id: 'stock-expiry', group: 'stock', title: 'Expiry', description: 'Stock that has expired or will soon, from purchase batches and shelf checks. Quantities are an estimate.', usesDates: false, run: async (ctx) => (await expiryReport(ctx)).map((row) => ({ productName: row.productName, batch: row.batch ?? '', expiryDate: row.expiryDate ?? '', daysLeft: row.daysLeft, quantity: row.quantity, valueAtCost: row.valueAtCost })) },
  { id: 'stock-movement', group: 'stock', title: 'Stock movement', description: 'Opening, bought, sold, returned, corrected and closing stock.', usesDates: true, run: stockMovement },
  { id: 'stock-wastage', group: 'stock', title: 'Stock lost', description: 'Stock taken out without a sale: damaged, lost, used in the shop or short in a count, at cost.', usesDates: true, run: wastage },
  { id: 'staff-cashiers', group: 'staff', title: 'Sales by cashier', description: 'Bills and sales of each person.', usesDates: true, run: byCashier },
  { id: 'staff-cancelled', group: 'staff', title: 'Cancelled bills', description: 'Bills cancelled, by whom and why.', usesDates: true, run: cancelledBills },
]

/** Sales of the range for the profit report: what was paid, the GST in it, and the cost of the goods at the time of sale. */
export async function salesForProfit(ctx: Ctx, range: ReportRange): Promise<{ bills: number; sales: number; tax: number; costOfGoods: number; linesWithoutCost: number }> {
  const bills = await ctx.db.get<{ n: number; total: number | null; tax: number | null }>(`SELECT COUNT(*) AS n, SUM(i.total_paise) AS total, SUM(i.tax_paise) AS tax FROM invoices i WHERE ${LIVE}`, span(range))
  const lines = await ctx.db.get<{ cost: number | null; missing: number | null }>(
    `SELECT SUM(COALESCE(l.cost_paise, 0) * l.qty_m / 1000.0) AS cost, SUM(CASE WHEN COALESCE(l.cost_paise, 0) = 0 THEN 1 ELSE 0 END) AS missing
     FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id WHERE l.deleted_at IS NULL AND ${LIVE}`,
    span(range),
  )
  return { bills: bills?.n ?? 0, sales: rs(bills?.total), tax: rs(bills?.tax), costOfGoods: rs(lines?.cost), linesWithoutCost: lines?.missing ?? 0 }
}

export const REPORT_GROUPS: Array<{ id: ReportGroup; title: string }> = [
  { id: 'accounts', title: 'Accounts' },
  { id: 'sales', title: 'Sales' },
  { id: 'gst', title: 'GST' },
  { id: 'customers', title: 'Customers' },
  { id: 'stock', title: 'Stock' },
  { id: 'suppliers', title: 'Suppliers and purchases' },
  { id: 'staff', title: 'Staff' },
]

/** Every report the Reports screen lists. */
export const REPORTS: ReportDefinition[] = [...ACCOUNT_REPORTS, ...SALES_REPORTS, ...SUPPLIER_REPORTS]
export { profitOf, monthsOf, type ProfitFigures } from './accounts'
export * from './packs'
import { B2B_REPORT } from './packs'
// Added here, after everything above exists, because packs.ts itself reads this file.
REPORTS.splice(REPORTS.findIndex((report) => report.id === 'gst-hsn') + 1, 0, B2B_REPORT)
// Slow and old stock sits with the other stock lists, after Low stock.
REPORTS.splice(REPORTS.findIndex((report) => report.id === 'stock-low') + 1, 0, SLOW_STOCK_REPORT)
