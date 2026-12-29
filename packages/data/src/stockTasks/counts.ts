import { qtyEditError } from '@shop/core/stockEdits'
import { logActivity } from '../activity'
import { inTransaction, insertRow, ShopError, softDelete, text, updateRow, type Actor, type Ctx } from '../context'
import type { SqlValue } from '../driver'
import { addStockMovement } from '../stock'
import { fromMilli, fromPaise, toMilli } from '../units'
import { productBasics, worthPaise } from './common'

/*
 * Counting stock. A count is opened for the whole shop, one category or one
 * shelf, and the numbers are kept line by line as the person walks along, so
 * a count survives the phone being put down. Nothing changes the stock until
 * the count is finished: then each line that differs writes one `count`
 * movement, all in one transaction.
 *
 * A line remembers when it was counted. If the product was sold or received
 * after that moment, the number on the shelf is no longer what was counted,
 * and the line has to be counted again before the count can be finished.
 */

export type CountScope = { kind: 'all' } | { kind: 'category'; categoryId: string } | { kind: 'shelf'; shelf: string }

export interface StockCount {
  id: string
  scope: 'all' | 'category' | 'shelf'
  /** The category's id or the shelf. */
  scopeValue: string | null
  /** The category's or shelf's name as it was when the count began. */
  scopeName: string | null
  status: 'open' | 'finished' | 'cancelled'
  startedAt: string
  userName: string | null
  finishedAt: string | null
  /** Filled when finished. */
  linesCounted: number
  linesShort: number
  linesOver: number
  shortValue: number
  overValue: number
}

export interface StockCountLine {
  productId: string
  name: string
  unit: string
  barcode: string
  categoryName: string
  shelf: string | null
  /** Stock on record: now for an open count, before the count for a finished one. */
  stock: number
  /** Null: not counted yet. */
  counted: number | null
  countedAt: string | null
  /** counted − stock. */
  difference: number | null
  /** The difference at purchase price (minus: short). */
  value: number
  /** Sold or received after it was counted: count it again. */
  recount: boolean
}

export interface StockCountSummary {
  /** Products in the count, and how many have a number. */
  total: number
  counted: number
  short: number
  over: number
  /** What is short and what is over, at purchase price (both shown as plus). */
  shortValue: number
  overValue: number
  recount: number
}

export interface StockCountDetail extends StockCount {
  lines: StockCountLine[]
  summary: StockCountSummary
}

interface CountRow {
  id: string; scope: 'all' | 'category' | 'shelf'; scope_value: string | null; scope_name: string | null; status: 'open' | 'finished' | 'cancelled'; started_at: string; user_name: string | null
  finished_at: string | null; lines_counted: number; lines_short: number; lines_over: number; short_paise: number; over_paise: number
}

const COUNT_COLUMNS = 'id, scope, scope_value, scope_name, status, started_at, user_name, finished_at, lines_counted, lines_short, lines_over, short_paise, over_paise'

const toCount = (r: CountRow): StockCount => ({
  id: r.id, scope: r.scope, scopeValue: r.scope_value, scopeName: r.scope_name, status: r.status, startedAt: r.started_at, userName: r.user_name, finishedAt: r.finished_at,
  linesCounted: r.lines_counted, linesShort: r.lines_short, linesOver: r.lines_over, shortValue: fromPaise(r.short_paise), overValue: fromPaise(r.over_paise),
})

async function countRow(ctx: Ctx, id: string): Promise<CountRow> {
  const row = await ctx.db.get<CountRow>(`SELECT ${COUNT_COLUMNS} FROM stock_counts WHERE id = ? AND deleted_at IS NULL`, [String(id ?? '')])
  if (!row) throw new ShopError('This count no longer exists.')
  return row
}

async function openCountRow(ctx: Ctx, id: string): Promise<CountRow> {
  const row = await countRow(ctx, id)
  if (row.status !== 'open') throw new ShopError('This count is already closed.')
  return row
}

/** Which products a count covers, as SQL on products `p`. */
function scopeSql(row: Pick<CountRow, 'scope' | 'scope_value'>): { sql: string; params: SqlValue[] } {
  if (row.scope === 'category') return { sql: 'p.category_id = ?', params: [row.scope_value] }
  if (row.scope === 'shelf') return { sql: 'TRIM(p.shelf_location) = ? COLLATE NOCASE', params: [row.scope_value] }
  return { sql: '1 = 1', params: [] }
}

/** Opens a count. Only one count is open at a time, so two people do not correct the same shelf twice. */
export async function startStockCount(ctx: Ctx, actor: Actor, scope: CountScope): Promise<string> {
  return inTransaction(ctx, async (tx) => {
    if (await tx.db.get("SELECT 1 AS yes FROM stock_counts WHERE status = 'open' AND deleted_at IS NULL")) throw new ShopError('Another count is still open. Finish or cancel it first.')
    let value: string | null = null
    let name: string | null = null
    if (scope.kind === 'category') {
      const category = await tx.db.get<{ id: string; name: string }>('SELECT id, name FROM categories WHERE id = ? AND deleted_at IS NULL', [String(scope.categoryId ?? '')])
      if (!category) throw new ShopError('Choose a category.')
      value = category.id
      name = category.name
    } else if (scope.kind === 'shelf') {
      value = text(scope.shelf)
      if (!value) throw new ShopError('Choose a shelf.')
      name = value
    }
    const where = scopeSql({ scope: scope.kind, scope_value: value })
    const any = await tx.db.get(`SELECT 1 AS yes FROM products p WHERE p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND ${where.sql} LIMIT 1`, where.params)
    if (!any) throw new ShopError('There is nothing to count there.')
    const id = await insertRow(tx, 'stock_counts', { scope: scope.kind, scope_value: value, scope_name: name, status: 'open', started_at: tx.now().toISOString(), user_id: actor.id, user_name: actor.name })
    await logActivity(tx, actor, 'stock:countStart', { id, scope: scope.kind, name }, false)
    return id
  })
}

export async function getOpenStockCount(ctx: Ctx): Promise<StockCount | null> {
  const row = await ctx.db.get<CountRow>(`SELECT ${COUNT_COLUMNS} FROM stock_counts WHERE status = 'open' AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 1`)
  return row ? toCount(row) : null
}

/** Counts, newest first. */
export async function listStockCounts(ctx: Ctx, limit = 30): Promise<StockCount[]> {
  const rows = await ctx.db.all<CountRow>(`SELECT ${COUNT_COLUMNS} FROM stock_counts WHERE deleted_at IS NULL ORDER BY started_at DESC, id DESC LIMIT ?`, [Math.min(Math.max(Math.floor(limit), 1), 200)])
  return rows.map(toCount)
}

interface LineRow {
  product_id: string; name: string; unit: string; barcode: string; category_name: string; shelf_location: string | null; stock_m: number
  counted_m: number | null; expected_m: number | null; cost_paise: number | null; counted_at: string | null; moved: number | null
}

/**
 * A count with its lines. Open: every product it covers, counted or not, with
 * the stock on record now. Closed: the lines that were counted, as they stood.
 */
export async function getStockCount(ctx: Ctx, id: string): Promise<StockCountDetail> {
  const row = await countRow(ctx, id)
  const open = row.status === 'open'
  const where = scopeSql(row)
  const rows = await ctx.db.all<LineRow>(
    `SELECT p.id AS product_id, p.name, p.unit, p.barcode, c.name AS category_name, p.shelf_location, COALESCE(s.total, 0) AS stock_m,
            l.counted_m, l.expected_m, COALESCE(l.cost_paise, p.purchase_price_paise) AS cost_paise, l.counted_at,
            (SELECT 1 FROM stock_movements m WHERE m.product_id = p.id AND m.deleted_at IS NULL AND m.at > l.counted_at LIMIT 1) AS moved
     FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN stock_levels s ON s.product_id = p.id
     LEFT JOIN stock_count_lines l ON l.product_id = p.id AND l.count_id = ? AND l.deleted_at IS NULL
     WHERE ${open ? `(l.id IS NOT NULL OR (p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND ${where.sql}))` : 'l.id IS NOT NULL'}
     ORDER BY p.shelf_location IS NULL, p.shelf_location COLLATE NOCASE, c.name, p.name, p.id`,
    open ? [row.id, ...where.params] : [row.id],
  )
  const summary: StockCountSummary = { total: rows.length, counted: 0, short: 0, over: 0, shortValue: 0, overValue: 0, recount: 0 }
  let shortPaise = 0
  let overPaise = 0
  const lines = rows.map((r): StockCountLine => {
    // A closed count shows the stock it found; an open one is measured against the stock now, which is what finishing will use.
    const stockM = open ? r.stock_m : r.expected_m ?? r.stock_m
    const differenceM = r.counted_m === null ? null : r.counted_m - stockM
    const paise = differenceM === null ? 0 : worthPaise(differenceM, r.cost_paise ?? 0)
    const recount = open && r.counted_m !== null && r.moved === 1
    if (differenceM !== null) {
      summary.counted += 1
      if (differenceM < 0) { summary.short += 1; shortPaise -= paise }
      if (differenceM > 0) { summary.over += 1; overPaise += paise }
      if (recount) summary.recount += 1
    }
    return {
      productId: r.product_id, name: r.name, unit: r.unit, barcode: r.barcode, categoryName: r.category_name, shelf: r.shelf_location, stock: fromMilli(stockM),
      counted: r.counted_m === null ? null : fromMilli(r.counted_m), countedAt: r.counted_at, difference: differenceM === null ? null : fromMilli(differenceM), value: fromPaise(paise), recount,
    }
  })
  summary.shortValue = fromPaise(shortPaise)
  summary.overValue = fromPaise(overPaise)
  return { ...toCount(row), lines, summary }
}

async function writeLine(tx: Ctx, actor: Actor, count: CountRow, productId: string, counted: number | 'same' | null): Promise<void> {
  const existing = await tx.db.get<{ id: string }>('SELECT id FROM stock_count_lines WHERE count_id = ? AND product_id = ? AND deleted_at IS NULL', [count.id, productId])
  if (counted === null) {
    if (existing) await softDelete(tx, 'stock_count_lines', existing.id)
    return
  }
  const product = await productBasics(tx, productId)
  if (!product) throw new ShopError('This product no longer exists.')
  if (product.track_stock !== 1) throw new ShopError('{name} does not keep a stock count.', { name: product.name })
  const where = scopeSql(count)
  if (!(await tx.db.get(`SELECT 1 AS yes FROM products p WHERE p.id = ? AND ${where.sql}`, [product.id, ...where.params]))) throw new ShopError('{name} is not part of this count.', { name: product.name })
  let countedM = product.stock_m
  if (counted !== 'same') {
    const problem = qtyEditError(Number(counted))
    if (problem) throw new ShopError(problem)
    countedM = toMilli(counted)
  } else if (countedM < 0) {
    // "Same" cannot agree with records that say less than nothing.
    throw new ShopError('The records show less than zero for {name}. Count it and type the number.', { name: product.name })
  }
  const values = { counted_m: countedM, expected_m: product.stock_m, cost_paise: product.purchase_price_paise, counted_at: tx.now().toISOString(), user_id: actor.id }
  if (existing) await updateRow(tx, 'stock_count_lines', existing.id, values)
  else await insertRow(tx, 'stock_count_lines', { count_id: count.id, product_id: product.id, ...values })
}

/** Keeps the number counted for one product (null takes the line out again). Stock is not changed. */
export async function setCountLine(ctx: Ctx, actor: Actor, countId: string, productId: string, counted: number | null): Promise<void> {
  await inTransaction(ctx, async (tx) => writeLine(tx, actor, await openCountRow(tx, countId), productId, counted))
}

/** "Same": the shelf has what the records say, for one product or several. */
export async function markCountSame(ctx: Ctx, actor: Actor, countId: string, productIds: string[]): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const count = await openCountRow(tx, countId)
    for (const productId of new Set(productIds)) await writeLine(tx, actor, count, productId, 'same')
  })
}

export interface StockCountResult {
  counted: number
  short: number
  over: number
  shortValue: number
  overValue: number
  /** Movements written: one for each line that differed. */
  changed: number
}

/**
 * Finishes a count: every counted line that differs from the stock on record
 * writes one `count` movement, together or not at all. Refused while a line
 * was sold or received after it was counted.
 */
export async function finishStockCount(ctx: Ctx, actor: Actor, countId: string): Promise<StockCountResult> {
  return inTransaction(ctx, async (tx) => {
    const count = await openCountRow(tx, countId)
    const lines = await tx.db.all<{ id: string; product_id: string; name: string; counted_m: number; counted_at: string; stock_m: number; purchase_price_paise: number; moved: number | null }>(
      `SELECT l.id, l.product_id, p.name, l.counted_m, l.counted_at, COALESCE(s.total, 0) AS stock_m, p.purchase_price_paise,
              (SELECT 1 FROM stock_movements m WHERE m.product_id = l.product_id AND m.deleted_at IS NULL AND m.at > l.counted_at LIMIT 1) AS moved
       FROM stock_count_lines l JOIN products p ON p.id = l.product_id LEFT JOIN stock_levels s ON s.product_id = l.product_id
       WHERE l.count_id = ? AND l.deleted_at IS NULL ORDER BY p.name, l.id`,
      [count.id],
    )
    if (lines.length === 0) throw new ShopError('Nothing is counted yet.')
    const stale = lines.filter((line) => line.moved === 1)
    if (stale.length === 1) throw new ShopError('{name} was sold or received after you counted it. Count it again.', { name: stale[0].name })
    if (stale.length > 1) throw new ShopError('{name} and {more} more were sold or received after you counted them. Count them again.', { name: stale[0].name, more: stale.length - 1 })
    const result: StockCountResult = { counted: lines.length, short: 0, over: 0, shortValue: 0, overValue: 0, changed: 0 }
    let shortPaise = 0
    let overPaise = 0
    for (const line of lines) {
      const differenceM = line.counted_m - line.stock_m
      let movementId: string | null = null
      if (differenceM !== 0) {
        movementId = await addStockMovement(tx, actor, {
          productId: line.product_id, quantity: fromMilli(differenceM), kind: 'count', reason: differenceM < 0 ? 'Short in a count' : 'Over in a count',
          refTable: 'stock_counts', refId: count.id, unitCost: fromPaise(line.purchase_price_paise),
        })
        const paise = worthPaise(Math.abs(differenceM), line.purchase_price_paise)
        if (differenceM < 0) { result.short += 1; shortPaise += paise } else { result.over += 1; overPaise += paise }
        result.changed += 1
      }
      // The line keeps the stock it was measured against, so the count can be read later as it was.
      await updateRow(tx, 'stock_count_lines', line.id, { expected_m: line.stock_m, cost_paise: line.purchase_price_paise, movement_id: movementId })
    }
    result.shortValue = fromPaise(shortPaise)
    result.overValue = fromPaise(overPaise)
    await updateRow(tx, 'stock_counts', count.id, {
      status: 'finished', finished_at: tx.now().toISOString(), finished_by: actor.name, lines_counted: result.counted, lines_short: result.short, lines_over: result.over, short_paise: shortPaise, over_paise: overPaise,
    })
    await logActivity(tx, actor, 'stock:countFinish', { id: count.id, scope: count.scope, name: count.scope_name, ...result }, true)
    return result
  })
}

/** Gives up a count: its numbers are kept for the record, and the stock is left as it was. */
export async function cancelStockCount(ctx: Ctx, actor: Actor, countId: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const count = await openCountRow(tx, countId)
    await updateRow(tx, 'stock_counts', count.id, { status: 'cancelled', finished_at: tx.now().toISOString(), finished_by: actor.name })
    await logActivity(tx, actor, 'stock:countCancel', { id: count.id, scope: count.scope, name: count.scope_name }, true)
  })
}
