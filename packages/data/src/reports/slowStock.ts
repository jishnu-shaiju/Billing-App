import type { ReportRow } from '@shop/core/reportTable'
import { localDay } from '../bills'
import type { Ctx } from '../context'
import type { ReportDefinition, ReportRange } from './index'

/*
 * Slow and old stock: goods lying in the shop that nobody has bought for a
 * while. Money is stuck in them, so the dearest lot comes first.
 *
 * How the dates are read: a product is listed when it has stock above zero
 * and no bill has sold it on or after the first day of the chosen range
 * ("This month" = not sold this month; "Last 3 months" = not sold for three
 * months). The last day of the range is not used. Cancelled bills do not
 * count as a sale. The stock and its value are as they stand now.
 */

const DAY_MS = 86_400_000
const noon = (day: string) => new Date(`${day}T12:00:00`).getTime()

async function slowStock(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const today = localDay(ctx.now())
  const rows = await ctx.db.all<{ name: string; category: string; size: string | null; colour: string | null; stock: number; cost: number; last: string | null }>(
    `SELECT p.name, c.name AS category, p.size, p.colour, s.total AS stock, p.purchase_price_paise AS cost,
            (SELECT MAX(i.bill_date) FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id
              WHERE l.product_id = p.id AND l.deleted_at IS NULL AND i.deleted_at IS NULL AND i.status <> 'cancelled') AS last
     FROM products p JOIN categories c ON c.id = p.category_id JOIN stock_levels s ON s.product_id = p.id
     WHERE p.deleted_at IS NULL AND p.track_stock = 1 AND s.total > 0`,
  )
  return rows
    .filter((r) => !r.last || r.last.slice(0, 10) < range.from)
    .sort((a, b) => b.stock * b.cost - a.stock * a.cost || a.name.localeCompare(b.name))
    .map((r) => {
      const last = r.last ? r.last.slice(0, 10) : null
      return {
        productName: [r.name, r.size, r.colour].filter(Boolean).join(' '), categoryName: r.category, stockQty: Math.round(r.stock) / 1000,
        valueAtCost: Math.round((r.stock * r.cost) / 1000) / 100, lastSold: last ?? 'never', daysUnsold: last ? Math.max(0, Math.round((noon(today) - noon(last)) / DAY_MS)) : null,
      }
    })
}

export const SLOW_STOCK_REPORT: ReportDefinition = {
  id: 'stock-slow', group: 'stock', title: 'Slow and old stock',
  description: 'Products in stock that have not sold since the first day of the dates chosen, the most money stuck first.', usesDates: true, run: slowStock,
}
