import {
  addDays, COVER_DAYS, expectedDemand, lastYearRatio, orderEstimate, purchaseOrderText, reorderReason, suggestOrderQty, weekdayFactors, type OrderLine, type SalesSeason,
} from '@shop/core/reorder'
import { logActivity } from '../activity'
import { localDay } from '../bills'
import { inTransaction, insertRow, ShopError, softDelete, text, updateRow, type Actor, type Ctx } from '../context'
import { getSettings } from '../settings'
import { fromMilli, fromPaise, toMilli } from '../units'
import { isDay, LOW_LEVEL_SQL } from './common'

/*
 * What to order: festival seasons the shop expects, "shelf empty" marks from
 * the till, and the reorder list by supplier. The rules (when a product goes
 * on the list, how much to order, why) are the ones in @shop/core/reorder.
 *
 * The usual supplier of a product is its own, else the supplier of its
 * latest purchase, else its category's.
 */

// ---------- festival and busy seasons ----------

export interface FestivalSeason {
  id: string
  name: string
  /** First and last day, YYYY-MM-DD. */
  startDate: string
  endDate: string
  /** 40 = sells 40% more in these days; -20 = 20% less. */
  extraPercent: number
  /** Only this category; every product when null. */
  categoryId: string | null
  categoryName: string | null
}

export interface FestivalSeasonInput {
  name: string
  startDate: string
  endDate: string
  extraPercent: number
  categoryId?: string | null
}

const MAX_SEASONS = 200

/** Every season, latest first. */
export async function listSeasons(ctx: Ctx): Promise<FestivalSeason[]> {
  const rows = await ctx.db.all<{ id: string; name: string; start_date: string; end_date: string; extra_percent: number; category_id: string | null; category_name: string | null }>(
    `SELECT s.id, s.name, s.start_date, s.end_date, s.extra_percent, s.category_id, c.name AS category_name
     FROM festival_seasons s LEFT JOIN categories c ON c.id = s.category_id WHERE s.deleted_at IS NULL ORDER BY s.start_date DESC, s.id DESC`,
  )
  return rows.map((r) => ({ id: r.id, name: r.name, startDate: r.start_date, endDate: r.end_date, extraPercent: r.extra_percent, categoryId: r.category_id, categoryName: r.category_name }))
}

/** Adds a season, or changes one when `id` is given. Returns its id. */
export async function saveSeason(ctx: Ctx, actor: Actor, id: string | null, input: FestivalSeasonInput): Promise<string> {
  return inTransaction(ctx, async (tx) => {
    const name = text(input.name)?.slice(0, 60)
    if (!name) throw new ShopError('Give the season a name, e.g. Onam.')
    if (!isDay(input.startDate) || !isDay(input.endDate)) throw new ShopError('Choose the first and last day.')
    if (input.endDate < input.startDate) throw new ShopError('The last day is before the first day.')
    if (addDays(input.startDate, 92) < input.endDate) throw new ShopError('A season can be at most 3 months long.')
    const extra = Number(input.extraPercent)
    if (!Number.isInteger(extra) || extra < -90 || extra > 500 || extra === 0) throw new ShopError('Extra sales must be a whole percent from -90 to 500 (not 0).')
    const categoryId = text(input.categoryId)
    if (categoryId && !(await tx.db.get('SELECT 1 AS yes FROM categories WHERE id = ? AND deleted_at IS NULL', [categoryId]))) throw new ShopError('That category no longer exists.')
    const values = { name, start_date: input.startDate, end_date: input.endDate, extra_percent: extra, category_id: categoryId }
    let savedId = id
    if (savedId) {
      if (!(await updateRow(tx, 'festival_seasons', savedId, values))) throw new ShopError('This season no longer exists.')
    } else {
      const count = await tx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM festival_seasons WHERE deleted_at IS NULL')
      if ((count?.n ?? 0) >= MAX_SEASONS) throw new ShopError('At most {max} seasons. Delete old ones first.', { max: MAX_SEASONS })
      savedId = await insertRow(tx, 'festival_seasons', values)
    }
    await logActivity(tx, actor, id ? 'stock:seasonUpdate' : 'stock:seasonAdd', { id: savedId, name, from: input.startDate, to: input.endDate, extraPercent: extra }, false)
    return savedId
  })
}

export async function deleteSeason(ctx: Ctx, actor: Actor, id: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    if (!(await softDelete(tx, 'festival_seasons', id))) throw new ShopError('This season no longer exists.')
    await logActivity(tx, actor, 'stock:seasonDelete', { id }, false)
  })
}

// ---------- "shelf empty" marks ----------

/** Marks the shelf of a product as empty, so it is on the reorder list. A product has one open mark; marking again keeps the first. */
export async function flagShelfEmpty(ctx: Ctx, actor: Actor, productId: string): Promise<{ created: boolean }> {
  return inTransaction(ctx, async (tx) => {
    const product = await tx.db.get<{ name: string }>('SELECT name FROM products WHERE id = ? AND deleted_at IS NULL', [String(productId ?? '')])
    if (!product) throw new ShopError('This product no longer exists.')
    if (await tx.db.get('SELECT 1 AS yes FROM shelf_flags WHERE product_id = ? AND resolved_at IS NULL AND deleted_at IS NULL', [productId])) return { created: false }
    await insertRow(tx, 'shelf_flags', { product_id: productId, at: tx.now().toISOString(), user_id: actor.id, user_name: actor.name })
    await logActivity(tx, actor, 'stock:shelfEmpty', { productId, name: product.name }, false)
    return { created: true }
  })
}

/** Takes back a mark made by mistake. Only the person who made it can; anyone else's is cleared with "refilled". */
export async function unflagShelfEmpty(ctx: Ctx, actor: Actor, productId: string): Promise<{ removed: boolean }> {
  return inTransaction(ctx, async (tx) => {
    const open = await tx.db.get<{ id: string; user_id: string | null }>('SELECT id, user_id FROM shelf_flags WHERE product_id = ? AND resolved_at IS NULL AND deleted_at IS NULL', [String(productId ?? '')])
    if (!open) return { removed: false }
    if ((open.user_id ?? null) !== (actor.id ?? null)) throw new ShopError('This shelf was marked empty by someone else. A manager can clear it in Stock.')
    await softDelete(tx, 'shelf_flags', open.id)
    return { removed: true }
  })
}

/** Closes the open "shelf empty" marks of these products: the shelves are refilled. Returns how many were closed. */
export async function markShelvesRefilled(ctx: Ctx, actor: Actor, productIds: string[]): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    let closed = 0
    for (const productId of new Set(productIds)) {
      const open = await tx.db.get<{ id: string }>('SELECT id FROM shelf_flags WHERE product_id = ? AND resolved_at IS NULL AND deleted_at IS NULL', [productId])
      if (!open) continue
      await updateRow(tx, 'shelf_flags', open.id, { resolved_at: tx.now().toISOString(), resolved_by: actor.name })
      closed += 1
    }
    if (closed > 0) await logActivity(tx, actor, 'stock:shelfRefilled', { products: closed }, false)
    return closed
  })
}

// ---------- the reorder list ----------

export type ReorderWhy = 'flagged' | 'out' | 'low' | 'running-out'

export interface ReorderLine {
  productId: string
  name: string
  unit: string
  stock: number
  lowLevel: number
  /** Sold in the last 30 days. */
  sold30: number
  /** Expected sales in the next two weeks (busy days, festival seasons and last year counted). */
  expected: number
  reason: ReorderWhy
  suggestedQty: number
  /** Why the expected sales differ from the plain 30-day rate, as written by the rule (English). */
  notes: string[]
  /** Purchase price of one unit; 0 when not known. */
  lastCost: number
  /** When its shelf was marked empty at the till, and by whom. */
  flaggedAt: string | null
  flaggedBy: string | null
}

export interface ReorderGroup {
  /** Null: products with no supplier on record. */
  supplierId: string | null
  supplierName: string | null
  supplierPhone: string | null
  lines: ReorderLine[]
  /** The suggested quantities at purchase price. */
  estimate: number
}

async function shopWeekdayFactors(ctx: Ctx, today: string): Promise<number[]> {
  // A bill's date is the shop's local time, so its day and weekday are read straight from it.
  const rows = await ctx.db.all<{ weekday: number; sales: number; days: number }>(
    `SELECT CAST(strftime('%w', substr(bill_date, 1, 10)) AS INTEGER) AS weekday, SUM(total_paise) AS sales, COUNT(DISTINCT substr(bill_date, 1, 10)) AS days
     FROM invoices WHERE deleted_at IS NULL AND status <> 'cancelled' AND bill_date >= ? AND bill_date < ? GROUP BY weekday`,
    [addDays(today, -56), today],
  )
  const sales = [0, 0, 0, 0, 0, 0, 0]
  const days = [0, 0, 0, 0, 0, 0, 0]
  for (const row of rows) {
    if (row.weekday < 0 || row.weekday > 6) continue
    sales[row.weekday] = Number(row.sales) || 0
    days[row.weekday] = Number(row.days) || 0
  }
  return weekdayFactors(sales, days)
}

const RANK: Record<ReorderWhy, number> = { flagged: 0, out: 1, low: 2, 'running-out': 3 }

/**
 * Products to order now, by supplier (A to Z, those without a supplier last):
 * shelf marked empty, out of stock, low, or running out within a week at the
 * expected rate.
 */
export async function reorderList(ctx: Ctx): Promise<ReorderGroup[]> {
  const today = localDay(ctx.now())
  const shopLow = toMilli((await getSettings(ctx)).lowStockDefault)
  // Last year, 52 weeks back (the same weekdays): the next two weeks, and the 8 weeks before them.
  const lastYearStart = addDays(today, -364)
  const lastYearEnd = addDays(lastYearStart, COVER_DAYS)
  const lastYearBefore = addDays(lastYearStart, -56)
  const first = await ctx.db.get<{ day: string | null }>("SELECT MIN(substr(bill_date, 1, 10)) AS day FROM invoices WHERE deleted_at IS NULL AND status <> 'cancelled'")
  const hasLastYear = Boolean(first?.day && first.day <= lastYearBefore)
  const weekday = await shopWeekdayFactors(ctx, today)
  const lastDay = addDays(today, COVER_DAYS - 1)
  // The rule was written for numbered records; it only ever compares the ids, so the text ids pass through it unchanged.
  const seasons = (await listSeasons(ctx)).filter((season) => season.endDate >= today && season.startDate <= lastDay) as unknown as SalesSeason[]
  const SOLD = (from: string, to: string) =>
    `(SELECT COALESCE(SUM(ii.qty_m), 0) FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
       WHERE ii.product_id = p.id AND ii.deleted_at IS NULL AND i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.bill_date >= ${from} AND i.bill_date < ${to})`
  const rows = await ctx.db.all<{
    id: string; name: string; unit: string; category_id: string; stock_m: number; level_m: number; purchase_price_paise: number; track_stock: number
    sold30_m: number; ly_those_m: number; ly_before_m: number; flag_at: string | null; flag_by: string | null; supplier_id: string | null; supplier_name: string | null; supplier_phone: string | null
  }>(
    `SELECT q.*, s.id AS supplier_id, s.name AS supplier_name, NULLIF(TRIM(s.phone), '') AS supplier_phone FROM (
       SELECT p.id, p.name, p.unit, p.category_id, COALESCE(l.total, 0) AS stock_m, ${LOW_LEVEL_SQL} AS level_m, p.purchase_price_paise, p.track_stock,
              ${SOLD('?', "'9999'")} AS sold30_m,
              ${hasLastYear ? SOLD('?', '?') : '0'} AS ly_those_m,
              ${hasLastYear ? SOLD('?', '?') : '0'} AS ly_before_m,
              f.at AS flag_at, f.user_name AS flag_by,
              COALESCE(p.supplier_id,
                (SELECT pu.supplier_id FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id
                  WHERE pi.product_id = p.id AND pi.deleted_at IS NULL AND pu.deleted_at IS NULL AND pu.status = 'saved' ORDER BY pu.received_date DESC, pu.at DESC LIMIT 1),
                c.default_supplier_id) AS usual_supplier
       FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN stock_levels l ON l.product_id = p.id
       LEFT JOIN shelf_flags f ON f.product_id = p.id AND f.resolved_at IS NULL AND f.deleted_at IS NULL
       WHERE p.deleted_at IS NULL AND p.active = 1 AND (p.track_stock = 1 OR f.id IS NOT NULL)
     ) q LEFT JOIN suppliers s ON s.id = q.usual_supplier AND s.deleted_at IS NULL`,
    [shopLow, addDays(today, -30), ...(hasLastYear ? [lastYearStart, lastYearEnd, lastYearBefore, lastYearStart] : [])],
  )
  const groups = new Map<string, ReorderGroup>()
  for (const row of rows) {
    const sold30 = fromMilli(row.sold30_m)
    const lastYear = hasLastYear ? lastYearRatio(fromMilli(row.ly_those_m), fromMilli(row.ly_before_m), COVER_DAYS, 56) : null
    const demand = expectedDemand({ sold30, weekday, seasons, categoryId: row.category_id as unknown as number, lastYear, today })
    const input = { stockQty: fromMilli(row.stock_m), sold30, lowLevel: fromMilli(row.level_m), shelfFlagged: Boolean(row.flag_at), forecastWeek: demand.week, forecastCover: demand.cover }
    const reason = reorderReason(input)
    if (!reason) continue
    const key = row.supplier_id ?? ''
    const group = groups.get(key) ?? { supplierId: row.supplier_id, supplierName: row.supplier_name, supplierPhone: row.supplier_phone, lines: [], estimate: 0 }
    group.lines.push({
      productId: row.id, name: row.name, unit: row.unit, stock: fromMilli(row.stock_m), lowLevel: fromMilli(row.level_m), sold30, expected: Math.round(demand.cover * 10) / 10,
      reason, suggestedQty: suggestOrderQty(input), notes: demand.notes, lastCost: fromPaise(row.purchase_price_paise), flaggedAt: row.flag_at, flaggedBy: row.flag_by,
    })
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      lines: group.lines.sort((a, b) => RANK[a.reason] - RANK[b.reason] || a.name.localeCompare(b.name)),
      estimate: orderEstimate(group.lines.map((line) => ({ name: line.name, unit: line.unit, quantity: line.suggestedQty, lastCost: line.lastCost }))),
    }))
    .sort((a, b) => (a.supplierName === null ? 1 : b.supplierName === null ? -1 : a.supplierName.localeCompare(b.supplierName)))
}

const MAX_ORDER_LINES = 200

export interface SupplierOrder {
  /** The order as a message; *text* shows bold in WhatsApp. */
  text: string
  supplierName: string | null
  phone: string | null
  /** At purchase prices. */
  estimate: number
}

/**
 * The order message for a supplier. Names, units and the shop's details are
 * read here, so the screen only chooses products and quantities. The message
 * is in English, as it goes to the supplier.
 */
export async function supplierOrderText(ctx: Ctx, supplierId: string | null, lines: Array<{ productId: string; quantity: number }>): Promise<SupplierOrder> {
  if (!Array.isArray(lines) || lines.length === 0) throw new ShopError('Add at least one product to the order.')
  if (lines.length > MAX_ORDER_LINES) throw new ShopError('An order can have at most {max} products.', { max: MAX_ORDER_LINES })
  const supplier = supplierId ? await ctx.db.get<{ name: string; phone: string | null }>('SELECT name, phone FROM suppliers WHERE id = ? AND deleted_at IS NULL', [supplierId]) : undefined
  if (supplierId && !supplier) throw new ShopError('This supplier no longer exists.')
  const order: OrderLine[] = []
  for (const line of lines) {
    const quantity = Number(line.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) throw new ShopError('Each quantity must be more than 0.')
    const product = await ctx.db.get<{ name: string; unit: string; purchase_price_paise: number }>('SELECT name, unit, purchase_price_paise FROM products WHERE id = ? AND deleted_at IS NULL', [String(line.productId ?? '')])
    if (!product) throw new ShopError('One of the products no longer exists. Open the list again.')
    order.push({ name: product.name, unit: product.unit, quantity, lastCost: fromPaise(product.purchase_price_paise) })
  }
  const settings = await getSettings(ctx)
  const [year, month, date] = localDay(ctx.now()).split('-')
  const message = purchaseOrderText({ name: settings.storeName.trim() || 'our shop', phone: settings.phone.trim() || null }, supplier?.name ?? '', order, `${date}/${month}/${year}`)
  return {
    // Without a supplier on record there is nobody to name.
    text: supplier ? message : message.split('\n').filter((line) => line !== 'To: ').join('\n'),
    supplierName: supplier?.name ?? null, phone: text(supplier?.phone), estimate: orderEstimate(order),
  }
}
