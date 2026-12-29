import { logActivity } from '../activity'
import { localDay } from '../bills'
import { inTransaction, insertRow, ShopError, softDelete, text, type Actor, type Ctx } from '../context'
import { getSettings } from '../settings'
import { fromMilli, fromPaise, toMilli, toPaise } from '../units'
import { isDay, worthPaise } from './common'

/*
 * Expiry. A batch is written for goods that come in (batch number, expiry
 * date, how much). Sales are not tied to a batch, so what is left of each
 * batch is estimated: the stock on hand is taken to be from the newest goods,
 * because older stock is sold first, as on a shelf.
 *
 * A date somebody read off the shelf says more than that estimate: for such a
 * product the shelf dates are used, plus whatever came in after the shelf was
 * looked at.
 */

export interface BatchInput {
  productId: string
  batchNo?: string | null
  /** YYYY-MM-DD; null for goods that came without a date. */
  expiryDate?: string | null
  /** How much came in. */
  quantity: number
  /** The day the goods came in; today when left out. */
  receivedDate?: string | null
  /** Cost of one unit, to value what expires. */
  unitCost?: number | null
  /** The record it came from, e.g. 'purchases' and the purchase's id. */
  refTable?: string | null
  refId?: string | null
}

/**
 * Writes the batch of goods that came in, as part of a larger change (a
 * purchase): call it inside that change's transaction. It does not move
 * stock; the purchase's own movement does.
 */
export async function addBatch(tx: Ctx, actor: Actor | null, input: BatchInput): Promise<string> {
  const expiry = text(input.expiryDate)
  if (expiry !== null && !isDay(expiry)) throw new ShopError('The expiry date is not a real date.')
  const received = text(input.receivedDate) ?? localDay(tx.now())
  if (!isDay(received)) throw new ShopError('Choose the day the goods came in.')
  const qtyM = toMilli(input.quantity)
  if (!Number.isFinite(qtyM) || qtyM <= 0) throw new ShopError('The quantity of a batch must be more than 0.')
  if (!(await tx.db.get('SELECT 1 AS yes FROM products WHERE id = ? AND deleted_at IS NULL', [String(input.productId ?? '')]))) throw new ShopError('This product no longer exists.')
  return insertRow(tx, 'product_batches', {
    product_id: input.productId, source: 'purchase', batch_no: text(input.batchNo), expiry_date: expiry, received_m: qtyM, received_date: received,
    cost_paise: input.unitCost === null || input.unitCost === undefined ? null : toPaise(input.unitCost), ref_table: input.refTable ?? null, ref_id: input.refId ?? null,
    user_id: actor?.id ?? null, user_name: actor?.name ?? null,
  })
}

/** Takes away the batches a record wrote (a purchase that was cancelled). Returns how many. */
export async function removeBatchesOf(tx: Ctx, refTable: string, refId: string): Promise<number> {
  const rows = await tx.db.all<{ id: string }>('SELECT id FROM product_batches WHERE ref_table = ? AND ref_id = ? AND deleted_at IS NULL', [refTable, refId])
  for (const row of rows) await softDelete(tx, 'product_batches', row.id)
  return rows.length
}

export interface ShelfDate {
  expiryDate: string
  /** How many packs carry this date; null when not counted. */
  quantity?: number | null
}

export interface ShelfExpiry {
  productId: string
  /** What was last read off the shelf, soonest first. */
  dates: Array<{ expiryDate: string; quantity: number | null }>
  notedBy: string | null
  notedAt: string | null
  /** What the goods that came in say, with the stock estimated left of each. */
  fromBatches: Array<{ batch: string; expiryDate: string; quantity: number }>
}

const MAX_SHELF_DATES = 20

/**
 * The shelf expiry check: the dates somebody read off the shelf for one
 * product replace the ones noted before (an empty list clears them).
 */
export async function noteShelfExpiry(ctx: Ctx, actor: Actor, productId: string, dates: ShelfDate[]): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const product = await tx.db.get<{ name: string }>('SELECT name FROM products WHERE id = ? AND deleted_at IS NULL', [String(productId ?? '')])
    if (!product) throw new ShopError('This product no longer exists.')
    if (!Array.isArray(dates) || dates.length > MAX_SHELF_DATES) throw new ShopError('At most {max} dates for one product.', { max: MAX_SHELF_DATES })
    const seen = new Set<string>()
    for (const date of dates) {
      if (!isDay(date.expiryDate)) throw new ShopError('The expiry date is not a real date.')
      if (seen.has(date.expiryDate)) throw new ShopError('The same date is there twice.')
      seen.add(date.expiryDate)
      if (date.quantity !== null && date.quantity !== undefined && !(toMilli(date.quantity) > 0)) throw new ShopError('The quantity of a batch must be more than 0.')
    }
    const old = await tx.db.all<{ id: string }>("SELECT id FROM product_batches WHERE product_id = ? AND source = 'shelf' AND deleted_at IS NULL", [productId])
    for (const row of old) await softDelete(tx, 'product_batches', row.id)
    const today = localDay(tx.now())
    for (const date of dates) {
      await insertRow(tx, 'product_batches', {
        product_id: productId, source: 'shelf', expiry_date: date.expiryDate, received_m: date.quantity === null || date.quantity === undefined ? null : toMilli(date.quantity), received_date: today,
        user_id: actor.id, user_name: actor.name,
      })
    }
    await logActivity(tx, actor, 'stock:shelfExpiry', { productId, name: product.name, dates: dates.map((d) => d.expiryDate) }, false)
  })
}

export interface ExpiryRow {
  productId: string
  productName: string
  unit: string
  /** The batch number; SHELF_BATCH for a date read off the shelf; empty when the goods had none. */
  batch: string
  expiryDate: string
  /** Days from today; below zero: expired that many days ago. */
  daysLeft: number
  /** Stock estimated left of this batch. */
  quantity: number
  valueAtCost: number
  /** The day the goods came in or the shelf was looked at. */
  receivedDate: string
  fromShelf: boolean
}

/** How a date read off the shelf is named where a batch number is shown. */
export const SHELF_BATCH = 'Shelf check'

const DAY_MS = 86_400_000
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

interface BatchRow {
  product_id: string; name: string; unit: string; stock_m: number; price_now: number; source: 'purchase' | 'shelf'; batch_no: string | null; expiry_date: string | null
  received_m: number | null; received_date: string; cost_paise: number | null
}

async function estimate(ctx: Ctx, withinDays: number, productId?: string, purchasesOnly = false): Promise<ExpiryRow[]> {
  const today = localDay(ctx.now())
  const all = await ctx.db.all<BatchRow>(
    `SELECT b.product_id, p.name, p.unit, COALESCE(s.total, 0) AS stock_m, p.purchase_price_paise AS price_now, b.source, b.batch_no, b.expiry_date, b.received_m, b.received_date, b.cost_paise
     FROM product_batches b JOIN products p ON p.id = b.product_id LEFT JOIN stock_levels s ON s.product_id = b.product_id
     WHERE b.deleted_at IS NULL AND p.deleted_at IS NULL AND p.track_stock = 1 AND COALESCE(s.total, 0) > 0 ${productId ? 'AND b.product_id = ?' : ''}
     ORDER BY b.product_id, b.received_date DESC, b.created_at DESC, b.id DESC`,
    productId ? [productId] : [],
  )
  const shelf = purchasesOnly ? [] : all.filter((row) => row.source === 'shelf' && row.expiry_date)
  const looked = new Map(shelf.map((row) => [row.product_id, row.received_date]))
  const rows: ExpiryRow[] = []
  const taken = new Map<string, number>()
  const push = (row: BatchRow, qtyM: number, batch: string) => {
    taken.set(row.product_id, (taken.get(row.product_id) ?? 0) + qtyM)
    const daysLeft = daysBetween(today, row.expiry_date as string)
    if (daysLeft > withinDays) return
    rows.push({
      productId: row.product_id, productName: row.name, unit: row.unit, batch, expiryDate: row.expiry_date as string, daysLeft, quantity: fromMilli(qtyM),
      valueAtCost: fromPaise(worthPaise(qtyM, row.cost_paise ?? row.price_now)), receivedDate: row.received_date, fromShelf: row.source === 'shelf',
    })
  }
  let current = ''
  let left = 0
  for (const row of all) {
    if (row.source !== 'purchase') continue
    if (row.product_id !== current) { current = row.product_id; left = row.stock_m }
    const inBatch = Math.min(Math.max(left, 0), row.received_m ?? 0)
    left -= row.received_m ?? 0
    if (inBatch <= 0 || !row.expiry_date) continue
    // Goods that were already there when the shelf was looked at: the shelf dates speak for that stock.
    const shelfDay = looked.get(row.product_id)
    if (shelfDay && row.received_date <= shelfDay) continue
    push(row, inBatch, row.batch_no ?? '')
  }
  // Stock a shelf date can still stand for: what is on hand less what newer goods account for above. Soonest date first.
  for (const row of [...shelf].sort((a, b) => (a.expiry_date as string).localeCompare(b.expiry_date as string))) {
    const free = Math.max(row.stock_m - (taken.get(row.product_id) ?? 0), 0)
    const qtyM = Math.min(row.received_m ?? free, free)
    if (qtyM > 0) push(row, qtyM, SHELF_BATCH)
  }
  return rows.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.productName.localeCompare(b.productName))
}

/**
 * Batches with stock left that have expired or expire within `withinDays`
 * (left out: the shop's "expiry alert days" setting). Soonest first.
 */
export async function expiryReport(ctx: Ctx, withinDays?: number): Promise<ExpiryRow[]> {
  const days = withinDays === undefined ? (await getSettings(ctx)).expiryAlertDays : withinDays
  return estimate(ctx, Math.max(Math.floor(Number(days) || 0), 0))
}

export interface ExpiryWarnings {
  /** The shop's alert window, in days. */
  withinDays: number
  expired: ExpiryRow[]
  expiringSoon: ExpiryRow[]
  /** What the expired stock cost. */
  expiredValue: number
}

/** What to warn about today: stock past its date, and stock inside the shop's alert window. */
export async function expiryWarnings(ctx: Ctx): Promise<ExpiryWarnings> {
  const withinDays = Math.max(Math.floor((await getSettings(ctx)).expiryAlertDays), 0)
  const rows = await estimate(ctx, withinDays)
  const expired = rows.filter((row) => row.daysLeft < 0)
  return { withinDays, expired, expiringSoon: rows.filter((row) => row.daysLeft >= 0), expiredValue: fromPaise(expired.reduce((sum, row) => sum + toPaise(row.valueAtCost), 0)) }
}

/** What is known about one product's expiry: the last shelf check, and what the goods that came in say. */
export async function getShelfExpiry(ctx: Ctx, productId: string): Promise<ShelfExpiry> {
  const noted = await ctx.db.all<{ expiry_date: string; received_m: number | null; user_name: string | null; created_at: string }>(
    "SELECT expiry_date, received_m, user_name, created_at FROM product_batches WHERE product_id = ? AND source = 'shelf' AND deleted_at IS NULL ORDER BY expiry_date",
    [String(productId ?? '')],
  )
  const fromBatches = (await estimate(ctx, 1_000_000, productId, true)).map((row) => ({ batch: row.batch, expiryDate: row.expiryDate, quantity: row.quantity }))
  return {
    productId, dates: noted.map((row) => ({ expiryDate: row.expiry_date, quantity: row.received_m === null ? null : fromMilli(row.received_m) })),
    notedBy: noted[0]?.user_name ?? null, notedAt: noted[0]?.created_at ?? null, fromBatches,
  }
}
