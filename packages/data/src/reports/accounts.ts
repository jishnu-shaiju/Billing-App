import type { ReportRow } from '@shop/core/reportTable'
import { cashMovementReport } from '../cashRegister'
import type { Ctx } from '../context'
import { advancesGiven, advancesPaidBack, salaryPaid } from '../employees'
import { expenseTotals, listExpenses } from '../expenses'
import { salesForProfit, wastageValue, type ReportDefinition, type ReportRange } from './index'

/*
 * Accounts: profit, expenses, cash in and out, sales returns.
 *
 * Profit of a period, as the owner defined it:
 *   sales without GST (less what was returned)
 *   − purchase cost of the goods sold (less the cost of what came back)
 *   − stock lost (taken out without a sale, at cost)
 *   − expenses − salaries and advances paid to staff.
 * A salary typed under Expenses as well would be counted twice; the Salary screen is the place for it.
 * Purchases themselves are not a cost here: goods cost money when they are
 * sold or lost, not when they are bought.
 */

/** As the Expenses screen names them. */
const PAID_FROM: Record<string, string> = { drawer: 'Cash drawer', owner: 'Owner’s pocket', bank: 'Bank', upi: 'UPI' }
const round = (amount: number) => Math.round(amount * 100) / 100
const pad = (n: number) => String(n).padStart(2, '0')

export interface ProfitFigures {
  /** Sales without GST, less returns without GST. */
  netSales: number
  costOfGoods: number
  stockLost: number
  expenses: number
  salaries: number
  profit: number
  /** Lines sold with no purchase price on record: their cost counts as nothing, so the profit shown is too high. */
  linesWithoutCost: number
}

async function returnsOf(ctx: Ctx, range: ReportRange): Promise<{ withoutGst: number; cost: number }> {
  const row = await ctx.db.get<{ taxable: number | null; cost: number | null }>(
    `SELECT SUM(l.taxable_paise) AS taxable, SUM(COALESCE(l.cost_paise, 0) * l.qty_m / 1000.0) AS cost FROM sales_return_items l JOIN sales_returns r ON r.id = l.return_id
     WHERE l.deleted_at IS NULL AND r.deleted_at IS NULL AND r.return_date >= ? AND r.return_date < ?`,
    [range.from, `${range.to}T99`],
  )
  return { withoutGst: Math.round(row?.taxable ?? 0) / 100, cost: Math.round(row?.cost ?? 0) / 100 }
}

export async function profitOf(ctx: Ctx, range: ReportRange): Promise<ProfitFigures> {
  // Staff cost is the money that went to staff: salary handed over, plus advances given, less advances paid back. (An advance taken off a salary is in the advance, not in the salary handed over.)
  const staffCost = async () => (await salaryPaid(ctx, range.from, range.to)) + (await advancesGiven(ctx, range.from, range.to)) - (await advancesPaidBack(ctx, range.from, range.to))
  const [sales, returned, stockLost, expenses, salaries] = await Promise.all([salesForProfit(ctx, range), returnsOf(ctx, range), wastageValue(ctx, range), expenseTotals(ctx, range.from, range.to), staffCost()])
  const netSales = round(sales.sales - sales.tax - returned.withoutGst)
  const costOfGoods = round(sales.costOfGoods - returned.cost)
  return { netSales, costOfGoods, stockLost: round(stockLost), expenses: round(expenses.total), salaries: round(salaries), profit: round(netSales - costOfGoods - stockLost - expenses.total - salaries), linesWithoutCost: sales.linesWithoutCost }
}

/** The months a range touches, each cut to the range. */
export function monthsOf(range: ReportRange): Array<ReportRange & { month: string }> {
  const out: Array<ReportRange & { month: string }> = []
  let [year, month] = range.from.split('-').map(Number)
  for (let guard = 0; guard < 600; guard += 1) {
    const key = `${year}-${pad(month)}`
    if (key > range.to.slice(0, 7)) break
    const first = `${key}-01`
    const last = `${key}-${pad(new Date(year, month, 0).getDate())}`
    out.push({ month: key, from: first < range.from ? range.from : first, to: last > range.to ? range.to : last })
    month += 1
    if (month > 12) { month = 1; year += 1 }
  }
  return out
}

async function monthlyProfit(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows: ReportRow[] = []
  for (const part of monthsOf(range)) {
    const { linesWithoutCost, ...figures } = await profitOf(ctx, part)
    rows.push({ period: part.month, ...figures, note: linesWithoutCost > 0 ? `${linesWithoutCost} lines sold have no purchase price` : '' })
  }
  return rows
}

async function expensesByCategory(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  return (await expenseTotals(ctx, range.from, range.to)).byCategory.map((row) => ({ categoryName: row.category, amount: row.total }))
}

async function expenseList(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  return (await listExpenses(ctx, { from: range.from, to: range.to, limit: 10000 })).reverse().map((row) => ({ date: row.date, categoryName: row.category, paidFrom: PAID_FROM[row.paidFrom] ?? row.paidFrom, description: row.note ?? '', cashier: row.userName ?? '', amount: row.amount }))
}

async function cashInOut(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  return (await cashMovementReport(ctx, range.from, range.to)).map((row) => ({ kind: row.kind === 'in' ? 'Cash in' : 'Cash out', reason: row.reason, entries: row.entries, amount: row.total }))
}

async function salesReturns(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ number: string; return_date: string; bill: string | null; customer: string | null; rate: number; taxable: number; tax: number }>(
    `SELECT r.number, r.return_date, i.number AS bill, c.name AS customer, l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax
     FROM sales_return_items l JOIN sales_returns r ON r.id = l.return_id LEFT JOIN invoices i ON i.id = r.invoice_id LEFT JOIN customers c ON c.id = r.customer_id
     WHERE l.deleted_at IS NULL AND r.deleted_at IS NULL AND r.return_date >= ? AND r.return_date < ? GROUP BY r.id, l.gst_rate ORDER BY r.return_date, r.number, l.gst_rate`,
    [range.from, `${range.to}T99`],
  )
  return rows.map((r) => ({ creditNote: r.number, date: r.return_date.slice(0, 10), billNo: r.bill ?? '', customerName: r.customer ?? '', gstSlab: r.rate, taxableAmount: r.taxable / 100, gstAmount: r.tax / 100, totalValue: (r.taxable + r.tax) / 100 }))
}

export const ACCOUNT_REPORTS: ReportDefinition[] = [
  { id: 'profit-monthly', group: 'accounts', title: 'Monthly profit', description: 'Sales without GST, less the cost of the goods sold, stock lost, expenses and salaries paid.', usesDates: true, run: monthlyProfit },
  { id: 'expenses-category', group: 'accounts', title: 'Expenses by category', description: 'What was spent on what.', usesDates: true, run: expensesByCategory },
  { id: 'expenses-list', group: 'accounts', title: 'Expenses, one by one', description: 'Every expense with its date, what it was for and where the money came from.', usesDates: true, run: expenseList },
  { id: 'cash-in-out', group: 'accounts', title: 'Cash in and out', description: 'Cash put into and taken out of the drawer, added up by reason.', usesDates: true, run: cashInOut },
  { id: 'gst-returns', group: 'gst', title: 'Sales returns', description: 'Credit notes with their taxable value and GST, by rate.', usesDates: true, run: salesReturns },
]
