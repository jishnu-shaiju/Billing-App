/**
 * Stock page: quantities and selling prices typed straight into the table,
 * saved together with "Save all changes". The same checks run in the
 * renderer (to mark a bad cell) and in the main process (before saving).
 */

export interface StockEdit {
  productId: number
  /** The counted quantity (not a + / − change). */
  stockQty?: number
  /** The quantity shown when the edit was made; the save is refused if it changed meanwhile (a sale). */
  expectedQty?: number
  sellingPrice?: number
  /** The price shown when the edit was made. */
  expectedPrice?: number
}

export interface StockEditResult {
  productId: number
  name: string
  qtyFrom?: number
  qtyTo?: number
  priceFrom?: number
  priceTo?: number
}

export const MAX_STOCK_EDITS = 500
export const MAX_STOCK_QTY = 10_000_000
export const MAX_SELLING_PRICE = 10_000_000

/** Text typed in a cell as a number; NaN when it is not one. */
export function parseCell(text: string): number {
  const trimmed = text.trim()
  if (!trimmed || !/^\d*\.?\d*$/.test(trimmed) || trimmed === '.') return Number.NaN
  return Number(trimmed)
}

export function qtyEditError(value: number): string | null {
  if (!Number.isFinite(value) || value < 0) return 'Enter the quantity, 0 or more.'
  if (value > MAX_STOCK_QTY) return 'That quantity is too large.'
  if (Math.round(value * 1000) !== value * 1000 && Math.abs(Math.round(value * 1000) - value * 1000) > 1e-6) return 'Use at most 3 decimals.'
  return null
}

export function priceEditError(value: number, mrp?: number | null): string | null {
  if (!Number.isFinite(value) || value <= 0) return 'Enter a price above ₹0.'
  if (value > MAX_SELLING_PRICE) return 'That price is too large.'
  if (Math.abs(Math.round(value * 100) - value * 100) > 1e-6) return 'Use at most 2 decimals (paise).'
  if (mrp && Number(mrp) > 0 && Math.round(value * 100) > Math.round(Number(mrp) * 100)) return `Above the MRP ₹${Number(mrp).toFixed(2)}.`
  return null
}

/** A warning that does not stop the save: selling below what the product costs. */
export function priceEditWarning(value: number, purchasePrice?: number | null): string | null {
  if (Number.isFinite(value) && purchasePrice && Number(purchasePrice) > 0 && Math.round(value * 100) < Math.round(Number(purchasePrice) * 100)) {
    return `Below the purchase price ₹${Number(purchasePrice).toFixed(2)}.`
  }
  return null
}
