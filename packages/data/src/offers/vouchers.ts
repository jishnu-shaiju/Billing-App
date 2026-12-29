import { makeVoucherCode, normalizeVoucherCode, voucherStatus, VOUCHER_BATCH_MAX, VOUCHER_MAX, VOUCHER_MIN, VOUCHER_PAID_METHODS, type VoucherPaidMethod, type VoucherStatus } from '@shop/core/voucher'
import { logActivity } from '../activity'
import { isSenior, localDay, openCashSessionId } from '../bills'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx } from '../context'
import { fromPaise, toPaise } from '../units'
import { mayManageOffers } from './store'

/*
 * Gift vouchers: sold (or given free) with a code like GV-7KQ2-M9XA, then
 * spent at the till as a payment, in one go or over several bills, until the
 * balance runs out or the voucher's last day passes. A voucher is money paid
 * ahead, so using one is a payment, not a discount: the bill's GST does not
 * change.
 *
 * What is left on a voucher is not stored: it is the sum of its rows in
 * voucher_ledger (issued, spent on a bill, put back when that bill is
 * cancelled).
 */

export { VOUCHER_BATCH_MAX, VOUCHER_MAX, VOUCHER_MIN, VOUCHER_PAID_METHODS, normalizeVoucherCode, type VoucherPaidMethod, type VoucherStatus }

export interface Voucher {
  id: string
  code: string
  /** What it was issued for. */
  amount: number
  /** What is left on it. */
  balance: number
  paidMethod: VoucherPaidMethod
  customerId: string | null
  customerName: string | null
  expiresOn: string | null
  note: string | null
  /** active, used (nothing left), expired or void, worked out for today. */
  status: VoucherStatus
  voidReason: string | null
  issuedBy: string | null
  issuedAt: string
  /** How many bills it was used on. */
  uses: number
}

interface Row {
  id: string; code: string; face_paise: number; balance: number | null; paid_method: string; customer_id: string | null; customer_name: string | null; expires_on: string | null; note: string | null
  status: string; void_reason: string | null; user_name: string | null; at: string; uses: number | null
}

const SELECT = `SELECT v.id, v.code, v.face_paise, v.paid_method, v.customer_id, c.name AS customer_name, v.expires_on, v.note, v.status, v.void_reason, v.user_name, v.at,
  (SELECT SUM(l.value_paise) FROM voucher_ledger l WHERE l.voucher_id = v.id AND l.deleted_at IS NULL) AS balance,
  (SELECT COUNT(DISTINCT l.invoice_id) FROM voucher_ledger l WHERE l.voucher_id = v.id AND l.kind = 'use' AND l.deleted_at IS NULL) AS uses
  FROM vouchers v LEFT JOIN customers c ON c.id = v.customer_id`

const toVoucher = (r: Row, today: string): Voucher => {
  const balance = fromPaise(Math.max(r.balance ?? 0, 0))
  return {
    id: r.id, code: r.code, amount: fromPaise(r.face_paise), balance, paidMethod: r.paid_method as VoucherPaidMethod, customerId: r.customer_id, customerName: r.customer_name, expiresOn: r.expires_on, note: r.note,
    status: voucherStatus({ balance, status: r.status, expiresOn: r.expires_on }, today), voidReason: r.void_reason, issuedBy: r.user_name, issuedAt: r.at, uses: r.uses ?? 0,
  }
}

/** Vouchers, newest first. */
export async function listVouchers(ctx: Ctx, limit = 200, offset = 0): Promise<Voucher[]> {
  const rows = await ctx.db.all<Row>(`${SELECT} WHERE v.deleted_at IS NULL ORDER BY v.at DESC, v.id DESC LIMIT ? OFFSET ?`, [Math.min(Math.max(limit, 1), 2000), Math.max(offset, 0)])
  const today = localDay(ctx.now())
  return rows.map((row) => toVoucher(row, today))
}

/** The voucher with this code as scanned or typed ("gv 7kq2m9xa" is fine), or null. */
export async function findVoucher(ctx: Ctx, code: unknown): Promise<Voucher | null> {
  const clean = normalizeVoucherCode(code)
  if (!clean) return null
  const row = await ctx.db.get<Row>(`${SELECT} WHERE v.code = ? AND v.deleted_at IS NULL`, [clean])
  return row ? toVoucher(row, localDay(ctx.now())) : null
}

export async function getVoucher(ctx: Ctx, id: string): Promise<Voucher | null> {
  const row = await ctx.db.get<Row>(`${SELECT} WHERE v.id = ? AND v.deleted_at IS NULL`, [id])
  return row ? toVoucher(row, localDay(ctx.now())) : null
}

export interface VoucherIssueInput {
  /** The value of each voucher, in rupees. */
  amount: number
  /** How many to issue; 1 when left out. */
  count?: number
  /** How the customer paid for them; 'free' when the shop gives them away. */
  paidMethod: VoucherPaidMethod
  /** Last day they can be spent, YYYY-MM-DD; empty for no end. */
  expiresOn?: string | null
  customerId?: string | null
  note?: string | null
}

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

/** A random whole number below `max`, from the phone's own random source. */
function pick(max: number): number {
  const box = new Uint32Array(1)
  // Throw away the top slice that would make low numbers a little more likely.
  const limit = Math.floor(0x1_0000_0000 / max) * max
  do globalThis.crypto.getRandomValues(box)
  while (box[0] >= limit)
  return box[0] % max
}

/**
 * Issues `count` vouchers of the same value. Money taken for them belongs to
 * the open register day (see voucherSalesOfDay). Returns them in the order made.
 */
export async function issueVouchers(ctx: Ctx, actor: Actor, input: VoucherIssueInput, random: (max: number) => number = pick): Promise<Voucher[]> {
  return inTransaction(ctx, async (tx) => {
    if (!(await mayManageOffers(tx, actor.id))) throw new ShopError('Only a Manager or someone given "Offers" can do this.')
    const paise = toPaise(Number(input.amount))
    if (!Number.isFinite(paise) || paise < VOUCHER_MIN * 100 || paise > VOUCHER_MAX * 100) throw new ShopError('The voucher value must be from {min} to {max}.', { min: `₹${VOUCHER_MIN}`, max: `₹${VOUCHER_MAX}` })
    const count = input.count === undefined || input.count === null ? 1 : Number(input.count)
    if (!Number.isInteger(count) || count < 1 || count > VOUCHER_BATCH_MAX) throw new ShopError('Issue 1 to {max} vouchers at a time.', { max: VOUCHER_BATCH_MAX })
    if (!(VOUCHER_PAID_METHODS as readonly string[]).includes(input.paidMethod)) throw new ShopError('Choose how the voucher was paid for.')
    // Giving money's worth away is the owner's or a Manager's decision.
    if (input.paidMethod === 'free' && !(await isSenior(tx, actor.id))) throw new ShopError("A free voucher needs a Manager's approval.")
    const today = localDay(tx.now())
    const expiresOn = text(input.expiresOn)
    if (expiresOn) {
      if (!isDay(expiresOn)) throw new ShopError('The last day is not a valid date.')
      if (expiresOn < today) throw new ShopError('The last day is in the past.')
    }
    const customerId = input.customerId || null
    if (customerId && !(await tx.db.get('SELECT 1 AS yes FROM customers WHERE id = ? AND deleted_at IS NULL', [customerId]))) throw new ShopError('This customer no longer exists.')
    const sessionId = input.paidMethod === 'free' ? null : await openCashSessionId(tx)
    const at = tx.now().toISOString()
    const ids: string[] = []
    for (let i = 0; i < count; i += 1) {
      let code = makeVoucherCode(random)
      // 31^8 codes: a clash is very unlikely, but a code must never be given twice.
      for (let tries = 0; await tx.db.get('SELECT 1 AS yes FROM vouchers WHERE code = ?', [code]); tries += 1) {
        if (tries > 20) throw new ShopError('Could not make a new voucher code. Try again.')
        code = makeVoucherCode(random)
      }
      const id = await insertRow(tx, 'vouchers', {
        code, face_paise: paise, paid_method: input.paidMethod, customer_id: customerId, expires_on: expiresOn, note: text(input.note)?.slice(0, 100) ?? null, status: 'active',
        cash_session_id: sessionId, user_id: actor.id, user_name: actor.name, at,
      })
      await insertRow(tx, 'voucher_ledger', { voucher_id: id, value_paise: paise, kind: 'issue', user_id: actor.id, at })
      ids.push(id)
    }
    await logActivity(tx, actor, 'vouchers:issue', { count, amount: fromPaise(paise), paidMethod: input.paidMethod, expiresOn, customerId, ids }, true)
    const made: Voucher[] = []
    for (const id of ids) made.push((await getVoucher(tx, id)) as Voucher)
    return made
  })
}

/** Cancels a voucher (lost, sold by mistake). What is left on it can no longer be spent. Money taken for it is not handed back by this. */
export async function voidVoucher(ctx: Ctx, actor: Actor, id: string, reason: string, approvedById?: string | null): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const why = text(reason)?.slice(0, 100)
    if (!why) throw new ShopError('Write the reason.')
    const voucher = await getVoucher(tx, id)
    if (!voucher) throw new ShopError('This voucher no longer exists.')
    if (voucher.status === 'void') throw new ShopError('This voucher is already cancelled.')
    if (!(await isSenior(tx, actor.id)) && !(await isSenior(tx, approvedById))) throw new ShopError("Cancelling a voucher needs a Manager's approval.")
    await updateRow(tx, 'vouchers', id, { status: 'void', void_reason: why, voided_at: tx.now().toISOString(), voided_by: actor.name })
    await logActivity(tx, actor, 'vouchers:void', { id, code: voucher.code, amount: voucher.amount, balance: voucher.balance, reason: why, approvedById: approvedById ?? null }, true)
  })
}

/** Why the voucher cannot pay now, as a sentence for the person; null when it can. */
export function voucherProblem(voucher: Voucher): ShopError | null {
  if (voucher.status === 'void') return new ShopError('Voucher {code} was cancelled.', { code: voucher.code })
  if (voucher.status === 'used') return new ShopError('Voucher {code} has no balance left.', { code: voucher.code })
  if (voucher.status === 'expired') return new ShopError('Voucher {code} expired on {day}.', { code: voucher.code, day: voucher.expiresOn ?? '' })
  return null
}

/**
 * Takes money off a voucher for a bill (inside the bill's transaction). The
 * balance is read and the row added in the same transaction, so a voucher can
 * never give more than is on it, however many bills use it.
 */
export async function spendVoucher(tx: Ctx, actor: Actor, input: { code: string; amount: number; invoiceId: string }): Promise<Voucher> {
  const voucher = await findVoucher(tx, input.code)
  if (!voucher) throw new ShopError('No gift voucher has this code.')
  const problem = voucherProblem(voucher)
  if (problem) throw problem
  const paise = toPaise(input.amount)
  if (!Number.isFinite(paise) || paise <= 0) throw new ShopError('Enter the amount to take from the voucher.')
  if (paise > toPaise(voucher.balance)) throw new ShopError('Voucher {code} has only {balance} left.', { code: voucher.code, balance: `₹${voucher.balance.toFixed(2)}` })
  await insertRow(tx, 'voucher_ledger', { voucher_id: voucher.id, value_paise: -paise, kind: 'use', invoice_id: input.invoiceId, user_id: actor.id, at: tx.now().toISOString() })
  return { ...voucher, balance: fromPaise(toPaise(voucher.balance) - paise) }
}

/** Puts back what a bill took from vouchers (the bill is cancelled; inside its transaction). Returns the rupees put back. */
export async function putBackVouchers(tx: Ctx, actor: Actor, invoiceId: string): Promise<number> {
  const rows = await tx.db.all<{ voucher_id: string; net: number }>('SELECT voucher_id, -SUM(value_paise) AS net FROM voucher_ledger WHERE invoice_id = ? AND deleted_at IS NULL GROUP BY voucher_id', [invoiceId])
  let total = 0
  for (const row of rows) {
    if (!(row.net > 0)) continue
    await insertRow(tx, 'voucher_ledger', { voucher_id: row.voucher_id, value_paise: row.net, kind: 'put_back', invoice_id: invoiceId, user_id: actor.id, at: tx.now().toISOString() })
    total += row.net
  }
  return fromPaise(total)
}

export interface VoucherUse {
  id: string
  /** Plus: put on the voucher. Minus: spent. */
  amount: number
  kind: 'issue' | 'use' | 'put_back'
  invoiceId: string | null
  billNumber: string | null
  at: string
}

/** Everything that happened to a voucher's value, oldest first. */
export async function voucherHistory(ctx: Ctx, voucherId: string): Promise<VoucherUse[]> {
  const rows = await ctx.db.all<{ id: string; value_paise: number; kind: string; invoice_id: string | null; number: string | null; at: string }>(
    'SELECT l.id, l.value_paise, l.kind, l.invoice_id, i.number, l.at FROM voucher_ledger l LEFT JOIN invoices i ON i.id = l.invoice_id WHERE l.voucher_id = ? AND l.deleted_at IS NULL ORDER BY l.at, l.id',
    [voucherId],
  )
  return rows.map((r) => ({ id: r.id, amount: fromPaise(r.value_paise), kind: r.kind as VoucherUse['kind'], invoiceId: r.invoice_id, billNumber: r.number, at: r.at }))
}

/**
 * Money taken for vouchers sold in a register day, by how it was paid
 * (cash, upi, card), in rupees. Free vouchers took no money. A voucher
 * cancelled later still counts: cancelling does not hand its money back.
 */
export async function voucherSalesOfDay(ctx: Ctx, cashSessionId: string): Promise<Record<string, number>> {
  const rows = await ctx.db.all<{ method: string; paise: number }>(
    "SELECT paid_method AS method, SUM(face_paise) AS paise FROM vouchers WHERE cash_session_id = ? AND paid_method IN ('cash', 'upi', 'card') AND deleted_at IS NULL GROUP BY paid_method",
    [cashSessionId],
  )
  return Object.fromEntries(rows.map((row) => [row.method, fromPaise(row.paise)]))
}

/** What the shop still owes on vouchers: the value left on vouchers that can still be spent. */
export async function vouchersOutstanding(ctx: Ctx): Promise<{ count: number; value: number }> {
  const today = localDay(ctx.now())
  const live = (await listVouchers(ctx, 2000)).filter((voucher) => voucher.status === 'active' && (!voucher.expiresOn || voucher.expiresOn >= today))
  return { count: live.length, value: fromPaise(live.reduce((sum, voucher) => sum + toPaise(voucher.balance), 0)) }
}
