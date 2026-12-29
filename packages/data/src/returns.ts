import { takeBackPointsForReturn } from './offers/loyalty'
import { roundQty, roundToRupeePaise } from '@shop/core/billing'
import { exchangeSplit } from '@shop/core/exchange'
import { logActivity } from './activity'
import { nextBillNumber } from './billNumbers'
import { isSenior, localStamp, openCashSessionId } from './bills'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx } from './context'
import { addLedgerRow, customerOpenBills } from './customers'
import type { SqlValue } from './driver'
import { getSettings } from './settings'
import { addStockMovement } from './stock'
import { fromMilli, fromPaise, toMilli, toPaise } from './units'

/*
 * Sales returns. A return is saved in one transaction: the credit note, its
 * lines, the stock that came back, the money that went back and the activity
 * log. The bill itself is never rewritten; what was returned on it is read
 * from here.
 *
 * A returned item is worth what the customer really paid for it: the bill
 * line after its share of the bill discount, GST inside. Money still unpaid
 * on the bill is reduced first; only the rest is handed back.
 */

/** How a refund can go back. 'account' takes it off what the customer owes; anything above that stays on the account as credit for later bills. */
export const REFUND_METHODS = ['cash', 'upi', 'card', 'account'] as const
export type RefundMethod = (typeof REFUND_METHODS)[number]

/** The credit note series. Its prefix is fixed, so it can never run into the bill numbers. */
const CREDIT_NOTE_SERIES = 'credit_note'
const CREDIT_NOTE_PREFIX = 'CN'
/** The reason written on the write-off of a damaged item, in the stock history. */
export const DAMAGED_RETURN_REASON = 'Damaged on return'
const MAX_UNBILLED_LINES = 50
const MAX_REASON = 200

export interface SalesReturnLineInput {
  /** The line of the bill. */
  invoiceItemId: string
  quantity: number
  /** Cannot be sold again: written off instead of going back on the shelf. */
  damaged?: boolean
}

export interface SalesReturnInput {
  invoiceId: string
  lines: SalesReturnLineInput[]
  refundMethod: RefundMethod
  reason?: string | null
  /** UPI or card reference of the refund. */
  reference?: string | null
  /** For 'account' when the bill has no customer: whose account gets the credit. */
  customerId?: string | null
  /** A Manager or Admin who allowed it on the spot (from Users.approve). */
  approvedById?: string | null
}

export interface SalesReturnLine {
  id: string
  lineNo: number
  invoiceItemId: string | null
  productId: string | null
  name: string
  /** The product's Malayalam name now, for the credit note. */
  nameMl: string | null
  unit: string | null
  hsn: string | null
  quantity: number
  unitPrice: number
  gstRate: number
  taxable: number
  tax: number
  /** What goes back for this line, GST inside. */
  total: number
  damaged: boolean
}

export interface SalesReturnSummary {
  id: string
  /** Credit note number. */
  number: string
  returnDate: string
  /** Null for a return without a bill. */
  invoiceId: string | null
  invoiceNumber: string | null
  customerId: string | null
  customerName: string | null
  reason: string | null
  /** cash, upi, card, account or exchange. */
  refundMethod: string
  /** Worth of the returned items. Always dueAdjusted + refund + exchange. */
  total: number
  tax: number
  /** Part that only lowered what was unpaid on the bill. */
  dueAdjusted: number
  /** Part handed back by refundMethod. */
  refund: number
  /** Part spent on a new bill. */
  exchange: number
  userName: string | null
}

/** A credit note in full, with everything a printed one needs. */
export interface SalesReturn extends SalesReturnSummary {
  customerPhone: string | null
  roundOff: number
  exchangeInvoiceId: string | null
  exchangeInvoiceNumber: string | null
  reference: string | null
  approvedById: string | null
  at: string
  lines: SalesReturnLine[]
}

export interface ReturnableLine {
  invoiceItemId: string
  lineNo: number
  productId: string | null
  name: string
  unit: string | null
  gstRate: number
  sold: number
  returned: number
  /** What can still come back. */
  returnable: number
  /** What goes back for one unit, about (the exact value is worked out for the quantity). */
  unitRefund: number
}

export interface ReturnValue {
  /** Worth of the returned items. */
  total: number
  tax: number
  /** Part that only lowers what is still unpaid on the bill. */
  dueAdjusted: number
  /** Part that is handed back (or spent in an exchange). */
  refund: number
}

/** True for a Manager, an Admin, or a Cashier given "Returns and refunds". */
export async function mayReturn(ctx: Ctx, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const user = await ctx.db.get<{ role: string }>('SELECT role FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL', [userId])
  if (!user) return false
  if (user.role !== 'Cashier') return true
  return !!(await ctx.db.get("SELECT 1 AS yes FROM user_permissions WHERE user_id = ? AND permission = 'returns' AND deleted_at IS NULL", [userId]))
}

async function isManager(ctx: Ctx, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const user = await ctx.db.get<{ role: string }>('SELECT role FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL', [userId])
  return !!user && user.role !== 'Cashier'
}

// Valuing a return ------------------------------------------------------------------

interface InvoiceRow { id: string; number: string; status: string; customer_id: string | null; total_paise: number }
interface LineRow {
  id: string; line_no: number; product_id: string | null; name: string; unit: string | null; hsn: string | null; qty_m: number; unit_price_paise: number; cost_paise: number | null
  gst_rate: number; taxable_paise: number; tax_paise: number; track_stock: number | null
  returned_m: number; returned_paise: number; returned_tax_paise: number
}

/** The bill's lines, each with what was already returned of it. */
async function linesOf(ctx: Ctx, invoiceId: string): Promise<LineRow[]> {
  return ctx.db.all<LineRow>(
    `SELECT l.id, l.line_no, l.product_id, l.name, l.unit, l.hsn, l.qty_m, l.unit_price_paise, l.cost_paise, l.gst_rate, l.taxable_paise, l.tax_paise, p.track_stock,
            COALESCE(r.qty, 0) AS returned_m, COALESCE(r.value, 0) AS returned_paise, COALESCE(r.tax, 0) AS returned_tax_paise
     FROM invoice_items l
     LEFT JOIN products p ON p.id = l.product_id
     LEFT JOIN (
       SELECT ri.invoice_item_id, SUM(ri.qty_m) AS qty, SUM(ri.total_paise) AS value, SUM(ri.tax_paise) AS tax
       FROM sales_return_items ri JOIN sales_returns sr ON sr.id = ri.return_id
       WHERE ri.deleted_at IS NULL AND sr.deleted_at IS NULL AND ri.invoice_item_id IS NOT NULL GROUP BY ri.invoice_item_id
     ) r ON r.invoice_item_id = l.id
     WHERE l.invoice_id = ? AND l.deleted_at IS NULL ORDER BY l.line_no`,
    [invoiceId],
  )
}

interface Picked { line: LineRow; qtyM: number; valuePaise: number; taxPaise: number; damaged: boolean }
interface Valued { invoice: InvoiceRow; picked: Picked[]; linesPaise: number; totalPaise: number; taxPaise: number; duePaise: number }

/** Checks the lines asked for and values them at what the customer paid. Writes nothing. */
async function valueLines(ctx: Ctx, invoiceId: string, requested: SalesReturnLineInput[]): Promise<Valued> {
  const invoice = await ctx.db.get<InvoiceRow>('SELECT id, number, status, customer_id, total_paise FROM invoices WHERE id = ? AND deleted_at IS NULL', [invoiceId])
  if (!invoice) throw new ShopError('This bill no longer exists.')
  if (invoice.status === 'cancelled') throw new ShopError('Bill {number} is cancelled. Nothing can be returned on it.', { number: invoice.number })
  if (!Array.isArray(requested)) throw new ShopError('Enter a quantity to return for at least one item.')

  const lines = new Map((await linesOf(ctx, invoiceId)).map((line) => [line.id, line]))
  const picked: Picked[] = []
  const seen = new Set<string>()
  for (const wanted of requested) {
    const quantity = Number(wanted?.quantity)
    if (wanted?.quantity === undefined || wanted?.quantity === null || quantity === 0) continue
    const line = lines.get(String(wanted.invoiceItemId))
    if (!line) throw new ShopError('A returned item is not on this bill.')
    if (!Number.isFinite(quantity) || quantity < 0) throw new ShopError('Enter a quantity for {name}.', { name: line.name })
    const qtyM = toMilli(roundQty(quantity))
    if (qtyM <= 0) continue
    if (seen.has(line.id)) throw new ShopError('{name} is listed twice in the return.', { name: line.name })
    seen.add(line.id)
    const leftM = line.qty_m - line.returned_m
    if (qtyM > leftM) {
      if (leftM <= 0) throw new ShopError('{name} was already returned.', { name: line.name })
      throw new ShopError('Only {left} of {name} can still be returned.', { left: fromMilli(leftM), name: line.name })
    }
    const paid = line.taxable_paise + line.tax_paise
    // The last units to come back take whatever is left, so a line returned in parts gives back exactly what was paid for it.
    const rest = qtyM === leftM
    const valuePaise = rest ? paid - line.returned_paise : Math.min(Math.round((paid * qtyM) / line.qty_m), paid - line.returned_paise)
    const taxPaise = Math.min(rest ? line.tax_paise - line.returned_tax_paise : Math.round((line.tax_paise * qtyM) / line.qty_m), valuePaise)
    picked.push({ line, qtyM, valuePaise: Math.max(valuePaise, 0), taxPaise: Math.max(taxPaise, 0), damaged: wanted.damaged === true })
  }
  if (picked.length === 0) throw new ShopError('Enter a quantity to return for at least one item.')

  const linesPaise = picked.reduce((sum, item) => sum + item.valuePaise, 0)
  const settings = await getSettings(ctx)
  // All returns of a bill together never give back more than the bill came to (its round-off included).
  const earlier = await ctx.db.get<{ total: number | null }>('SELECT SUM(total_paise) AS total FROM sales_returns WHERE invoice_id = ? AND deleted_at IS NULL', [invoiceId])
  const ceiling = Math.max(invoice.total_paise - (earlier?.total ?? 0), 0)
  const totalPaise = Math.min(settings.roundOff ? roundToRupeePaise(linesPaise) : linesPaise, ceiling)
  const taxPaise = picked.reduce((sum, item) => sum + item.taxPaise, 0)

  // What is still unpaid on this bill, after the customer's payments went to the oldest bill first.
  let unpaid = 0
  if (invoice.customer_id) {
    const open = (await customerOpenBills(ctx, invoice.customer_id)).find((bill) => bill.invoiceId === invoice.id)
    unpaid = open ? toPaise(open.due) : 0
  }
  return { invoice, picked, linesPaise, totalPaise, taxPaise, duePaise: Math.min(totalPaise, unpaid) }
}

/** What returning these lines would give back, before anything is saved. */
export async function valueOfReturn(ctx: Ctx, invoiceId: string, lines: SalesReturnLineInput[]): Promise<ReturnValue> {
  const value = await valueLines(ctx, invoiceId, lines)
  return { total: fromPaise(value.totalPaise), tax: fromPaise(value.taxPaise), dueAdjusted: fromPaise(value.duePaise), refund: fromPaise(value.totalPaise - value.duePaise) }
}

/** The lines of a bill with what can still be returned of each. */
export async function returnableLines(ctx: Ctx, invoiceId: string): Promise<ReturnableLine[]> {
  return (await linesOf(ctx, invoiceId)).map((line) => ({
    invoiceItemId: line.id, lineNo: line.line_no, productId: line.product_id, name: line.name, unit: line.unit, gstRate: line.gst_rate,
    sold: fromMilli(line.qty_m), returned: fromMilli(line.returned_m), returnable: fromMilli(Math.max(line.qty_m - line.returned_m, 0)),
    unitRefund: line.qty_m > 0 ? fromPaise(Math.round(((line.taxable_paise + line.tax_paise) * 1000) / line.qty_m)) : 0,
  }))
}

/** Quantity already returned of each line of a bill (by the line's id). Lines with nothing returned are left out. */
export async function returnedQuantities(ctx: Ctx, invoiceId: string): Promise<Record<string, number>> {
  const result: Record<string, number> = {}
  for (const line of await linesOf(ctx, invoiceId)) if (line.returned_m > 0) result[line.id] = fromMilli(line.returned_m)
  return result
}

/** True when something was returned on this bill (such a bill can no longer be cancelled). */
export async function billHasReturns(ctx: Ctx, invoiceId: string): Promise<boolean> {
  return !!(await ctx.db.get('SELECT 1 AS yes FROM sales_returns WHERE invoice_id = ? AND deleted_at IS NULL LIMIT 1', [invoiceId]))
}

// Saving a return ---------------------------------------------------------------------

function cleanReason(reason: unknown): string | null {
  const cleaned = text(reason)
  if (cleaned && cleaned.length > MAX_REASON) throw new ShopError('The reason can have at most {max} characters.', { max: MAX_REASON })
  return cleaned
}

/**
 * Returned items come back into stock. A damaged one comes back and goes
 * straight out again as wastage, so the stock history shows both and the
 * shelf count does not change (as the old app did).
 */
async function restock(tx: Ctx, actor: Actor, returnId: string, productId: string, quantity: number, damaged: boolean, reason: string | null, unitCost: number | null): Promise<void> {
  await addStockMovement(tx, actor, { productId, quantity, kind: 'sale_return', reason, refTable: 'sales_returns', refId: returnId, unitCost })
  if (damaged) await addStockMovement(tx, actor, { productId, quantity: -quantity, kind: 'wastage', reason: DAMAGED_RETURN_REASON, refTable: 'sales_returns', refId: returnId, unitCost })
}

/** Money handed back for a bill: a minus payment row on that bill, in today's register day (as a cancelled bill does). */
async function payBack(tx: Ctx, invoiceId: string, method: string, paise: number, sessionId: string | null): Promise<void> {
  await insertRow(tx, 'invoice_payments', { invoice_id: invoiceId, method, amount_paise: -paise, reference: 'return', cash_session_id: sessionId, at: tx.now().toISOString() })
}

async function writeReturn(tx: Ctx, actor: Actor, input: SalesReturnInput, method: RefundMethod | 'exchange'): Promise<string> {
  if (method !== 'exchange' && !(REFUND_METHODS as readonly string[]).includes(method)) throw new ShopError('Choose how the money goes back.')
  if (!(await mayReturn(tx, actor.id)) && !(await isSenior(tx, input.approvedById))) throw new ShopError("A return needs a Manager's approval.")
  const reason = cleanReason(input.reason)
  const { invoice, picked, linesPaise, totalPaise, taxPaise, duePaise } = await valueLines(tx, input.invoiceId, input.lines)
  const restPaise = totalPaise - duePaise

  // 'account' with a bill that has no customer: the customer is chosen at the return.
  let customerId = invoice.customer_id
  if (method === 'account' && !customerId) {
    customerId = input.customerId || null
    if (!customerId) throw new ShopError("Choose a customer to keep the amount on the customer's account.")
    if (!(await tx.db.get('SELECT 1 AS yes FROM customers WHERE id = ? AND deleted_at IS NULL', [customerId]))) throw new ShopError('This customer no longer exists.')
  }

  const now = tx.now()
  const sessionId = await openCashSessionId(tx)
  const number = await nextBillNumber(tx, CREDIT_NOTE_SERIES, CREDIT_NOTE_PREFIX, now)
  const returnId = await insertRow(tx, 'sales_returns', {
    number, return_date: localStamp(now), invoice_id: invoice.id, customer_id: customerId, reason, refund_method: method,
    total_paise: totalPaise, tax_paise: taxPaise, round_off_paise: totalPaise - linesPaise, due_adjusted_paise: duePaise,
    refund_paise: method === 'exchange' ? 0 : restPaise, exchange_paise: method === 'exchange' ? restPaise : 0,
    reference: method === 'upi' || method === 'card' ? text(input.reference) : null, approved_by: input.approvedById ?? null,
    user_id: actor.id, user_name: actor.name, cash_session_id: sessionId, at: now.toISOString(),
  })

  for (let i = 0; i < picked.length; i += 1) {
    const { line, qtyM, valuePaise, taxPaise: lineTax, damaged } = picked[i]
    await insertRow(tx, 'sales_return_items', {
      return_id: returnId, line_no: i + 1, invoice_item_id: line.id, product_id: line.product_id, name: line.name, unit: line.unit, hsn: line.hsn, qty_m: qtyM, unit_price_paise: line.unit_price_paise,
      gst_rate: line.gst_rate, taxable_paise: valuePaise - lineTax, tax_paise: lineTax, total_paise: valuePaise, cost_paise: line.cost_paise, damaged: damaged ? 1 : 0,
    })
    // Only what left the stock at the sale comes back into it.
    if (line.product_id && line.track_stock === 1) await restock(tx, actor, returnId, line.product_id, fromMilli(qtyM), damaged, reason, line.cost_paise === null ? null : fromPaise(line.cost_paise))
  }

  // The money. What is unpaid on the bill comes off the customer's account; the rest goes back the way that was chosen.
  const toAccount = duePaise + (method === 'account' ? restPaise : 0)
  if (toAccount > 0 && customerId) await addLedgerRow(tx, actor, { customerId, amount: -fromPaise(toAccount), kind: 'return', invoiceId: invoice.id, reference: number, note: reason, cashSessionId: sessionId })
  if (restPaise > 0 && (method === 'cash' || method === 'upi' || method === 'card')) await payBack(tx, invoice.id, method, restPaise, sessionId)

  // Points earned on what came back are taken off, in proportion to the bill.
  const soFar = await tx.db.get<{ total: number | null }>('SELECT SUM(total_paise) AS total FROM sales_returns WHERE invoice_id = ? AND deleted_at IS NULL', [invoice.id])
  await takeBackPointsForReturn(tx, actor, { invoiceId: invoice.id, returnId, returnedTotalSoFar: fromPaise(soFar?.total ?? 0) })

  await logActivity(tx, actor, 'return:save', {
    id: returnId, number, invoiceId: invoice.id, bill: invoice.number, total: fromPaise(totalPaise), method, refund: method === 'exchange' ? 0 : fromPaise(restPaise), dueAdjusted: fromPaise(duePaise),
    reason, approvedById: input.approvedById ?? null, lines: picked.map((p) => ({ name: p.line.name, quantity: fromMilli(p.qtyM), value: fromPaise(p.valuePaise), damaged: p.damaged })),
  }, true)
  return returnId
}

/** Saves a return against a bill. Returns the credit note. */
export async function createSalesReturn(ctx: Ctx, actor: Actor, input: SalesReturnInput): Promise<SalesReturn> {
  return inTransaction(ctx, async (tx) => {
    const id = await writeReturn(tx, actor, input, input.refundMethod)
    return (await getReturn(tx, id)) as SalesReturn
  })
}

// Return without a bill -----------------------------------------------------------------

export interface UnbilledReturnInput {
  /** unitPrice: what is paid back for one, at most today's price (today's price when left out). */
  lines: Array<{ productId: string; quantity: number; unitPrice?: number | null; damaged?: boolean }>
  refundMethod: RefundMethod
  /** Why the items are taken back without a bill. Required. */
  reason: string
  reference?: string | null
  /** Whose account gets the credit (needed for 'account'). */
  customerId?: string | null
  approvedById?: string | null
}

/**
 * A return without a bill (the customer lost the receipt): each item is worth
 * today's price or less, GST inside at the product's rate. Always needs a
 * Manager or Admin. The money handed back is on the credit note only (there
 * is no bill to put a payment row on); see refundsWithoutBill.
 */
export async function createReturnWithoutBill(ctx: Ctx, actor: Actor, input: UnbilledReturnInput): Promise<SalesReturn> {
  return inTransaction(ctx, async (tx) => {
    const method = input.refundMethod
    if (!(REFUND_METHODS as readonly string[]).includes(method)) throw new ShopError('Choose how the money goes back.')
    if (!(await isManager(tx, actor.id)) && !(await isSenior(tx, input.approvedById))) throw new ShopError("A return without a bill needs a Manager's approval.")
    const reason = cleanReason(input.reason)
    if (!reason) throw new ShopError('Write why the items are taken back without a bill.')
    const requested = Array.isArray(input.lines) ? input.lines : []
    if (requested.length === 0) throw new ShopError('Add the items that came back.')
    if (requested.length > MAX_UNBILLED_LINES) throw new ShopError('At most {max} items on one return.', { max: MAX_UNBILLED_LINES })
    const customerId = input.customerId || null
    if (customerId && !(await tx.db.get('SELECT 1 AS yes FROM customers WHERE id = ? AND deleted_at IS NULL', [customerId]))) throw new ShopError('This customer no longer exists.')
    if (method === 'account' && !customerId) throw new ShopError("Choose a customer to keep the amount on the customer's account.")

    const seen = new Set<string>()
    const lines: Array<{ product: { id: string; name: string; unit: string; hsn: string | null; purchase_price_paise: number; track_stock: number }; qtyM: number; unitPaise: number; valuePaise: number; taxPaise: number; gstRate: number; damaged: boolean }> = []
    for (const wanted of requested) {
      const product = await tx.db.get<{ id: string; name: string; unit: string; hsn: string | null; selling_price_paise: number; purchase_price_paise: number; gst_rate: number; track_stock: number }>(
        'SELECT id, name, unit, hsn, selling_price_paise, purchase_price_paise, gst_rate, track_stock FROM products WHERE id = ? AND deleted_at IS NULL',
        [String(wanted?.productId ?? '')],
      )
      if (!product) throw new ShopError('A returned item is not in Products.')
      if (seen.has(product.id)) throw new ShopError('{name} is listed twice in the return.', { name: product.name })
      seen.add(product.id)
      const quantity = Number(wanted.quantity)
      const qtyM = Number.isFinite(quantity) ? toMilli(roundQty(quantity)) : 0
      if (qtyM <= 0) throw new ShopError('Enter a quantity for {name}.', { name: product.name })
      const unitPaise = wanted.unitPrice === undefined || wanted.unitPrice === null ? product.selling_price_paise : toPaise(Number(wanted.unitPrice))
      if (!Number.isFinite(unitPaise) || unitPaise <= 0) throw new ShopError('Enter the price paid back for {name}.', { name: product.name })
      if (unitPaise > product.selling_price_paise) throw new ShopError("Without a bill, {name} can be taken back at most at today's price ₹{price}.", { name: product.name, price: fromPaise(product.selling_price_paise).toFixed(2) })
      const valuePaise = Math.round((qtyM * unitPaise) / 1000)
      const gstRate = Math.max(Number(product.gst_rate) || 0, 0)
      const taxPaise = gstRate > 0 ? Math.round((valuePaise * gstRate) / (100 + gstRate)) : 0
      lines.push({ product, qtyM, unitPaise, valuePaise, taxPaise, gstRate, damaged: wanted.damaged === true })
    }

    const linesPaise = lines.reduce((sum, line) => sum + line.valuePaise, 0)
    const totalPaise = (await getSettings(tx)).roundOff ? roundToRupeePaise(linesPaise) : linesPaise
    if (totalPaise <= 0) throw new ShopError('The return is worth nothing to pay back.')
    const taxPaise = lines.reduce((sum, line) => sum + line.taxPaise, 0)

    const now = tx.now()
    const sessionId = await openCashSessionId(tx)
    const number = await nextBillNumber(tx, CREDIT_NOTE_SERIES, CREDIT_NOTE_PREFIX, now)
    const returnId = await insertRow(tx, 'sales_returns', {
      number, return_date: localStamp(now), invoice_id: null, customer_id: customerId, reason, refund_method: method, total_paise: totalPaise, tax_paise: taxPaise, round_off_paise: totalPaise - linesPaise,
      due_adjusted_paise: 0, refund_paise: totalPaise, exchange_paise: 0, reference: method === 'upi' || method === 'card' ? text(input.reference) : null, approved_by: input.approvedById ?? null,
      user_id: actor.id, user_name: actor.name, cash_session_id: sessionId, at: now.toISOString(),
    })
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      await insertRow(tx, 'sales_return_items', {
        return_id: returnId, line_no: i + 1, invoice_item_id: null, product_id: line.product.id, name: line.product.name, unit: line.product.unit, hsn: line.product.hsn, qty_m: line.qtyM, unit_price_paise: line.unitPaise,
        gst_rate: line.gstRate, taxable_paise: line.valuePaise - line.taxPaise, tax_paise: line.taxPaise, total_paise: line.valuePaise, cost_paise: line.product.purchase_price_paise, damaged: line.damaged ? 1 : 0,
      })
      if (line.product.track_stock === 1) await restock(tx, actor, returnId, line.product.id, fromMilli(line.qtyM), line.damaged, reason, fromPaise(line.product.purchase_price_paise))
    }
    if (method === 'account' && customerId) await addLedgerRow(tx, actor, { customerId, amount: -fromPaise(totalPaise), kind: 'return', reference: number, note: reason, cashSessionId: sessionId })

    await logActivity(tx, actor, 'return:saveWithoutBill', {
      id: returnId, number, total: fromPaise(totalPaise), method, reason, customerId, approvedById: input.approvedById ?? null,
      lines: lines.map((l) => ({ name: l.product.name, quantity: fromMilli(l.qtyM), unitPrice: fromPaise(l.unitPaise), damaged: l.damaged })),
    }, true)
    return (await getReturn(tx, returnId)) as SalesReturn
  })
}

/**
 * Money handed back for returns without a bill in one register day, by
 * method. These refunds have no payment row (there is no bill), so the cash
 * register must take them off itself.
 */
export async function refundsWithoutBill(ctx: Ctx, cashSessionId: string): Promise<Record<string, number>> {
  const rows = await ctx.db.all<{ method: string; amount: number }>(
    "SELECT refund_method AS method, SUM(refund_paise) AS amount FROM sales_returns WHERE invoice_id IS NULL AND cash_session_id = ? AND refund_method IN ('cash', 'upi', 'card') AND deleted_at IS NULL GROUP BY refund_method",
    [cashSessionId],
  )
  return Object.fromEntries(rows.filter((r) => r.amount !== 0).map((r) => [r.method, fromPaise(r.amount)]))
}

// Exchange ----------------------------------------------------------------------------------

export interface ExchangeReturnInput {
  invoiceId: string
  lines: SalesReturnLineInput[]
  reason?: string | null
  approvedById?: string | null
}

export interface ExchangeCredit {
  returnId: string
  /** Credit note number. */
  number: string
  /** What the customer can spend on the new bill: the worth of the items less what was still unpaid on the old bill. */
  credit: number
  total: number
  dueAdjusted: number
}

/**
 * The return half of an exchange: saves the return with the refund method
 * 'exchange' and says how much credit it gives. Call it inside the
 * transaction that saves the new bill (a transaction inside a transaction is
 * simply part of it), then finishExchange once the new bill has its id.
 */
export async function createExchangeReturn(ctx: Ctx, actor: Actor, input: ExchangeReturnInput): Promise<ExchangeCredit> {
  return inTransaction(ctx, async (tx) => {
    const returnId = await writeReturn(tx, actor, { ...input, refundMethod: 'cash' }, 'exchange')
    const row = await tx.db.get<{ number: string; total_paise: number; due_adjusted_paise: number; exchange_paise: number }>('SELECT number, total_paise, due_adjusted_paise, exchange_paise FROM sales_returns WHERE id = ?', [returnId])
    return { returnId, number: row!.number, credit: fromPaise(row!.exchange_paise), total: fromPaise(row!.total_paise), dueAdjusted: fromPaise(row!.due_adjusted_paise) }
  })
}

export interface ExchangeSplit {
  /** Credit that pays the new bill. */
  applied: number
  /** What the customer still pays for the new bill, the normal way. */
  toPay: number
  /** Credit left over, to hand back. */
  refund: number
}

/** How exchange credit meets a new bill: it pays the bill first, the customer pays the rest, and credit above the bill is handed back. */
export function applyExchangeCredit(billTotal: number, credit: number): ExchangeSplit {
  return exchangeSplit(billTotal, credit)
}

export interface FinishExchangeInput {
  returnId: string
  /** The new bill. */
  invoiceId: string
  /** The new bill's total. */
  billTotal: number
  /** How credit left over after the new bill is handed back. Needed only when there is some. */
  refundMethod?: RefundMethod
  reference?: string | null
}

/**
 * The second half of an exchange, once the new bill is saved: ties the credit
 * note to the new bill, makes sure the new bill has its 'exchange' payment
 * row, and hands back credit that the new bill did not use.
 */
export async function finishExchange(ctx: Ctx, actor: Actor, input: FinishExchangeInput): Promise<ExchangeSplit> {
  return inTransaction(ctx, async (tx) => {
    const row = await tx.db.get<{ id: string; number: string; invoice_id: string | null; customer_id: string | null; refund_method: string; exchange_paise: number; exchange_invoice_id: string | null; reason: string | null }>(
      'SELECT id, number, invoice_id, customer_id, refund_method, exchange_paise, exchange_invoice_id, reason FROM sales_returns WHERE id = ? AND deleted_at IS NULL',
      [input.returnId],
    )
    if (!row || row.refund_method !== 'exchange' || !row.invoice_id) throw new ShopError('This return is not an exchange.')
    if (row.exchange_invoice_id) throw new ShopError('The credit of this exchange was already used.')
    if (!(await tx.db.get('SELECT 1 AS yes FROM invoices WHERE id = ? AND deleted_at IS NULL', [input.invoiceId]))) throw new ShopError('This bill no longer exists.')
    const split = applyExchangeCredit(input.billTotal, fromPaise(row.exchange_paise))
    const appliedPaise = toPaise(split.applied)
    const leftPaise = toPaise(split.refund)
    const sessionId = await openCashSessionId(tx)

    let method: string = 'exchange'
    if (leftPaise > 0) {
      const chosen = input.refundMethod
      if (!chosen || !(REFUND_METHODS as readonly string[]).includes(chosen)) throw new ShopError('Choose how the money goes back.')
      if (chosen === 'account') {
        if (!row.customer_id) throw new ShopError("Choose a customer to keep the amount on the customer's account.")
        await addLedgerRow(tx, actor, { customerId: row.customer_id, amount: -fromPaise(leftPaise), kind: 'return', invoiceId: row.invoice_id, reference: row.number, note: row.reason, cashSessionId: sessionId })
      } else {
        await payBack(tx, row.invoice_id, chosen, leftPaise, sessionId)
      }
      method = chosen
    }
    if (appliedPaise > 0) {
      // The bill saver normally writes this row with the bill's other payments; it is added here only when it is missing.
      const there = await tx.db.get("SELECT 1 AS yes FROM invoice_payments WHERE invoice_id = ? AND method = 'exchange' AND amount_paise > 0 AND deleted_at IS NULL", [input.invoiceId])
      if (!there) await insertRow(tx, 'invoice_payments', { invoice_id: input.invoiceId, method: 'exchange', amount_paise: appliedPaise, reference: row.number, cash_session_id: sessionId, at: tx.now().toISOString() })
    }
    await updateRow(tx, 'sales_returns', row.id, {
      exchange_paise: appliedPaise, refund_paise: leftPaise, refund_method: method, exchange_invoice_id: input.invoiceId,
      reference: method === 'upi' || method === 'card' ? text(input.reference) : null,
    })
    await logActivity(tx, actor, 'return:exchange', { id: row.id, number: row.number, newInvoiceId: input.invoiceId, applied: split.applied, refund: split.refund, method }, true)
    return split
  })
}

// Reading ---------------------------------------------------------------------------------

interface SummaryRow {
  id: string; number: string; return_date: string; invoice_id: string | null; invoice_number: string | null; customer_id: string | null; customer_name: string | null; reason: string | null; refund_method: string
  total_paise: number; tax_paise: number; due_adjusted_paise: number; refund_paise: number; exchange_paise: number; user_name: string | null
}
const SUMMARY = `SELECT r.id, r.number, r.return_date, r.invoice_id, i.number AS invoice_number, r.customer_id, c.name AS customer_name, r.reason, r.refund_method,
  r.total_paise, r.tax_paise, r.due_adjusted_paise, r.refund_paise, r.exchange_paise, r.user_name
  FROM sales_returns r LEFT JOIN invoices i ON i.id = r.invoice_id LEFT JOIN customers c ON c.id = r.customer_id`
const toSummary = (r: SummaryRow): SalesReturnSummary => ({
  id: r.id, number: r.number, returnDate: r.return_date, invoiceId: r.invoice_id, invoiceNumber: r.invoice_number, customerId: r.customer_id, customerName: r.customer_name, reason: r.reason, refundMethod: r.refund_method,
  total: fromPaise(r.total_paise), tax: fromPaise(r.tax_paise), dueAdjusted: fromPaise(r.due_adjusted_paise), refund: fromPaise(r.refund_paise), exchange: fromPaise(r.exchange_paise), userName: r.user_name,
})

/** One credit note with its lines. */
export async function getReturn(ctx: Ctx, id: string): Promise<SalesReturn | null> {
  const row = await ctx.db.get<SummaryRow & { customer_phone: string | null; round_off_paise: number; exchange_invoice_id: string | null; exchange_number: string | null; reference: string | null; approved_by: string | null; at: string }>(
    `SELECT r.id, r.number, r.return_date, r.invoice_id, i.number AS invoice_number, r.customer_id, c.name AS customer_name, c.phone AS customer_phone, r.reason, r.refund_method,
            r.total_paise, r.tax_paise, r.due_adjusted_paise, r.refund_paise, r.exchange_paise, r.user_name, r.round_off_paise, r.exchange_invoice_id, x.number AS exchange_number, r.reference, r.approved_by, r.at
     FROM sales_returns r LEFT JOIN invoices i ON i.id = r.invoice_id LEFT JOIN invoices x ON x.id = r.exchange_invoice_id LEFT JOIN customers c ON c.id = r.customer_id
     WHERE r.id = ? AND r.deleted_at IS NULL`,
    [id],
  )
  if (!row) return null
  const lines = await ctx.db.all<{ id: string; line_no: number; invoice_item_id: string | null; product_id: string | null; name: string; name_ml: string | null; unit: string | null; hsn: string | null; qty_m: number; unit_price_paise: number; gst_rate: number; taxable_paise: number; tax_paise: number; total_paise: number; damaged: number }>(
    'SELECT l.id, l.line_no, l.invoice_item_id, l.product_id, l.name, p.name_ml, l.unit, l.hsn, l.qty_m, l.unit_price_paise, l.gst_rate, l.taxable_paise, l.tax_paise, l.total_paise, l.damaged FROM sales_return_items l LEFT JOIN products p ON p.id = l.product_id WHERE l.return_id = ? AND l.deleted_at IS NULL ORDER BY l.line_no',
    [id],
  )
  return {
    ...toSummary(row), customerPhone: row.customer_phone, roundOff: fromPaise(row.round_off_paise), exchangeInvoiceId: row.exchange_invoice_id, exchangeInvoiceNumber: row.exchange_number, reference: row.reference, approvedById: row.approved_by, at: row.at,
    lines: lines.map((l) => ({
      id: l.id, lineNo: l.line_no, invoiceItemId: l.invoice_item_id, productId: l.product_id, name: l.name, nameMl: l.name_ml, unit: l.unit, hsn: l.hsn, quantity: fromMilli(l.qty_m), unitPrice: fromPaise(l.unit_price_paise),
      gstRate: l.gst_rate, taxable: fromPaise(l.taxable_paise), tax: fromPaise(l.tax_paise), total: fromPaise(l.total_paise), damaged: l.damaged === 1,
    })),
  }
}

export interface SalesReturnQuery {
  /** Local days, YYYY-MM-DD, both included. */
  from?: string
  to?: string
  invoiceId?: string
  customerId?: string
  /** A credit note number or its last digits. */
  number?: string
  limit?: number
  offset?: number
}

/** Returns, newest first. */
export async function listSalesReturns(ctx: Ctx, query: SalesReturnQuery = {}): Promise<SalesReturnSummary[]> {
  const where = ['r.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (query.from) { where.push('r.return_date >= ?'); params.push(query.from) }
  if (query.to) { where.push('r.return_date < ?'); params.push(`${query.to}T99`) }
  if (query.invoiceId) { where.push('r.invoice_id = ?'); params.push(query.invoiceId) }
  if (query.customerId) { where.push('r.customer_id = ?'); params.push(query.customerId) }
  const number = String(query.number ?? '').trim().toUpperCase()
  if (number) {
    if (/^\d{1,5}$/.test(number)) { where.push('r.number LIKE ?'); params.push(`%-${number.padStart(5, '0')}`) }
    else { where.push('r.number = ?'); params.push(number) }
  }
  params.push(Math.min(Math.max(query.limit ?? 50, 1), 500), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<SummaryRow>(`${SUMMARY} WHERE ${where.join(' AND ')} ORDER BY r.return_date DESC, r.id DESC LIMIT ? OFFSET ?`, params)
  return rows.map(toSummary)
}

/** The returns made on one bill, oldest first. */
export async function returnsOfBill(ctx: Ctx, invoiceId: string): Promise<SalesReturnSummary[]> {
  const rows = await ctx.db.all<SummaryRow>(`${SUMMARY} WHERE r.invoice_id = ? AND r.deleted_at IS NULL ORDER BY r.return_date, r.id`, [invoiceId])
  return rows.map(toSummary)
}

/** The credit note whose credit paid towards this bill (an exchange), if any. */
export async function exchangeReturnOfBill(ctx: Ctx, invoiceId: string): Promise<SalesReturnSummary | null> {
  const row = await ctx.db.get<SummaryRow>(`${SUMMARY} WHERE r.exchange_invoice_id = ? AND r.deleted_at IS NULL`, [invoiceId])
  return row ? toSummary(row) : null
}

export interface ReturnTotals {
  count: number
  /** Worth of everything returned, GST inside. */
  value: number
  tax: number
  /**
   * Where the value went: cash, upi, card (handed back), account (taken off
   * what customers owe or kept as their credit), exchange (spent on new
   * bills). The parts add up to value.
   */
  byMethod: Record<string, number>
}

/** Returns between two local days (both included). */
export async function returnTotals(ctx: Ctx, from: string, to: string): Promise<ReturnTotals> {
  const range: SqlValue[] = [from, `${to}T99`]
  const row = await ctx.db.get<{ count: number; value: number | null; tax: number | null; due: number | null; exchange: number | null }>(
    'SELECT COUNT(*) AS count, SUM(total_paise) AS value, SUM(tax_paise) AS tax, SUM(due_adjusted_paise) AS due, SUM(exchange_paise) AS exchange FROM sales_returns WHERE deleted_at IS NULL AND return_date >= ? AND return_date < ?',
    range,
  )
  const methods = await ctx.db.all<{ method: string; amount: number }>(
    'SELECT refund_method AS method, SUM(refund_paise) AS amount FROM sales_returns WHERE deleted_at IS NULL AND return_date >= ? AND return_date < ? GROUP BY refund_method',
    range,
  )
  const paise: Record<string, number> = {}
  const add = (method: string, amount: number) => { if (amount !== 0) paise[method] = (paise[method] ?? 0) + amount }
  for (const m of methods) add(m.method, m.amount)
  add('account', row?.due ?? 0)
  add('exchange', row?.exchange ?? 0)
  return { count: row?.count ?? 0, value: fromPaise(row?.value ?? 0), tax: fromPaise(row?.tax ?? 0), byMethod: Object.fromEntries(Object.entries(paise).map(([method, amount]) => [method, fromPaise(amount)])) }
}
