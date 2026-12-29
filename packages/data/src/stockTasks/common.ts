import { ShopError, type Ctx } from '../context'

/* Small things the stock tasks share. Not exported from the package. */

export const DAY = /^\d{4}-\d{2}-\d{2}$/

/** True for a real calendar day written YYYY-MM-DD. */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY.test(value)) return false
  const [year, month, date] = value.split('-').map(Number)
  const made = new Date(year, month - 1, date)
  return made.getFullYear() === year && made.getMonth() === month - 1 && made.getDate() === date
}

/** Local days from..to (both included) as the stored UTC times that bound them. */
export function utcBounds(from: string, to: string): [string, string] {
  if (!isDay(from) || !isDay(to) || to < from) throw new ShopError('Choose the first and last day.')
  const [year, month, date] = to.split('-').map(Number)
  return [new Date(`${from}T00:00:00`).toISOString(), new Date(year, month - 1, date + 1).toISOString()]
}

/** The level a product is low at: its own, or the shop's when it has none. One `?`: the shop's level in thousandths. */
export const LOW_LEVEL_SQL = 'COALESCE(NULLIF(p.low_stock_m, 0), ?)'

export interface ProductBasics {
  id: string
  name: string
  unit: string
  purchase_price_paise: number
  track_stock: number
  active: number
  stock_m: number
}

export async function productBasics(ctx: Ctx, id: string): Promise<ProductBasics | undefined> {
  return ctx.db.get<ProductBasics>(
    `SELECT p.id, p.name, p.unit, p.purchase_price_paise, p.track_stock, p.active, COALESCE(s.total, 0) AS stock_m
     FROM products p LEFT JOIN stock_levels s ON s.product_id = p.id WHERE p.id = ? AND p.deleted_at IS NULL`,
    [String(id ?? '')],
  )
}

export const like = (value: string): string => `%${value.replace(/[\\%_]/g, '\\$&')}%`

/** Whole paise for a quantity in thousandths at a price in paise. */
export const worthPaise = (qtyM: number, costPaise: number): number => Math.round((qtyM * costPaise) / 1000)
