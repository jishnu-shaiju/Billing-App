import { effectiveLowStock } from './stockLevel'

/**
 * Products page: problems worth fixing on a product (a price of ₹0, a junk
 * barcode, selling below cost…), the margin, and where its stock stands.
 * Pure functions, so the page, the cards and the tests agree.
 */

export type ProductIssueCode =
  | 'zero-price'
  | 'below-cost'
  | 'above-mrp'
  | 'no-barcode'
  | 'odd-barcode'
  | 'duplicate-barcode'
  | 'no-hsn'

export interface ProductIssue {
  code: ProductIssueCode
  label: string
  /** 'bad' and 'warn' count as "needs attention"; 'info' is shown but not counted. */
  severity: 'bad' | 'warn' | 'info'
}

export interface HealthProduct {
  barcode?: string | null
  sellingPrice?: number | null
  purchasePrice?: number | null
  mrp?: number | null
  hsn?: string | null
  active?: boolean | number | null
  stockQty?: number | null
  lowStockThreshold?: number | null
}

const num = (value: unknown) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** Barcodes made by the till for one-off items: never flagged. */
export const isCustomBarcode = (barcode: string | null | undefined) => String(barcode ?? '').startsWith('CUSTOM-')

/**
 * A barcode that looks typed by accident: shorter than 4 characters, or the
 * same character over and over ("iiiiiiii", "0000").
 */
export function isOddBarcode(barcode: string | null | undefined): boolean {
  const code = String(barcode ?? '').trim()
  if (!code) return false
  if (code.length < 4) return true
  return /^(.)\1+$/.test(code)
}

/** Barcodes used by more than one product (case and spaces ignored). */
export function duplicateBarcodes(products: Array<{ barcode?: string | null }>): Set<string> {
  const seen = new Map<string, number>()
  for (const product of products) {
    const key = String(product.barcode ?? '').trim().toUpperCase()
    if (!key) continue
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  return new Set(Array.from(seen.entries()).filter(([, count]) => count > 1).map(([key]) => key))
}

/** The problems on one product, worst first. `duplicates` comes from duplicateBarcodes(). */
export function productIssues(product: HealthProduct, duplicates?: Set<string>): ProductIssue[] {
  const issues: ProductIssue[] = []
  const sell = num(product.sellingPrice)
  const cost = num(product.purchasePrice)
  const mrp = num(product.mrp)
  const barcode = String(product.barcode ?? '').trim()

  if (sell <= 0) issues.push({ code: 'zero-price', label: '₹0 price', severity: 'bad' })
  else if (cost > 0 && sell < cost) issues.push({ code: 'below-cost', label: 'Sells below cost', severity: 'bad' })
  if (mrp > 0 && sell > mrp + 1e-9) issues.push({ code: 'above-mrp', label: 'Price above MRP', severity: 'bad' })

  if (!barcode) issues.push({ code: 'no-barcode', label: 'No barcode', severity: 'warn' })
  else if (!isCustomBarcode(barcode)) {
    if (duplicates?.has(barcode.toUpperCase())) issues.push({ code: 'duplicate-barcode', label: 'Barcode used twice', severity: 'bad' })
    else if (isOddBarcode(barcode)) issues.push({ code: 'odd-barcode', label: 'Odd barcode', severity: 'warn' })
  }

  if (!String(product.hsn ?? '').trim()) issues.push({ code: 'no-hsn', label: 'No HSN', severity: 'info' })
  return issues
}

/** True when the product has a problem that should be fixed (not just a missing HSN). */
export const needsAttention = (issues: ProductIssue[]) => issues.some((issue) => issue.severity !== 'info')

/** Profit as a % of the selling price, or null when either price is missing. */
export function marginPercent(sellingPrice: unknown, purchasePrice: unknown): number | null {
  const sell = num(sellingPrice)
  const cost = num(purchasePrice)
  if (sell <= 0 || cost <= 0) return null
  return Math.round(((sell - cost) / sell) * 1000) / 10
}

/** Colour band for a margin: under 0 bad, under 8% thin, otherwise fine. */
export function marginTone(margin: number | null): 'bad' | 'low' | 'ok' | 'none' {
  if (margin === null) return 'none'
  if (margin < 0) return 'bad'
  if (margin < 8) return 'low'
  return 'ok'
}

export type StockState = 'inactive' | 'out' | 'low' | 'ok'

/** Where the stock stands, using the product's own low level or the shop default. */
export function stockState(product: HealthProduct, shopLow: number): StockState {
  if (product.active === false || product.active === 0) return 'inactive'
  const stock = num(product.stockQty)
  if (stock <= 0) return 'out'
  if (stock <= effectiveLowStock(product.lowStockThreshold, shopLow)) return 'low'
  return 'ok'
}

/** How full the stock bar is: the low level counts as a quarter, three times it as full. */
export function stockFill(product: HealthProduct, shopLow: number): number {
  const stock = num(product.stockQty)
  if (stock <= 0) return 0
  const low = Math.max(1, effectiveLowStock(product.lowStockThreshold, shopLow))
  return Math.min(100, Math.round((stock / (low * 4)) * 100))
}

/** Quantity text: up to 3 decimals, no trailing zeros, then the unit. */
export function stockText(stockQty: unknown, unit: string | null | undefined): string {
  const qty = String(Math.round(num(stockQty) * 1000) / 1000)
  return unit ? `${qty} ${unit}` : qty
}

/**
 * Days the stock lasts at the recent selling rate: stock ÷ (sold ÷ days).
 * Null when nothing sold in the period (no rate) or nothing is in stock.
 */
export function daysOfStockLeft(stockQty: number, soldInPeriod: number, periodDays = 30): number | null {
  const stock = Number(stockQty) || 0
  const sold = Number(soldInPeriod) || 0
  if (stock <= 0 || sold <= 0 || periodDays <= 0) return null
  return Math.floor(stock / (sold / periodDays))
}

/**
 * An active product with stock that has not sold for `days` days (or never,
 * once it has been in the list that long): money sitting on the shelf.
 */
export function isNotSelling(
  product: { active?: boolean | number | null; stockQty: number; createdAt?: string | null },
  lastSold: string | null | undefined,
  days = 60,
  today = new Date(),
): boolean {
  if (!product.active || !(Number(product.stockQty) > 0)) return false
  const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days)
  const pad = (n: number) => String(n).padStart(2, '0')
  const cutoffDay = `${cutoff.getFullYear()}-${pad(cutoff.getMonth() + 1)}-${pad(cutoff.getDate())}`
  if (lastSold) return lastSold.slice(0, 10) < cutoffDay
  const added = String(product.createdAt ?? '').slice(0, 10)
  return Boolean(added) && added < cutoffDay
}

/** Value at cost of what is in stock (0 when the cost is not known). */
export const stockValueAtCost = (product: { stockQty: number; purchasePrice?: number | null }) =>
  Math.round(Math.max(0, Number(product.stockQty) || 0) * (Number(product.purchasePrice) || 0) * 100) / 100

/** Ids of the best sellers by quantity in the period (only products that sold), at most `count`. */
export function fastSellerIds(stats: Iterable<{ productId: number; quantity: number }>, count = 10): Set<number> {
  return new Set(Array.from(stats)
    .filter((row) => Number(row.quantity) > 0)
    .sort((a, b) => Number(b.quantity) - Number(a.quantity) || a.productId - b.productId)
    .slice(0, count)
    .map((row) => row.productId))
}
