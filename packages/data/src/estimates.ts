import { logActivity } from './activity'
import { localDay } from './bills'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx, type Values } from './context'
import { cleanPhone } from './customers'
import type { SqlValue } from './driver'
import { fromPaise, toPaise } from './units'

/*
 * Estimates (quotations): what is on the bill screen, kept with a number so
 * it can be told to the customer and made into a bill later. An estimate
 * moves no stock and no money and has no GST consequence; only the bill made
 * from it does. The bill screen makes and reads the payload; here it is
 * kept as it came.
 */

export type EstimateStatus = 'open' | 'billed' | 'cancelled'
export type EstimateView = 'open' | 'billed' | 'all'

export interface Estimate<T = unknown> {
  id: string
  /** E-0001 */
  number: string
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  /** The bill as it stood on the screen. */
  payload: T
  total: number
  itemCount: number
  /** The last local day the prices are promised for, or null. */
  validUntil: string | null
  /** Still open, and the last day has passed. */
  expired: boolean
  note: string | null
  status: EstimateStatus
  invoiceId: string | null
  billedAt: string | null
  cancelledAt: string | null
  cancelReason: string | null
  userName: string | null
  createdAt: string
  updatedAt: string
}

export interface EstimateInput {
  customerId?: string | null
  customerName?: string | null
  customerPhone?: string | null
  payload: unknown
  total: number
  /** Left out: the number of `lines` in the payload, when it has them. */
  itemCount?: number
  /** A local day. Left out: 7 days from today. null: no last day. */
  validUntil?: string | null
  note?: string | null
}

export interface EstimateQuery {
  view?: EstimateView
  /** Part of a name, phone number or estimate number. */
  search?: string
  limit?: number
}

export const ESTIMATE_VALID_DAYS = 7

interface Row {
  id: string; number: string; customer_id: string | null; customer_name: string | null; customer_phone: string | null; payload: string; total_paise: number; item_count: number
  valid_until: string | null; note: string | null; status: EstimateStatus; invoice_id: string | null; billed_at: string | null; cancelled_at: string | null; cancel_reason: string | null
  user_name: string | null; created_at: string; updated_at: string
}

const COLUMNS = 'id, number, customer_id, customer_name, customer_phone, payload, total_paise, item_count, valid_until, note, status, invoice_id, billed_at, cancelled_at, cancel_reason, user_name, created_at, updated_at'
const DAY = /^\d{4}-\d{2}-\d{2}$/

function fromRow<T>(row: Row, today: string): Estimate<T> {
  let payload: unknown = null
  try { payload = JSON.parse(row.payload) } catch { /* an unreadable estimate still shows, empty */ }
  return {
    id: row.id, number: row.number, customerId: row.customer_id, customerName: row.customer_name, customerPhone: row.customer_phone, payload: payload as T,
    total: fromPaise(row.total_paise), itemCount: row.item_count, validUntil: row.valid_until, expired: row.status === 'open' && !!row.valid_until && row.valid_until < today,
    note: row.note, status: row.status, invoiceId: row.invoice_id, billedAt: row.billed_at, cancelledAt: row.cancelled_at, cancelReason: row.cancel_reason,
    userName: row.user_name, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

async function columns(ctx: Ctx, input: EstimateInput): Promise<Values> {
  let name = text(input.customerName)
  let phone = cleanPhone(input.customerPhone)
  const customerId = input.customerId || null
  if (customerId) {
    const customer = await ctx.db.get<{ name: string; phone: string | null }>('SELECT name, phone FROM customers WHERE id = ? AND deleted_at IS NULL', [customerId])
    if (!customer) throw new ShopError('This customer no longer exists.')
    name = name ?? customer.name
    phone = phone ?? customer.phone
  }
  if (phone && phone.length !== 10) throw new ShopError('A phone number has 10 digits.')
  const total = Number(input.total)
  if (!Number.isFinite(total) || total < 0) throw new ShopError('The total of an estimate cannot be below zero.')
  const lines = (input.payload as { lines?: unknown } | null)?.lines
  const count = Math.max(0, Math.floor(Number(input.itemCount ?? (Array.isArray(lines) ? lines.length : 0)) || 0))
  let validUntil: string | null
  if (input.validUntil === undefined) {
    const now = ctx.now()
    validUntil = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + ESTIMATE_VALID_DAYS, 12))
  } else {
    validUntil = text(input.validUntil)
    if (validUntil !== null && (!DAY.test(validUntil) || Number.isNaN(new Date(`${validUntil}T12:00:00`).getTime()))) throw new ShopError('Choose the last day the estimate is good for.')
  }
  return { customer_id: customerId, customer_name: name, customer_phone: phone, payload: JSON.stringify(input.payload ?? null), total_paise: toPaise(total), item_count: count, valid_until: validUntil, note: text(input.note) }
}

async function mustGet<T>(ctx: Ctx, id: string): Promise<Estimate<T>> {
  const estimate = await getEstimate<T>(ctx, id)
  if (!estimate) throw new ShopError('This estimate no longer exists.')
  return estimate
}

/** Keeps an estimate and gives it the next number (E-0001 …). With `id`, replaces that estimate while it is still open; its number stays. */
export async function saveEstimate<T = unknown>(ctx: Ctx, actor: Actor, input: EstimateInput, id?: string): Promise<Estimate<T>> {
  return inTransaction(ctx, async (tx) => {
    const values = await columns(tx, input)
    if (id) {
      const before = await mustGet(tx, id)
      if (before.status !== 'open') throw new ShopError('This estimate is already billed or cancelled. It cannot be changed.')
      await updateRow(tx, 'estimates', id, { ...values, user_id: actor.id, user_name: actor.name })
      await logActivity(tx, actor, 'estimate:update', { id, number: before.number, total: fromPaise(Number(values.total_paise)) })
      return mustGet<T>(tx, id)
    }
    // Counted inside the transaction over every estimate ever made: no number is given twice, and a cancelled one keeps its own.
    const last = await tx.db.get<{ n: number | null }>('SELECT MAX(seq) AS n FROM estimates')
    const seq = (last?.n ?? 0) + 1
    const number = `E-${String(seq).padStart(4, '0')}`
    const newId = await insertRow(tx, 'estimates', { ...values, number, seq, status: 'open', user_id: actor.id, user_name: actor.name })
    await logActivity(tx, actor, 'estimate:create', { id: newId, number, customer: values.customer_name ?? null, total: fromPaise(Number(values.total_paise)) })
    return mustGet<T>(tx, newId)
  })
}

export async function getEstimate<T = unknown>(ctx: Ctx, id: string): Promise<Estimate<T> | null> {
  const row = await ctx.db.get<Row>(`SELECT ${COLUMNS} FROM estimates WHERE id = ? AND deleted_at IS NULL`, [id])
  return row ? fromRow<T>(row, localDay(ctx.now())) : null
}

/** Estimates, newest first. `open` and `billed` = that status; `all` = everything, cancelled ones too. */
export async function listEstimates<T = unknown>(ctx: Ctx, query: EstimateQuery = {}): Promise<Estimate<T>[]> {
  const view = query.view ?? 'all'
  const where = ['deleted_at IS NULL']
  const params: SqlValue[] = []
  if (view !== 'all') { where.push('status = ?'); params.push(view) }
  const search = String(query.search ?? '').trim()
  if (search) {
    const digits = search.replace(/\D/g, '')
    const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const parts = ["customer_name LIKE ? ESCAPE '\\'", "number LIKE ? ESCAPE '\\'"]
    params.push(like, like)
    if (digits.length >= 3) { parts.push('customer_phone LIKE ?'); params.push(`%${digits}%`) }
    if (/^\d{1,6}$/.test(search)) { parts.push('seq = ?'); params.push(Number(search)) }
    where.push(`(${parts.join(' OR ')})`)
  }
  params.push(Math.min(Math.max(Math.floor(query.limit ?? 100), 1), 500))
  const rows = await ctx.db.all<Row>(`SELECT ${COLUMNS} FROM estimates WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`, params)
  const today = localDay(ctx.now())
  return rows.map((row) => fromRow<T>(row, today))
}

/** Cancels an open estimate. The row stays. */
export async function cancelEstimate(ctx: Ctx, actor: Actor, id: string, reason?: string | null): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const before = await mustGet(tx, id)
    if (before.status === 'cancelled') throw new ShopError('This estimate is already cancelled.')
    if (before.status === 'billed') throw new ShopError('This estimate was made into a bill. Cancel the bill instead.')
    await updateRow(tx, 'estimates', id, { status: 'cancelled', cancelled_at: tx.now().toISOString(), cancel_reason: text(reason) })
    await logActivity(tx, actor, 'estimate:cancel', { id, number: before.number, total: before.total, reason: text(reason) }, true)
  })
}

/** Notes that the estimate became a bill (the bill screen calls this after the bill is saved). */
export async function markEstimateBilled(ctx: Ctx, actor: Actor, id: string, invoiceId: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const before = await mustGet(tx, id)
    if (before.status === 'cancelled') throw new ShopError('A cancelled estimate cannot be made into a bill.')
    if (before.status === 'billed') throw new ShopError('This estimate was already made into a bill.')
    await updateRow(tx, 'estimates', id, { status: 'billed', invoice_id: invoiceId || null, billed_at: tx.now().toISOString() })
    await logActivity(tx, actor, 'estimate:billed', { id, number: before.number, invoiceId: invoiceId || null, total: before.total })
  })
}
