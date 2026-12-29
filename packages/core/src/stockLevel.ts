/**
 * Low stock: a product is low when its stock is at or below its own
 * low-stock level, or, when that is 0 (not set), the shop default from
 * Settings > Billing & tax.
 */

/** Shop default for new installs and for shops that never set one. */
export const DEFAULT_LOW_STOCK = 5

/** The level a product is checked against. */
export function effectiveLowStock(productLevel: unknown, shopDefault: unknown): number {
  const own = Number(productLevel)
  if (Number.isFinite(own) && own > 0) return own
  const shop = Number(shopDefault)
  return Number.isFinite(shop) && shop >= 0 ? shop : DEFAULT_LOW_STOCK
}

/** SQL for the level of product table alias `p` (one `?` parameter: the shop default). */
export const effectiveLowStockSql = (alias = 'p') => `COALESCE(NULLIF(${alias}.low_stock_threshold, 0), ?)`

/** Quantity in words: up to 3 decimals, no trailing zeros. */
const qtyText = (value: number) => String(Math.round(value * 1000) / 1000)

/**
 * Sales screen: a note on a bill line about the stock on record.
 * 'short' = the bill wants more than there is (saving will be refused);
 * 'low' = what is left after this sale is at or below the low stock level,
 * or, with "Sell when stock is short" on, the bill wants more than there is (it goes through).
 */
export function lineStockNote(
  stockOnRecord: number,
  quantity: number,
  unit: string,
  productLevel: unknown,
  shopDefault: unknown,
  sellWhenShort = false,
): { tone: 'short' | 'low'; text: string } | null {
  const stock = Number(stockOnRecord) || 0
  const qty = Number(quantity) || 0
  const unitText = unit ? ` ${unit}` : ''
  if (qty > stock + 1e-9) {
    if (sellWhenShort) {
      return {
        tone: 'low',
        text: `${stock <= 0 ? 'Out of stock on record' : `Only ${qtyText(stock)}${unitText} on record`}. Selling anyway (Sell when stock is short is on); count it on the Stock page later.`,
      }
    }
    return {
      tone: 'short',
      text: stock <= 0
        ? 'Out of stock on record. The sale will be refused unless the count is corrected on the Stock page.'
        : `Only ${qtyText(stock)}${unitText} in stock. Lower the quantity, or correct the count on the Stock page.`,
    }
  }
  const left = stock - qty
  if (left <= effectiveLowStock(productLevel, shopDefault)) {
    return { tone: 'low', text: left <= 0 ? 'Last one: none left after this sale.' : `${qtyText(left)}${unitText} left after this sale.` }
  }
  return null
}
