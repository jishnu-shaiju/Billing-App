/*
 * Products list helpers: the stock value card, the 30-day sales line drawn in
 * each row, and the check for a selling price typed straight into the row.
 */

export const PRICE_MAX = 1_000_000

export interface StockValueTotals {
  /** Stock × purchase price, for products with stock. */
  atCost: number
  /** Stock × selling price. */
  atSelling: number
  /** Products with stock on hand. */
  inStock: number
  /** Products with stock but no purchase price (left out of the cost figure). */
  noCost: number
}

const money = (value: number) => Math.round(value * 100) / 100

/** Value of the stock on hand at cost and at selling price; inactive products and negative stock are left out. */
export function stockValueTotals(products: Iterable<{ stockQty: number; purchasePrice?: number | null; sellingPrice: number; active?: boolean | number | null }>): StockValueTotals {
  let atCost = 0, atSelling = 0, inStock = 0, noCost = 0
  for (const product of products) {
    if (product.active === false || product.active === 0) continue
    const qty = Number(product.stockQty) || 0
    if (qty <= 0) continue
    inStock++
    const cost = Number(product.purchasePrice) || 0
    if (cost > 0) atCost += qty * cost
    else noCost++
    atSelling += qty * (Number(product.sellingPrice) || 0)
  }
  return { atCost: money(atCost), atSelling: money(atSelling), inStock, noCost }
}

/** ₹12,34,567 (Indian grouping, no paise); "₹1.2 L" / "₹3.4 Cr" when `short`. */
export function rupeesShort(value: number, short = false): string {
  const amount = Math.round(Number(value) || 0)
  if (short && Math.abs(amount) >= 1_00_00_000) return `₹${(amount / 1_00_00_000).toFixed(1)} Cr`
  if (short && Math.abs(amount) >= 1_00_000) return `₹${(amount / 1_00_000).toFixed(1)} L`
  return `₹${amount.toLocaleString('en-IN')}`
}

/**
 * SVG polyline points for a small sales line: one point per day, scaled to
 * width × height (the highest day touches the top; a flat zero line sits at the bottom).
 */
export function sparkPoints(values: number[], width: number, height: number): string {
  if (!values.length) return ''
  const max = Math.max(...values.map((value) => Math.max(Number(value) || 0, 0)))
  const step = values.length > 1 ? width / (values.length - 1) : 0
  return values
    .map((value, index) => {
      const y = max > 0 ? height - (Math.max(Number(value) || 0, 0) / max) * (height - 1) - 0.5 : height - 0.5
      return `${Math.round(index * step * 10) / 10},${Math.round(y * 10) / 10}`
    })
    .join(' ')
}

/** "+40%" / "−25%": the last 15 days against the 15 before; null when too little sold to say. */
export function salesTrend(daily: number[]): number | null {
  if (daily.length < 2) return null
  const half = Math.floor(daily.length / 2)
  const before = daily.slice(0, half).reduce((sum, value) => sum + (Number(value) || 0), 0)
  const after = daily.slice(daily.length - half).reduce((sum, value) => sum + (Number(value) || 0), 0)
  if (before + after < 4 || before <= 0) return null
  return Math.round(((after - before) / before) * 100)
}

export interface PriceCheck {
  price: number | null
  /** Blocks saving. */
  error: string | null
  /** Saving needs a second Enter. */
  warning: string | null
}

/** A selling price typed into the row: a positive amount with at most 2 decimals, not above the MRP. Below cost asks again. */
export function checkRowPrice(text: string, product: { mrp?: number | null; purchasePrice?: number | null }): PriceCheck {
  const clean = String(text ?? '').trim().replace(/^₹\s*/, '')
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return { price: null, error: 'Enter an amount like 45 or 45.50.', warning: null }
  const price = Number(clean)
  if (!(price > 0)) return { price: null, error: 'The price must be more than ₹0.', warning: null }
  if (price > PRICE_MAX) return { price: null, error: `The price can be at most ₹${PRICE_MAX.toLocaleString('en-IN')}.`, warning: null }
  const mrp = Number(product.mrp) || 0
  if (mrp > 0 && price > mrp + 0.004) return { price: null, error: `Above the MRP ₹${mrp.toFixed(2)}.`, warning: null }
  const cost = Number(product.purchasePrice) || 0
  const warning = cost > 0 && price < cost - 0.004 ? `Below the cost ₹${cost.toFixed(2)}. Press Enter again to save.` : null
  return { price: money(price), error: null, warning }
}
