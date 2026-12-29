import { REMOVE_REASONS } from '@shop/core/wastage'
import { logActivity } from '../activity'
import { salesTotals } from '../bills'
import { inTransaction, ShopError, text, type Actor, type Ctx } from '../context'
import { addStockMovement } from '../stock'
import { fromMilli, fromPaise, toMilli } from '../units'
import { productBasics, utcBounds, worthPaise } from './common'

/*
 * Wastage: stock that left the shop without being sold. A write-off is one
 * `wastage` movement valued at the purchase price of that day. The totals
 * also count what was removed by hand and what a count found short, so they
 * agree with the loss in the profit report.
 */

/** Reasons offered for a write-off. */
export const WASTAGE_REASONS: readonly string[] = REMOVE_REASONS

export interface WriteOffInput {
  productId: string
  quantity: number
  reason: string
  note?: string | null
}

/** Writes stock off. Returns the stock afterwards. */
export async function writeOffStock(ctx: Ctx, actor: Actor, input: WriteOffInput): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    const reason = text(input.reason)
    if (!reason) throw new ShopError('Choose a reason.')
    const product = await productBasics(tx, input.productId)
    if (!product) throw new ShopError('This product no longer exists.')
    if (product.track_stock !== 1) throw new ShopError('{name} does not keep a stock count.', { name: product.name })
    const qtyM = toMilli(input.quantity)
    if (!Number.isFinite(qtyM) || qtyM <= 0) throw new ShopError('Enter how much was lost.')
    // What is not on record cannot be lost: the count is corrected first, so the loss is not counted twice.
    if (qtyM > product.stock_m) throw new ShopError('Only {stock} {unit} of {name} in stock. Correct the count first.', { stock: fromMilli(Math.max(product.stock_m, 0)), unit: product.unit, name: product.name })
    const cost = fromPaise(product.purchase_price_paise)
    await addStockMovement(tx, actor, { productId: product.id, quantity: -fromMilli(qtyM), kind: 'wastage', reason, note: input.note, unitCost: cost })
    const after = fromMilli(product.stock_m - qtyM)
    await logActivity(tx, actor, 'stock:wastage', { productId: product.id, name: product.name, quantity: fromMilli(qtyM), reason, value: fromPaise(worthPaise(qtyM, product.purchase_price_paise)), after }, true)
    return after
  })
}

export interface WastageEntry {
  id: string
  at: string
  productId: string
  productName: string
  unit: string
  quantity: number
  reason: string
  note: string | null
  /** At the purchase price of the day it was lost. */
  value: number
  userName: string | null
}

export interface WastageReport {
  from: string
  to: string
  /** Newest first. */
  entries: WastageEntry[]
  value: number
  /** Sales of the same days, and the loss as a share of them (0 to 100; null without sales). */
  sales: number
  percentOfSales: number | null
  /** Biggest loss first. */
  byReason: Array<{ reason: string; value: number; entries: number }>
  byProduct: Array<{ productId: string; productName: string; unit: string; quantity: number; value: number; entries: number }>
  /** Entries of products with no purchase price: their loss shows as ₹0. */
  withoutCost: number
}

/** Stock lost between two local days (both included). */
export async function wastageReport(ctx: Ctx, from: string, to: string): Promise<WastageReport> {
  const [start, end] = utcBounds(from, to)
  const rows = await ctx.db.all<{ id: string; at: string; product_id: string; name: string; unit: string; qty_m: number; kind: string; reason: string | null; note: string | null; cost: number | null; user_name: string | null }>(
    `SELECT m.id, m.at, m.product_id, p.name, p.unit, m.qty_m, m.kind, m.reason, m.note, COALESCE(m.unit_cost_paise, p.purchase_price_paise) AS cost, u.full_name AS user_name
     FROM stock_movements m JOIN products p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.user_id
     WHERE m.deleted_at IS NULL AND m.at >= ? AND m.at < ? AND m.qty_m < 0 AND m.kind IN ('wastage', 'adjust', 'count')
     ORDER BY m.at DESC, m.id DESC`,
    [start, end],
  )
  const reasons = new Map<string, { reason: string; paise: number; entries: number }>()
  const products = new Map<string, { productId: string; productName: string; unit: string; qtyM: number; paise: number; entries: number }>()
  let total = 0
  let withoutCost = 0
  const entries = rows.map((r): WastageEntry => {
    const paise = worthPaise(-r.qty_m, r.cost ?? 0)
    const reason = text(r.reason) ?? (r.kind === 'count' ? 'Short in a count' : 'Other')
    total += paise
    if (paise === 0) withoutCost += 1
    const byReason = reasons.get(reason) ?? { reason, paise: 0, entries: 0 }
    byReason.paise += paise
    byReason.entries += 1
    reasons.set(reason, byReason)
    const byProduct = products.get(r.product_id) ?? { productId: r.product_id, productName: r.name, unit: r.unit, qtyM: 0, paise: 0, entries: 0 }
    byProduct.qtyM -= r.qty_m
    byProduct.paise += paise
    byProduct.entries += 1
    products.set(r.product_id, byProduct)
    return { id: r.id, at: r.at, productId: r.product_id, productName: r.name, unit: r.unit, quantity: fromMilli(-r.qty_m), reason, note: r.note, value: fromPaise(paise), userName: r.user_name }
  })
  const sales = (await salesTotals(ctx, from, to)).total
  return {
    from, to, entries, value: fromPaise(total), sales,
    percentOfSales: sales > 0 ? Math.round((fromPaise(total) / sales) * 1000) / 10 : null,
    byReason: [...reasons.values()].sort((a, b) => b.paise - a.paise || b.entries - a.entries).map((r) => ({ reason: r.reason, value: fromPaise(r.paise), entries: r.entries })),
    byProduct: [...products.values()].sort((a, b) => b.paise - a.paise || b.qtyM - a.qtyM).map((p) => ({ productId: p.productId, productName: p.productName, unit: p.unit, quantity: fromMilli(p.qtyM), value: fromPaise(p.paise), entries: p.entries })),
    withoutCost,
  }
}
