import { looseKey } from '@shop/core/productSearch'
import { MAX_STOCK_EDITS, qtyEditError } from '@shop/core/stockEdits'
import { logActivity } from '../activity'
import { inTransaction, ShopError, text, type Actor, type Ctx } from '../context'
import type { SqlValue } from '../driver'
import { getSettings } from '../settings'
import { addStockMovement } from '../stock'
import { fromMilli, fromPaise, toMilli } from '../units'
import { like, LOW_LEVEL_SQL, productBasics } from './common'

/*
 * The stock table: every product that keeps a stock count, with where it
 * stands against its low level. A number typed into the table becomes one
 * stock movement for the difference; the stock itself is never written.
 */

/** below: the records say less than nothing (sold while the count was wrong). */
export type StockState = 'in' | 'low' | 'out' | 'below'

export interface StockLine {
  productId: string
  name: string
  unit: string
  barcode: string
  categoryId: string
  categoryName: string
  shelf: string | null
  stock: number
  /** The level it is low at: its own, or the shop's. */
  lowLevel: number
  state: StockState
  purchasePrice: number
  sellingPrice: number
}

export interface StockTableQuery {
  search?: string
  /** Only this product. */
  productId?: string
  categoryId?: string
  shelf?: string
  /** attention: low, out or below zero together. */
  state?: StockState | 'attention'
  limit?: number
  offset?: number
}

interface Row {
  id: string; name: string; unit: string; barcode: string; category_id: string; category_name: string; shelf_location: string | null
  stock_m: number; level_m: number; purchase_price_paise: number; selling_price_paise: number
}

const stateOf = (stockM: number, levelM: number): StockState => (stockM < 0 ? 'below' : stockM === 0 ? 'out' : stockM <= levelM ? 'low' : 'in')

const STATE_SQL: Record<StockState | 'attention', string> = {
  below: 'COALESCE(s.total, 0) < 0',
  out: 'COALESCE(s.total, 0) = 0',
  low: `COALESCE(s.total, 0) > 0 AND COALESCE(s.total, 0) <= ${LOW_LEVEL_SQL}`,
  in: `COALESCE(s.total, 0) > ${LOW_LEVEL_SQL}`,
  attention: `COALESCE(s.total, 0) <= ${LOW_LEVEL_SQL}`,
}

const FROM = 'FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN stock_levels s ON s.product_id = p.id'
const KEPT = 'p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1'

/** Products that keep a stock count, A to Z; with `state: 'attention'` the emptiest first. */
export async function listStockTable(ctx: Ctx, query: StockTableQuery = {}): Promise<StockLine[]> {
  const shopLow = toMilli((await getSettings(ctx)).lowStockDefault)
  const where = [KEPT]
  const params: SqlValue[] = [shopLow]
  if (query.productId) { where.push('p.id = ?'); params.push(query.productId) }
  if (query.categoryId) { where.push('p.category_id = ?'); params.push(query.categoryId) }
  if (text(query.shelf)) { where.push('p.shelf_location = ? COLLATE NOCASE'); params.push(text(query.shelf)) }
  if (query.state) {
    where.push(STATE_SQL[query.state])
    if (query.state !== 'below' && query.state !== 'out') params.push(shopLow)
  }
  const q = String(query.search ?? '').trim()
  if (q) {
    const any = ["p.name LIKE ? ESCAPE '\\'", "p.name_ml LIKE ? ESCAPE '\\'", "p.short_name LIKE ? ESCAPE '\\'", 'p.barcode = ?', 'p.item_code = ?']
    params.push(like(q), like(q), like(q), q, q)
    const key = looseKey(q)
    if (key.length >= 2) { any.push("p.search_key LIKE ? ESCAPE '\\'"); params.push(like(key)) }
    where.push(`(${any.join(' OR ')})`)
  }
  const limit = Math.min(Math.max(Math.floor(query.limit ?? 50), 1), 500)
  const offset = Math.max(Math.floor(query.offset ?? 0), 0)
  const rows = await ctx.db.all<Row>(
    `SELECT p.id, p.name, p.unit, p.barcode, p.category_id, c.name AS category_name, p.shelf_location, COALESCE(s.total, 0) AS stock_m, ${LOW_LEVEL_SQL} AS level_m,
            p.purchase_price_paise, p.selling_price_paise
     ${FROM} WHERE ${where.join(' AND ')} ORDER BY ${query.state === 'attention' ? 'COALESCE(s.total, 0), ' : ''}p.name, p.id LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  )
  return rows.map((r) => ({
    productId: r.id, name: r.name, unit: r.unit, barcode: r.barcode, categoryId: r.category_id, categoryName: r.category_name, shelf: r.shelf_location, stock: fromMilli(r.stock_m), lowLevel: fromMilli(r.level_m),
    state: stateOf(r.stock_m, r.level_m), purchasePrice: fromPaise(r.purchase_price_paise), sellingPrice: fromPaise(r.selling_price_paise),
  }))
}

export interface StockTableTotals {
  products: number
  inStock: number
  low: number
  out: number
  /** Products whose records say less than nothing: they need a count. */
  belowZero: number
  /** Stock above zero at purchase price and at selling price. */
  valueAtCost: number
  valueAtSelling: number
  /** Products in stock with no purchase price (left out of valueAtCost). */
  withoutCost: number
}

export async function stockTableTotals(ctx: Ctx): Promise<StockTableTotals> {
  const shopLow = toMilli((await getSettings(ctx)).lowStockDefault)
  const row = await ctx.db.get<{ products: number; low: number | null; out: number | null; below: number | null; cost: number | null; selling: number | null; no_cost: number | null }>(
    `SELECT COUNT(*) AS products,
            SUM(CASE WHEN COALESCE(s.total, 0) > 0 AND COALESCE(s.total, 0) <= ${LOW_LEVEL_SQL} THEN 1 ELSE 0 END) AS low,
            SUM(CASE WHEN COALESCE(s.total, 0) = 0 THEN 1 ELSE 0 END) AS out,
            SUM(CASE WHEN COALESCE(s.total, 0) < 0 THEN 1 ELSE 0 END) AS below,
            SUM(CASE WHEN COALESCE(s.total, 0) > 0 THEN s.total * p.purchase_price_paise ELSE 0 END) AS cost,
            SUM(CASE WHEN COALESCE(s.total, 0) > 0 THEN s.total * p.selling_price_paise ELSE 0 END) AS selling,
            SUM(CASE WHEN COALESCE(s.total, 0) > 0 AND p.purchase_price_paise = 0 THEN 1 ELSE 0 END) AS no_cost
     ${FROM} WHERE ${KEPT}`,
    [shopLow],
  )
  const products = row?.products ?? 0
  const low = row?.low ?? 0
  const out = row?.out ?? 0
  const belowZero = row?.below ?? 0
  return {
    products, low, out, belowZero, inStock: products - low - out - belowZero,
    valueAtCost: fromPaise(Math.round((row?.cost ?? 0) / 1000)), valueAtSelling: fromPaise(Math.round((row?.selling ?? 0) / 1000)), withoutCost: row?.no_cost ?? 0,
  }
}

/** Shelves in use, A to Z (A2 before A10), for the pickers. */
export async function listShelves(ctx: Ctx): Promise<string[]> {
  const rows = await ctx.db.all<{ shelf: string }>(
    "SELECT DISTINCT TRIM(shelf_location) AS shelf FROM products p WHERE p.deleted_at IS NULL AND p.active = 1 AND TRIM(COALESCE(p.shelf_location, '')) <> ''",
  )
  const seen = new Map<string, string>()
  for (const row of rows) if (!seen.has(row.shelf.toLowerCase())) seen.set(row.shelf.toLowerCase(), row.shelf)
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

export interface StockEdit {
  productId: string
  /** The stock the shelf really has. */
  quantity: number
  /** The stock the table showed when the number was typed. */
  expected: number
  /** Its own reason; without one the reason of the whole save is used. */
  reason?: string | null
  note?: string | null
}

export interface StockEditSaved {
  productId: string
  name: string
  from: number
  to: number
}

/**
 * Saves the numbers typed into the stock table, all or none. Each product
 * whose number changed gets one movement for the difference, with the reason.
 * Refused when a product was sold or received after the table was shown.
 */
export async function saveStockEdits(ctx: Ctx, actor: Actor, edits: StockEdit[], reason: string): Promise<StockEditSaved[]> {
  if (!Array.isArray(edits) || edits.length === 0) throw new ShopError('Nothing was changed.')
  if (edits.length > MAX_STOCK_EDITS) throw new ShopError('Too many changes at once. Save {max} at a time.', { max: MAX_STOCK_EDITS })
  if (new Set(edits.map((e) => e.productId)).size !== edits.length) throw new ShopError('A product is in the changes twice.')
  return inTransaction(ctx, async (tx) => {
    const saved: StockEditSaved[] = []
    for (const edit of edits) {
      const why = text(edit.reason) ?? text(reason)
      if (!why) throw new ShopError('Choose a reason.')
      const product = await productBasics(tx, edit.productId)
      if (!product) throw new ShopError('This product no longer exists.')
      if (product.track_stock !== 1) throw new ShopError('{name} does not keep a stock count.', { name: product.name })
      const problem = qtyEditError(Number(edit.quantity))
      if (problem) throw new ShopError(problem)
      if (product.stock_m !== toMilli(edit.expected)) throw new ShopError('{name} was sold or received after you typed its stock. Check it again.', { name: product.name })
      const differenceM = toMilli(edit.quantity) - product.stock_m
      if (differenceM === 0) continue
      await addStockMovement(tx, actor, {
        productId: product.id, quantity: fromMilli(differenceM), kind: 'adjust', reason: why, note: edit.note, unitCost: fromPaise(product.purchase_price_paise),
      })
      saved.push({ productId: product.id, name: product.name, from: fromMilli(product.stock_m), to: fromMilli(toMilli(edit.quantity)) })
    }
    if (saved.length > 0) await logActivity(tx, actor, 'stock:edit', { reason: text(reason), changes: saved.map((s) => ({ productId: s.productId, name: s.name, from: s.from, to: s.to })) }, true)
    return saved
  })
}
