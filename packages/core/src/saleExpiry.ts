/*
 * Expiry warning at the till. Sales are not tied to a batch, so this is about
 * the oldest stock estimated to be on the shelf: if it has expired (or is about
 * to), the cashier is told to check the pack being sold.
 */

/** The soonest-expiring batch of a product that still has stock. */
export interface SaleExpiryAlert {
  productId: number
  expiryDate: string
  /** Days from today (negative = expired that many days ago). */
  daysLeft: number
  quantityLeft: number
  unit: string
  batchNo: string
}

/** A warning at the till is for stock expiring within a week at most (the shop's alert window can be longer). */
export const SALE_EXPIRY_WARN_DAYS = 7

export function saleExpiryWindow(shopAlertDays: number | undefined): number {
  const days = Number(shopAlertDays)
  return Math.min(Number.isFinite(days) && days >= 0 ? Math.floor(days) : SALE_EXPIRY_WARN_DAYS, SALE_EXPIRY_WARN_DAYS)
}

/** The soonest batch per product, from batch rows that are expired or expiring soon. */
export function soonestPerProduct(rows: SaleExpiryAlert[]): SaleExpiryAlert[] {
  const byProduct = new Map<number, SaleExpiryAlert>()
  for (const row of rows) {
    const current = byProduct.get(row.productId)
    if (!current || row.expiryDate < current.expiryDate) byProduct.set(row.productId, row)
  }
  return [...byProduct.values()]
}

const shortDate = (day: string) => {
  const date = new Date(`${day}T00:00:00`)
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

/** The note on a bill line: expired stock (check the pack) or expiring soon. */
export function saleExpiryNote(alert: SaleExpiryAlert | undefined): { tone: 'expired' | 'soon'; text: string } | null {
  if (!alert) return null
  const left = `${alert.quantityLeft} ${alert.unit}`.trim()
  const batch = alert.batchNo ? ` (batch ${alert.batchNo})` : ''
  if (alert.daysLeft < 0) {
    return { tone: 'expired', text: `Expired stock: ${left}${batch} expired ${shortDate(alert.expiryDate)}. Check the date on this pack.` }
  }
  if (alert.daysLeft === 0) return { tone: 'soon', text: `Expires today: ${left}${batch}. Check the date on this pack.` }
  return { tone: 'soon', text: `Expires in ${alert.daysLeft} day${alert.daysLeft === 1 ? '' : 's'} (${shortDate(alert.expiryDate)}): ${left}${batch}.` }
}
