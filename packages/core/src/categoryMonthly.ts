/*
 * Categories page: sales and estimated margin per category for each of the
 * last few months, with a note when a category's margin has dropped.
 * Profit is an estimate (today's purchase price), as on the rest of the page.
 */
import type { ReportRow } from './reportTable'

export interface CategoryMonthRow {
  categoryId: number
  /** YYYY-MM */
  month: string
  sales: number
  profit: number
  /** Sales of products that have a purchase price. */
  costedSales: number
}

export interface MonthFigure {
  sales: number
  profit: number
  /** Null when there were no sales, or under 80% of them have a purchase price. */
  marginPercent: number | null
}

export interface CategoryMonthly {
  categoryId: number
  name: string
  months: MonthFigure[]
  total: MonthFigure
  /** Margin points, this month against the one before; null when either is unknown. */
  marginChange: number | null
}

export const MONTHS_MAX = 12
/** A drop of this many margin points (or more) is called out. */
export const MARGIN_DROP_ALERT = 3

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The last `count` months as YYYY-MM, oldest first, ending with the month of `now` (local time). */
export function monthKeys(count: number, now = new Date()): string[] {
  const span = Math.min(MONTHS_MAX, Math.max(1, Math.floor(Number(count) || 6)))
  const out: string[] = []
  for (let back = span - 1; back >= 0; back -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - back, 1)
    out.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

/** "Nov 2026" */
export function monthLabel(key: string): string {
  const [year, month] = key.split('-').map(Number)
  return `${MONTH_NAMES[(month || 1) - 1] ?? '?'} ${year}`
}

const round2 = (value: number) => Math.round(value * 100) / 100

function figure(sales: number, profit: number, costedSales: number): MonthFigure {
  return {
    sales: round2(sales),
    profit: round2(profit),
    marginPercent: sales > 0 && costedSales >= sales * 0.8 ? Math.round((profit / sales) * 1000) / 10 : null,
  }
}

/** One entry per category, best selling first over the whole span. Categories with no sales at all are left out. */
export function buildCategoryMonthly(rows: CategoryMonthRow[], categories: Array<{ id: number; name: string }>, months: string[]): CategoryMonthly[] {
  const byKey = new Map(rows.map((row) => [`${row.categoryId}|${row.month}`, row]))
  return categories.map((category) => {
    let sales = 0
    let profit = 0
    let costed = 0
    const figures = months.map((month) => {
      const row = byKey.get(`${category.id}|${month}`)
      sales += Number(row?.sales) || 0
      profit += Number(row?.profit) || 0
      costed += Number(row?.costedSales) || 0
      return figure(Number(row?.sales) || 0, Number(row?.profit) || 0, Number(row?.costedSales) || 0)
    })
    const last = figures[figures.length - 1]?.marginPercent ?? null
    const before = figures[figures.length - 2]?.marginPercent ?? null
    return {
      categoryId: category.id,
      name: category.name,
      months: figures,
      total: figure(sales, profit, costed),
      marginChange: last !== null && before !== null ? Math.round((last - before) * 10) / 10 : null,
    }
  }).filter((entry) => entry.total.sales > 0).sort((a, b) => b.total.sales - a.total.sales || a.name.localeCompare(b.name))
}

/** Short notes for categories whose margin fell by MARGIN_DROP_ALERT points or more this month. */
export function marginAlerts(report: CategoryMonthly[]): string[] {
  return report
    .filter((entry) => entry.marginChange !== null && entry.marginChange <= -MARGIN_DROP_ALERT)
    .sort((a, b) => (a.marginChange ?? 0) - (b.marginChange ?? 0))
    .map((entry) => {
      const now = entry.months[entry.months.length - 1].marginPercent
      const before = entry.months[entry.months.length - 2].marginPercent
      return `${entry.name}: margin fell from ${before}% to ${now}%. Check purchase prices and discounts.`
    })
}

/** Rows for toCsv: one per category, sales and margin for each month, then the total. */
export function monthlyCsvRows(report: CategoryMonthly[], months: string[]): ReportRow[] {
  return report.map((entry) => {
    const row: ReportRow = { Category: entry.name }
    months.forEach((month, index) => {
      row[`${monthLabel(month)} sales`] = entry.months[index].sales
      row[`${monthLabel(month)} margin %`] = entry.months[index].marginPercent
    })
    row['Total sales'] = entry.total.sales
    row['Total profit'] = entry.total.profit
    row['Total margin %'] = entry.total.marginPercent
    return row
  })
}
