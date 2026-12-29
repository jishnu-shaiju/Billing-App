import { logActivity } from './activity'
import { inTransaction, insertRow, ShopError, text, type Actor, type Ctx } from './context'
import { fromMilli, fromPaise, toMilli, toPaise } from './units'

/*
 * Stock. There is no stock number to change: every change is a movement row
 * and the stock on hand is their sum.
 */

export const STOCK_KINDS = ['opening', 'sale', 'sale_return', 'purchase', 'purchase_return', 'adjust', 'count', 'wastage', 'repack_out', 'repack_in', 'cancel'] as const
export type StockKind = (typeof STOCK_KINDS)[number]

export interface StockMovementInput {
  productId: string
  /** Plus is stock coming in, minus is stock going out. */
  quantity: number
  kind: StockKind
  reason?: string | null
  note?: string | null
  refTable?: string | null
  refId?: string | null
  unitCost?: number | null
}

export interface StockMovement {
  id: string
  productId: string
  quantity: number
  kind: string
  reason: string | null
  note: string | null
  refTable: string | null
  refId: string | null
  unitCost: number | null
  userId: string | null
  at: string
}

/** One movement, as part of a larger change (a bill, a purchase). Does not write to the activity log. */
export async function addStockMovement(ctx: Ctx, actor: Actor | null, input: StockMovementInput): Promise<string> {
  const qty = toMilli(input.quantity)
  if (!Number.isFinite(qty) || qty === 0) throw new ShopError('The quantity cannot be zero.')
  return insertRow(ctx, 'stock_movements', {
    product_id: input.productId, qty_m: qty, kind: input.kind, reason: text(input.reason), note: text(input.note), ref_table: input.refTable ?? null, ref_id: input.refId ?? null,
    unit_cost_paise: input.unitCost === null || input.unitCost === undefined ? null : toPaise(input.unitCost), user_id: actor?.id ?? null, at: ctx.now().toISOString(),
  })
}

export async function stockOf(ctx: Ctx, productId: string): Promise<number> {
  const row = await ctx.db.get<{ total: number }>('SELECT total FROM stock_levels WHERE product_id = ?', [productId])
  return fromMilli(row?.total ?? 0)
}

/** Add or remove stock by hand, with a reason (damaged, expired, found…). Returns the stock afterwards. */
export async function adjustStock(ctx: Ctx, actor: Actor, productId: string, quantity: number, reason: string, note?: string): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    if (!text(reason)) throw new ShopError('Choose a reason.')
    const product = await tx.db.get<{ name: string; purchase_price_paise: number }>('SELECT name, purchase_price_paise FROM products WHERE id = ? AND deleted_at IS NULL', [productId])
    if (!product) throw new ShopError('This product no longer exists.')
    const before = await stockOf(tx, productId)
    await addStockMovement(tx, actor, { productId, quantity, kind: 'adjust', reason, note, unitCost: fromPaise(product.purchase_price_paise) })
    const after = await stockOf(tx, productId)
    await logActivity(tx, actor, 'stock:adjust', { productId, name: product.name, quantity, reason, before, after }, true)
    return after
  })
}

/**
 * A shelf count: the difference to the stock on record becomes one movement.
 * `expected` is the stock the person saw when counting; when the stock has
 * changed since (the item was sold meanwhile) the count is refused.
 */
export async function countStock(ctx: Ctx, actor: Actor, productId: string, counted: number, expected: number): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    const now = await stockOf(tx, productId)
    if (toMilli(now) !== toMilli(expected)) throw new ShopError('This product was sold or received after you counted it. Count it again.')
    const difference = fromMilli(toMilli(counted) - toMilli(now))
    if (difference !== 0) {
      await addStockMovement(tx, actor, { productId, quantity: difference, kind: 'count', reason: difference < 0 ? 'Short in a count' : 'Over in a count' })
      await logActivity(tx, actor, 'stock:count', { productId, before: now, counted }, true)
    }
    return counted
  })
}

export async function listStockMovements(ctx: Ctx, productId: string, limit = 100, offset = 0): Promise<StockMovement[]> {
  const rows = await ctx.db.all<{ id: string; product_id: string; qty_m: number; kind: string; reason: string | null; note: string | null; ref_table: string | null; ref_id: string | null; unit_cost_paise: number | null; user_id: string | null; at: string }>(
    'SELECT id, product_id, qty_m, kind, reason, note, ref_table, ref_id, unit_cost_paise, user_id, at FROM stock_movements WHERE product_id = ? AND deleted_at IS NULL ORDER BY at DESC, id DESC LIMIT ? OFFSET ?',
    [productId, Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)],
  )
  return rows.map((r) => ({ id: r.id, productId: r.product_id, quantity: fromMilli(r.qty_m), kind: r.kind, reason: r.reason, note: r.note, refTable: r.ref_table, refId: r.ref_id, unitCost: r.unit_cost_paise === null ? null : fromPaise(r.unit_cost_paise), userId: r.user_id, at: r.at }))
}
