import { logActivity } from '../activity'
import { insertRow, text, type Actor, type Ctx } from '../context'

/*
 * Loyalty points. A customer has no points number that is changed: every
 * earning, use and taking back is a row in loyalty_ledger and the points are
 * their sum. A sum below zero (it should not happen) counts as no points.
 */

export type PointsKind = 'earn' | 'redeem' | 'reverse' | 'return'

export interface PointsEntry {
  id: string
  customerId: string
  /** Plus: earned or given back. Minus: used or taken back. */
  points: number
  kind: PointsKind
  invoiceId: string | null
  billNumber: string | null
  returnId: string | null
  note: string | null
  at: string
}

/** The customer's points now. */
export async function customerPoints(ctx: Ctx, customerId: string): Promise<number> {
  const row = await ctx.db.get<{ points: number | null }>('SELECT SUM(points) AS points FROM loyalty_ledger WHERE customer_id = ? AND deleted_at IS NULL', [customerId])
  return Math.max(row?.points ?? 0, 0)
}

/** One points row, as part of a larger change. */
async function post(ctx: Ctx, actor: Actor | null, customerId: string, points: number, kind: PointsKind, refs: { invoiceId?: string | null; returnId?: string | null }, note?: string): Promise<void> {
  if (!points) return
  await insertRow(ctx, 'loyalty_ledger', { customer_id: customerId, points, kind, invoice_id: refs.invoiceId ?? null, return_id: refs.returnId ?? null, note: text(note), user_id: actor?.id ?? null, at: ctx.now().toISOString() })
}

/** Taking points back never leaves the customer below zero: what is no longer there cannot be taken. */
async function takeBack(ctx: Ctx, actor: Actor | null, customerId: string, points: number, kind: PointsKind, refs: { invoiceId?: string | null; returnId?: string | null }, note: string): Promise<number> {
  const taken = Math.min(points, await customerPoints(ctx, customerId))
  await post(ctx, actor, customerId, -taken, kind, refs, note)
  return taken
}

/**
 * Writes the points a saved bill used and earned (inside the bill's
 * transaction; saveBill has already checked that the customer has the points).
 */
export async function postBillPoints(tx: Ctx, actor: Actor, input: { invoiceId: string; customerId: string | null; redeemed: number; earned: number }): Promise<void> {
  if (!input.customerId) return
  if (input.redeemed > 0) await post(tx, actor, input.customerId, -input.redeemed, 'redeem', { invoiceId: input.invoiceId })
  if (input.earned > 0) await post(tx, actor, input.customerId, input.earned, 'earn', { invoiceId: input.invoiceId })
}

/**
 * Undoes what a bill did to points when the bill is cancelled (inside the
 * cancel's transaction): points used come back, points earned are taken back.
 * Returns the change to the customer's points.
 */
export async function reverseBillPoints(tx: Ctx, actor: Actor, invoiceId: string, note: string): Promise<number> {
  const rows = await tx.db.all<{ customer_id: string; points: number }>('SELECT customer_id, SUM(points) AS points FROM loyalty_ledger WHERE invoice_id = ? AND deleted_at IS NULL GROUP BY customer_id', [invoiceId])
  let change = 0
  for (const row of rows) {
    if (row.points < 0) {
      await post(tx, actor, row.customer_id, -row.points, 'reverse', { invoiceId }, note)
      change += -row.points
    } else if (row.points > 0) {
      change -= await takeBack(tx, actor, row.customer_id, row.points, 'reverse', { invoiceId }, note)
    }
  }
  return change
}

/**
 * A return takes back the points earned on the returned part of the bill
 * (inside the return's transaction). `returnedTotalSoFar` is the worth of
 * everything returned from the bill so far, this return included, so several
 * part returns take back exactly what was earned. Points used on the bill are
 * not given back. Returns the points taken back now.
 */
export async function takeBackPointsForReturn(tx: Ctx, actor: Actor, input: { invoiceId: string; returnId: string; returnedTotalSoFar: number }): Promise<number> {
  const bill = await tx.db.get<{ customer_id: string | null; total_paise: number; loyalty_earned: number }>('SELECT customer_id, total_paise, loyalty_earned FROM invoices WHERE id = ? AND deleted_at IS NULL', [input.invoiceId])
  if (!bill || !bill.customer_id || !(bill.loyalty_earned > 0) || !(bill.total_paise > 0)) return 0
  const target = Math.min(Math.round((bill.loyalty_earned * Math.round(input.returnedTotalSoFar * 100)) / bill.total_paise), bill.loyalty_earned)
  const before = await tx.db.get<{ points: number | null }>("SELECT -SUM(points) AS points FROM loyalty_ledger WHERE invoice_id = ? AND kind = 'return' AND deleted_at IS NULL", [input.invoiceId])
  const now = target - (before?.points ?? 0)
  if (!(now > 0)) return 0
  const taken = await takeBack(tx, actor, bill.customer_id, now, 'return', { invoiceId: input.invoiceId, returnId: input.returnId }, 'Items returned')
  if (taken > 0) await logActivity(tx, actor, 'loyalty:return', { invoiceId: input.invoiceId, returnId: input.returnId, customerId: bill.customer_id, points: taken })
  return taken
}

/** A customer's points rows, newest first. */
export async function pointsHistory(ctx: Ctx, customerId: string, limit = 100, offset = 0): Promise<PointsEntry[]> {
  const rows = await ctx.db.all<{ id: string; customer_id: string; points: number; kind: string; invoice_id: string | null; number: string | null; return_id: string | null; note: string | null; at: string }>(
    `SELECT l.id, l.customer_id, l.points, l.kind, l.invoice_id, i.number, l.return_id, l.note, l.at FROM loyalty_ledger l LEFT JOIN invoices i ON i.id = l.invoice_id
     WHERE l.customer_id = ? AND l.deleted_at IS NULL ORDER BY l.at DESC, l.id DESC LIMIT ? OFFSET ?`,
    [customerId, Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)],
  )
  return rows.map((r) => ({ id: r.id, customerId: r.customer_id, points: r.points, kind: r.kind as PointsKind, invoiceId: r.invoice_id, billNumber: r.number, returnId: r.return_id, note: r.note, at: r.at }))
}

export interface PointsHolder {
  customerId: string
  name: string
  phone: string | null
  points: number
}

/** Customers who have points, most points first. */
export async function customersWithPoints(ctx: Ctx, limit = 200): Promise<PointsHolder[]> {
  const rows = await ctx.db.all<{ id: string; name: string; phone: string | null; points: number }>(
    `SELECT c.id, c.name, c.phone, SUM(l.points) AS points FROM loyalty_ledger l JOIN customers c ON c.id = l.customer_id
     WHERE l.deleted_at IS NULL AND c.deleted_at IS NULL GROUP BY c.id HAVING SUM(l.points) > 0 ORDER BY points DESC, c.name LIMIT ?`,
    [Math.min(Math.max(limit, 1), 1000)],
  )
  return rows.map((r) => ({ customerId: r.id, name: r.name, phone: r.phone, points: r.points }))
}
