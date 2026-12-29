import { MAX_PARKED_BILLS } from '@shop/core/parkedBills'
import { logActivity } from './activity'
import { insertRow, ShopError, softDelete, updateRow, type Actor, type Ctx } from './context'
import { fromPaise, toPaise } from './units'

/*
 * Bills that are not finished. "parked" bills are the tabs on the sale
 * screen (a customer went to fetch one more thing); "held" bills wait in the
 * bills list for another day. Neither touches stock or money: they are only
 * the screen's contents, kept so they survive closing the app.
 */

export type HeldKind = 'parked' | 'held'

export interface HeldBill<T = unknown> {
  id: string
  kind: HeldKind
  reference: string
  customerId: string | null
  customerName: string | null
  /** The bill as it stood on the screen. */
  payload: T
  total: number
  userName: string | null
  createdAt: string
  updatedAt: string
}

export interface HeldBillInput {
  kind: HeldKind
  reference?: string
  customerId?: string | null
  payload: unknown
  total: number
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Keeps an unfinished bill. With `id`, replaces the one kept before. */
export async function holdBill(ctx: Ctx, actor: Actor, input: HeldBillInput, id?: string): Promise<string> {
  const payload = JSON.stringify(input.payload ?? null)
  const total = toPaise(Number(input.total) || 0)
  if (id) {
    const changed = await updateRow(ctx, 'held_bills', id, { kind: input.kind, customer_id: input.customerId ?? null, payload, total_paise: total, user_id: actor.id, user_name: actor.name })
    if (changed) return id
  }
  if (input.kind === 'parked') {
    const row = await ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM held_bills WHERE kind = 'parked' AND deleted_at IS NULL AND device_id = ?", [ctx.device.id])
    if ((row?.n ?? 0) >= MAX_PARKED_BILLS) throw new ShopError('At most {max} bills can wait at once. Finish one first.', { max: MAX_PARKED_BILLS })
  }
  const now = ctx.now()
  const reference = input.reference ?? `${input.kind === 'parked' ? 'PARK' : 'HOLD'}-${pad(now.getDate())}${pad(now.getMonth() + 1)}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const newId = await insertRow(ctx, 'held_bills', { kind: input.kind, reference, customer_id: input.customerId ?? null, payload, total_paise: total, user_id: actor.id, user_name: actor.name })
  if (input.kind === 'held') await logActivity(ctx, actor, 'bill:hold', { id: newId, reference, total: fromPaise(total) })
  return newId
}

export async function listHeldBills<T = unknown>(ctx: Ctx, kind?: HeldKind): Promise<HeldBill<T>[]> {
  const rows = await ctx.db.all<{ id: string; kind: HeldKind; reference: string; customer_id: string | null; customer_name: string | null; payload: string; total_paise: number; user_name: string | null; created_at: string; updated_at: string }>(
    `SELECT h.id, h.kind, h.reference, h.customer_id, c.name AS customer_name, h.payload, h.total_paise, h.user_name, h.created_at, h.updated_at
     FROM held_bills h LEFT JOIN customers c ON c.id = h.customer_id WHERE h.deleted_at IS NULL ${kind ? 'AND h.kind = ?' : ''} ORDER BY h.created_at, h.id`,
    kind ? [kind] : [],
  )
  return rows.map((r) => {
    let payload: unknown = null
    try { payload = JSON.parse(r.payload) } catch { /* an unreadable bill still shows, empty */ }
    return { id: r.id, kind: r.kind, reference: r.reference, customerId: r.customer_id, customerName: r.customer_name, payload: payload as T, total: fromPaise(r.total_paise), userName: r.user_name, createdAt: r.created_at, updatedAt: r.updated_at }
  })
}

/** Takes an unfinished bill off the list: it was finished, or thrown away (`discarded`, which is logged). */
export async function releaseHeldBill(ctx: Ctx, actor: Actor, id: string, discarded = false): Promise<void> {
  const row = await ctx.db.get<{ reference: string; total_paise: number }>('SELECT reference, total_paise FROM held_bills WHERE id = ? AND deleted_at IS NULL', [id])
  if (!row) return
  await softDelete(ctx, 'held_bills', id)
  if (discarded) await logActivity(ctx, actor, 'bill:discard', { id, reference: row.reference, total: fromPaise(row.total_paise) }, true)
}
