import { logActivity } from './activity'
import { localDay } from './bills'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx, type Values } from './context'
import { cleanPhone } from './customers'
import type { SqlValue } from './driver'
import { fromPaise, toPaise } from './units'

/*
 * Alteration and stitching orders: a garment taken in, what is to be done,
 * when it was promised, and whether it is ready or handed over.
 *
 * An order moves no money and no stock. The charge is a figure on the order;
 * it becomes money only when it is put on a bill. An advance is only noted
 * here (so the slip can say it): the money itself is taken on a bill or in
 * Customers › Money received, which is what reaches the cash register.
 */

export type AlterationStatus = 'open' | 'ready' | 'delivered' | 'cancelled'
export type AlterationView = 'due' | 'open' | 'ready' | 'delivered' | 'all'

export interface AlterationMeasure {
  name: string
  /** As written: 38, 15.5, "38 in". */
  value: string
}

export interface Alteration {
  id: string
  /** A-0001 */
  number: string
  customerId: string | null
  customerName: string
  customerPhone: string | null
  work: string
  measurements: AlterationMeasure[]
  charge: number
  /** What the customer is noted to have paid ahead. Information only. */
  advanceNoted: number
  /** Local day, 2026-12-31. */
  promisedDay: string
  note: string | null
  status: AlterationStatus
  /** Open or ready, and promised for today. */
  dueToday: boolean
  /** Open or ready, and promised for a day that has passed. */
  late: boolean
  billed: boolean
  invoiceId: string | null
  readyAt: string | null
  readyBy: string | null
  deliveredAt: string | null
  deliveredBy: string | null
  cancelledAt: string | null
  cancelReason: string | null
  userName: string | null
  createdAt: string
}

export interface AlterationInput {
  /** A customer from the list; the name and phone are taken from there when not typed. */
  customerId?: string | null
  customerName?: string
  customerPhone?: string | null
  work: string
  measurements?: AlterationMeasure[]
  charge?: number
  advanceNoted?: number
  promisedDay: string
  note?: string | null
}

export interface AlterationQuery {
  view?: AlterationView
  /** Part of a name, phone number, order number or the work. */
  search?: string
  limit?: number
}

export interface AlterationCounts {
  /** Open or ready, promised for today. */
  dueToday: number
  /** Open or ready, promised for a day that has passed. */
  late: number
  /** Every order still being worked on. */
  open: number
  /** Every order waiting to be collected. */
  ready: number
}

/** The measurements offered as chips on the order form. */
export const COMMON_MEASURES = ['Length', 'Chest', 'Waist', 'Hip', 'Shoulder', 'Sleeve'] as const
export const MAX_MEASURES = 20

interface Row {
  id: string; number: string; customer_id: string | null; customer_name: string; customer_phone: string | null; work: string; measurements: string
  charge_paise: number; advance_noted_paise: number; promised_day: string; note: string | null; status: AlterationStatus
  ready_at: string | null; ready_by: string | null; delivered_at: string | null; delivered_by: string | null; cancelled_at: string | null; cancel_reason: string | null
  billed: number; invoice_id: string | null; user_name: string | null; created_at: string
}

const COLUMNS = 'id, number, customer_id, customer_name, customer_phone, work, measurements, charge_paise, advance_noted_paise, promised_day, note, status, ready_at, ready_by, delivered_at, delivered_by, cancelled_at, cancel_reason, billed, invoice_id, user_name, created_at'
const DAY = /^\d{4}-\d{2}-\d{2}$/

function cleanMeasures(list: unknown): AlterationMeasure[] {
  if (!Array.isArray(list)) return []
  const out: AlterationMeasure[] = []
  for (const item of list as Array<Partial<AlterationMeasure> | null>) {
    const name = String(item?.name ?? '').trim()
    const value = String(item?.value ?? '').trim()
    // A chip that was tapped but never filled in is not a measurement.
    if (name && value) out.push({ name, value })
  }
  return out.slice(0, MAX_MEASURES)
}

function fromRow(row: Row, today: string): Alteration {
  let measurements: AlterationMeasure[] = []
  try { measurements = cleanMeasures(JSON.parse(row.measurements)) } catch { /* an unreadable list still shows the order */ }
  const waiting = row.status === 'open' || row.status === 'ready'
  return {
    id: row.id, number: row.number, customerId: row.customer_id, customerName: row.customer_name, customerPhone: row.customer_phone, work: row.work, measurements,
    charge: fromPaise(row.charge_paise), advanceNoted: fromPaise(row.advance_noted_paise), promisedDay: row.promised_day, note: row.note, status: row.status,
    dueToday: waiting && row.promised_day === today, late: waiting && row.promised_day < today,
    billed: row.billed === 1, invoiceId: row.invoice_id, readyAt: row.ready_at, readyBy: row.ready_by, deliveredAt: row.delivered_at, deliveredBy: row.delivered_by,
    cancelledAt: row.cancelled_at, cancelReason: row.cancel_reason, userName: row.user_name, createdAt: row.created_at,
  }
}

/** Checks what was typed and gives the columns to store. */
async function columns(ctx: Ctx, input: AlterationInput): Promise<Values> {
  let name = String(input.customerName ?? '').trim()
  let phone = cleanPhone(input.customerPhone)
  const customerId = input.customerId || null
  if (customerId) {
    const customer = await ctx.db.get<{ name: string; phone: string | null }>('SELECT name, phone FROM customers WHERE id = ? AND deleted_at IS NULL', [customerId])
    if (!customer) throw new ShopError('This customer no longer exists.')
    name = name || customer.name
    phone = phone ?? customer.phone
  }
  if (!name) throw new ShopError('Enter the name of the customer.')
  if (phone && phone.length !== 10) throw new ShopError('A phone number has 10 digits.')
  const work = String(input.work ?? '').trim()
  if (!work) throw new ShopError('Write what is to be done.')
  const charge = Number(input.charge ?? 0)
  if (!Number.isFinite(charge) || charge < 0) throw new ShopError('The charge cannot be below zero.')
  const advance = Number(input.advanceNoted ?? 0)
  if (!Number.isFinite(advance) || advance < 0) throw new ShopError('The advance cannot be below zero.')
  // A charge of 0 means "not decided yet", so only a decided charge limits the advance.
  if (charge > 0 && toPaise(advance) > toPaise(charge)) throw new ShopError('The advance cannot be more than the charge.')
  const day = String(input.promisedDay ?? '').trim()
  if (!DAY.test(day) || Number.isNaN(new Date(`${day}T12:00:00`).getTime())) throw new ShopError('Choose the day it is promised for.')
  return {
    customer_id: customerId, customer_name: name, customer_phone: phone, work, measurements: JSON.stringify(cleanMeasures(input.measurements)),
    charge_paise: toPaise(charge), advance_noted_paise: toPaise(advance), promised_day: day, note: text(input.note),
  }
}

async function mustGet(ctx: Ctx, id: string): Promise<Alteration> {
  const order = await getAlteration(ctx, id)
  if (!order) throw new ShopError('This order no longer exists.')
  return order
}

/** Takes in a garment. The order gets the next number (A-0001, A-0002 …); a cancelled order keeps its number. */
export async function createAlteration(ctx: Ctx, actor: Actor, input: AlterationInput): Promise<Alteration> {
  return inTransaction(ctx, async (tx) => {
    const values = await columns(tx, input)
    // Counted inside the transaction, over every order ever made, so two orders can never share a number and a failed one uses none.
    const last = await tx.db.get<{ n: number | null }>('SELECT MAX(seq) AS n FROM alteration_orders')
    const seq = (last?.n ?? 0) + 1
    const number = `A-${String(seq).padStart(4, '0')}`
    const id = await insertRow(tx, 'alteration_orders', { ...values, number, seq, status: 'open', user_id: actor.id, user_name: actor.name })
    await logActivity(tx, actor, 'alteration:create', { id, number, customer: values.customer_name, charge: fromPaise(Number(values.charge_paise)), promised: values.promised_day })
    return mustGet(tx, id)
  })
}

/** Changes an order that is still with the shop (open or ready). */
export async function updateAlteration(ctx: Ctx, actor: Actor, id: string, input: AlterationInput): Promise<Alteration> {
  return inTransaction(ctx, async (tx) => {
    const before = await mustGet(tx, id)
    if (before.status !== 'open' && before.status !== 'ready') throw new ShopError('This order is already delivered or cancelled. It cannot be changed.')
    const values = await columns(tx, input)
    await updateRow(tx, 'alteration_orders', id, values)
    await logActivity(tx, actor, 'alteration:update', { id, number: before.number, charge: fromPaise(Number(values.charge_paise)), promised: values.promised_day })
    return mustGet(tx, id)
  })
}

/** The next step: an open order becomes ready, a ready order becomes delivered. Nothing else. */
export async function setAlterationStatus(ctx: Ctx, actor: Actor, id: string, status: 'ready' | 'delivered'): Promise<Alteration> {
  return inTransaction(ctx, async (tx) => {
    const before = await mustGet(tx, id)
    const at = tx.now().toISOString()
    if (status === 'ready') {
      if (before.status !== 'open') throw new ShopError('Only an open order can be marked ready.')
      await updateRow(tx, 'alteration_orders', id, { status: 'ready', ready_at: at, ready_by: actor.name })
    } else if (status === 'delivered') {
      if (before.status !== 'ready') throw new ShopError('Mark the order ready before it is delivered.')
      await updateRow(tx, 'alteration_orders', id, { status: 'delivered', delivered_at: at, delivered_by: actor.name })
    } else {
      throw new ShopError('Only an open order can be marked ready.')
    }
    await logActivity(tx, actor, `alteration:${status}`, { id, number: before.number, customer: before.customerName })
    return mustGet(tx, id)
  })
}

/** Cancels an order that is still with the shop. The row stays, with the reason. */
export async function cancelAlteration(ctx: Ctx, actor: Actor, id: string, reason: string): Promise<Alteration> {
  return inTransaction(ctx, async (tx) => {
    const before = await mustGet(tx, id)
    if (before.status === 'cancelled') throw new ShopError('This order is already cancelled.')
    if (before.status === 'delivered' || before.billed) throw new ShopError('A delivered or billed order cannot be cancelled.')
    const why = String(reason ?? '').trim()
    if (!why) throw new ShopError('Write why the order is cancelled.')
    await updateRow(tx, 'alteration_orders', id, { status: 'cancelled', cancelled_at: tx.now().toISOString(), cancelled_by: actor.name, cancel_reason: why })
    await logActivity(tx, actor, 'alteration:cancel', { id, number: before.number, customer: before.customerName, reason: why, advanceNoted: before.advanceNoted }, true)
    return mustGet(tx, id)
  })
}

/** Notes that the charge was put on a bill (the bill screen calls this after the bill is saved). `invoiceId` may be null when the bill is not known. */
export async function markAlterationBilled(ctx: Ctx, actor: Actor, orderId: string, invoiceId: string | null): Promise<Alteration> {
  return inTransaction(ctx, async (tx) => {
    const before = await mustGet(tx, orderId)
    if (before.status === 'cancelled') throw new ShopError('A cancelled order cannot be billed.')
    if (before.billed) throw new ShopError('This order is already billed.')
    await updateRow(tx, 'alteration_orders', orderId, { billed: 1, invoice_id: invoiceId ?? null, billed_at: tx.now().toISOString() })
    await logActivity(tx, actor, 'alteration:billed', { id: orderId, number: before.number, invoiceId: invoiceId ?? null, charge: before.charge })
    return mustGet(tx, orderId)
  })
}

export async function getAlteration(ctx: Ctx, id: string): Promise<Alteration | null> {
  const row = await ctx.db.get<Row>(`SELECT ${COLUMNS} FROM alteration_orders WHERE id = ? AND deleted_at IS NULL`, [id])
  return row ? fromRow(row, localDay(ctx.now())) : null
}

/**
 * Orders for one view. `due` = open or ready and promised for today or earlier (the oldest promise first);
 * `open`, `ready`, `delivered` = that status; `all` = everything, cancelled ones too (newest first).
 */
export async function listAlterations(ctx: Ctx, query: AlterationQuery = {}): Promise<Alteration[]> {
  const today = localDay(ctx.now())
  const view = query.view ?? 'all'
  const where = ['deleted_at IS NULL']
  const params: SqlValue[] = []
  if (view === 'due') { where.push("status IN ('open', 'ready') AND promised_day <= ?"); params.push(today) }
  else if (view !== 'all') { where.push('status = ?'); params.push(view) }
  const search = String(query.search ?? '').trim()
  if (search) {
    const digits = search.replace(/\D/g, '')
    const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const parts = ["customer_name LIKE ? ESCAPE '\\'", "number LIKE ? ESCAPE '\\'", "work LIKE ? ESCAPE '\\'"]
    params.push(like, like, like)
    if (digits.length >= 3) { parts.push('customer_phone LIKE ?'); params.push(`%${digits}%`) }
    // "12" finds A-0012 as well.
    if (/^\d{1,6}$/.test(search)) { parts.push('seq = ?'); params.push(Number(search)) }
    where.push(`(${parts.join(' OR ')})`)
  }
  const order = view === 'delivered' ? 'delivered_at DESC, seq DESC' : view === 'all' ? 'seq DESC' : 'promised_day, seq'
  params.push(Math.min(Math.max(Math.floor(query.limit ?? 100), 1), 500))
  const rows = await ctx.db.all<Row>(`SELECT ${COLUMNS} FROM alteration_orders WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`, params)
  return rows.map((row) => fromRow(row, today))
}

/** The numbers for the home screen and for reminders. */
export async function alterationCounts(ctx: Ctx): Promise<AlterationCounts> {
  const today = localDay(ctx.now())
  const row = await ctx.db.get<{ due_today: number | null; late: number | null; open: number | null; ready: number | null }>(
    `SELECT SUM(CASE WHEN promised_day = ? THEN 1 ELSE 0 END) AS due_today, SUM(CASE WHEN promised_day < ? THEN 1 ELSE 0 END) AS late,
            SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready
     FROM alteration_orders WHERE deleted_at IS NULL AND status IN ('open', 'ready')`,
    [today, today],
  )
  return { dueToday: row?.due_today ?? 0, late: row?.late ?? 0, open: row?.open ?? 0, ready: row?.ready ?? 0 }
}
