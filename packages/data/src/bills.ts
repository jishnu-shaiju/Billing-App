import { isValidQuantity, roundQty, settleSplitPayment, PAYMENT_METHODS, type PaymentMethod } from '@shop/core/billing'
import { discountNeedsApproval, grossOfLines } from '@shop/core/discountApproval'
import { logActivity } from './activity'
import { nextBillNumber } from './billNumbers'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx } from './context'
import { creditStopReason } from './customerCredit'
import { addLedgerRow, customerBalance } from './customers'
import type { SqlValue } from './driver'
import { applyExchangeCredit, billHasReturns, createExchangeReturn, finishExchange, type RefundMethod, type SalesReturnLineInput } from './returns'
import { customerPoints, postBillPoints, reverseBillPoints } from './offers/loyalty'
import { workOutSale } from './offers/math'
import { saleRules } from './offers/store'
import { findVoucher, putBackVouchers, spendVoucher, voucherProblem } from './offers/vouchers'
import { getSettings } from './settings'
import { addStockMovement } from './stock'
import { fromMilli, fromPaise, toMilli, toPaise } from './units'

/*
 * Bills. A bill is saved in one transaction: the bill, its lines, its
 * payments, the stock that left, what went on the customer's account, the
 * bill number and the activity log. Either all of it is written or none.
 *
 * Every amount is worked out here from the product records and the rules in
 * @shop/core/billing; totals sent by a screen are never trusted. Offers are
 * applied here too, from the offers that are switched on (workOutSale), so
 * every bill gets them and nobody can invent one.
 */

export const GST_RATES = [0, 3, 5, 12, 18, 28]
const MAX_CUSTOM_NAME = 100

export interface BillLineInput {
  /** Null for a one-off item that is not in Products. */
  productId: string | null
  quantity: number
  unitPrice: number
  /** Discount on this line, in rupees. */
  discount?: number
  /** One-off item: its name and GST rate. */
  customName?: string
  gstRate?: number
}

export type BillPaymentMethod = PaymentMethod | 'split' | 'credit'

export interface BillInput {
  lines: BillLineInput[]
  /** Discount on the whole bill, in rupees (on top of line discounts). */
  discount?: number
  customerId?: string | null
  /** 'credit' puts the whole bill on the customer's account. */
  paymentMethod: BillPaymentMethod
  /** Single method: what the customer handed over. Left out, the bill is paid exactly. Less than the total leaves the rest on the customer's account. */
  amountReceived?: number
  /** Split: the amount by each method. */
  payments?: Array<{ method: string; amount: number }>
  /** UPI or card reference, cheque number. */
  reference?: string | null
  notes?: string | null
  /** When the first item went on the bill (for the cashier speed report). */
  startedAt?: string | null
  /** A Manager or Admin who approved a discount, a price or credit over the limit on the spot (from Users.approve). */
  approvedById?: string | null
  /** Loyalty points the customer uses on this bill (whole points). */
  redeemPoints?: number
  /** A gift voucher that pays part or all of the bill: its code and the rupees to take from it (at most what the bill still needs). */
  voucher?: { code: string; amount: number } | null
  /** Items of an earlier bill handed back against this one: their value pays for this bill first. What is left over goes back by refundMethod. */
  exchange?: { invoiceId: string; lines: SalesReturnLineInput[]; reason?: string | null; refundMethod?: RefundMethod; reference?: string | null }
}

export interface BillLine {
  id: string
  lineNo: number
  productId: string | null
  name: string
  /** The product's Malayalam name now, for the receipt. */
  nameMl: string | null
  unit: string | null
  hsn: string | null
  quantity: number
  unitPrice: number
  mrp: number | null
  discount: number
  gstRate: number
  taxable: number
  tax: number
  total: number
  /** The offer this line got (its name as it was then) and what it took off; part of `discount`. */
  offerName: string | null
  offerDiscount: number
}

/** Points on a bill: used (and their worth in rupees), earned, and the customer's points now. */
export interface BillPoints {
  redeemed: number
  discount: number
  earned: number
  balance: number
}

export interface BillPayment {
  method: string
  amount: number
  reference: string | null
  at: string
}

export type BillStatus = 'paid' | 'partial' | 'unpaid' | 'cancelled'

export interface BillSummary {
  id: string
  number: string
  billDate: string
  customerId: string | null
  customerName: string | null
  status: BillStatus
  paymentMethod: string
  total: number
  received: number
  /** What went on the customer's account when the bill was made. */
  credit: number
  userName: string | null
}

export interface Bill extends BillSummary {
  customerPhone: string | null
  tax: number
  discount: number
  roundOff: number
  /** Change handed back, worked out when the bill was saved (not stored; 0 on a bill read back later). */
  change: number
  notes: string | null
  lines: BillLine[]
  payments: BillPayment[]
  /** The "spend and save" offer the bill got; part of `discount`. */
  billOffer: { name: string; discount: number } | null
  /** Null when no points were used or earned. */
  loyalty: BillPoints | null
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')
/** Local date and time without a zone, as the shop's clock showed it: 2026-12-29T10:15:30. */
export function localStamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
export const localDay = (date: Date): string => localStamp(date).slice(0, 10)

/** True for a Manager, an Admin, or someone given "Approve for others". */
export async function isSenior(ctx: Ctx, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const user = await ctx.db.get<{ role: string }>('SELECT role FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL', [userId])
  if (!user) return false
  if (user.role !== 'Cashier') return true
  return !!(await ctx.db.get("SELECT 1 AS yes FROM user_permissions WHERE user_id = ? AND permission = 'approve' AND deleted_at IS NULL", [userId]))
}

export async function openCashSessionId(ctx: Ctx): Promise<string | null> {
  const row = await ctx.db.get<{ id: string }>("SELECT id FROM cash_sessions WHERE device_id = ? AND status = 'open' AND deleted_at IS NULL", [ctx.device.id])
  return row?.id ?? null
}

interface ProductRow {
  id: string; name: string; name_ml: string | null; category_id: string; unit: string; hsn: string | null; selling_price_paise: number; mrp_paise: number | null; purchase_price_paise: number; gst_rate: number; track_stock: number; active: number; stock: number | null
}

const rupees = (paise: number) => `₹${fromPaise(paise).toFixed(2)}`

/** Saves a sale. Returns the bill as saved, with the change to hand back. */
export async function saveBill(ctx: Ctx, actor: Actor, input: BillInput): Promise<Bill> {
  return inTransaction(ctx, async (tx) => {
    if (!Array.isArray(input.lines) || input.lines.length === 0) throw new ShopError('Add at least one item to the bill.')
    const settings = await getSettings(tx)
    const senior = (await isSenior(tx, actor.id)) || (await isSenior(tx, input.approvedById))

    // Lines: checked against the product records.
    const lines: Array<{ product: ProductRow | null; name: string; unit: string | null; hsn: string | null; quantity: number; unitPrice: number; discount: number; gstRate: number; mrp: number | null; cost: number | null }> = []
    for (const line of input.lines) {
      const discount = Number(line.discount ?? 0)
      const unitPrice = Number(line.unitPrice)
      if (!line.productId) {
        const name = String(line.customName ?? '').trim()
        if (!name) throw new ShopError('Give the item a name.')
        if (name.length > MAX_CUSTOM_NAME) throw new ShopError('An item name can have at most {max} characters.', { max: MAX_CUSTOM_NAME })
        if (!isValidQuantity(line.quantity)) throw new ShopError('Enter a quantity for {name}.', { name })
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new ShopError('Enter a price for {name}.', { name })
        const gstRate = Number(line.gstRate ?? 0)
        if (!GST_RATES.includes(gstRate)) throw new ShopError('Choose a GST rate for {name}.', { name })
        if (!Number.isFinite(discount) || discount < 0) throw new ShopError('The discount for {name} is not a valid amount.', { name })
        if (!senior && toPaise(discount) > 0) throw new ShopError("A discount on {name} needs a Manager's approval.", { name })
        lines.push({ product: null, name, unit: null, hsn: null, quantity: roundQty(line.quantity), unitPrice, discount, gstRate, mrp: null, cost: null })
        continue
      }
      const product = await tx.db.get<ProductRow>(
        `SELECT p.id, p.name, p.name_ml, p.category_id, p.unit, p.hsn, p.selling_price_paise, p.mrp_paise, p.purchase_price_paise, p.gst_rate, p.track_stock, p.active, s.total AS stock
         FROM products p LEFT JOIN stock_levels s ON s.product_id = p.id WHERE p.id = ? AND p.deleted_at IS NULL`,
        [line.productId],
      )
      if (!product) throw new ShopError('An item on this bill is no longer in Products. Remove it and add it again.')
      if (product.active !== 1) throw new ShopError('{name} is no longer sold.', { name: product.name })
      if (!isValidQuantity(line.quantity)) throw new ShopError('Enter a quantity for {name}.', { name: product.name })
      if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new ShopError('The price for {name} is not a valid amount.', { name: product.name })
      if (!Number.isFinite(discount) || discount < 0) throw new ShopError('The discount for {name} is not a valid amount.', { name: product.name })
      const pricePaise = toPaise(unitPrice)
      if (product.mrp_paise && product.mrp_paise > 0 && pricePaise > product.mrp_paise) throw new ShopError('The price {price} for {name} is above its MRP {mrp}.', { price: rupees(pricePaise), name: product.name, mrp: rupees(product.mrp_paise) })
      if (!senior) {
        if (pricePaise !== product.selling_price_paise) throw new ShopError("Changing the price of {name} needs a Manager's approval.", { name: product.name })
        if (toPaise(discount) > 0) throw new ShopError("A discount on {name} needs a Manager's approval.", { name: product.name })
      }
      lines.push({ product, name: product.name, unit: product.unit, hsn: product.hsn, quantity: roundQty(line.quantity), unitPrice, discount, gstRate: Number(product.gst_rate) || 0, mrp: product.mrp_paise && product.mrp_paise > 0 ? fromPaise(product.mrp_paise) : null, cost: fromPaise(product.purchase_price_paise) })
    }

    // Stock: the same product may be on several lines.
    if (!settings.sellWhenShort) {
      const wanted = new Map<string, { product: ProductRow; qty: number }>()
      for (const line of lines) {
        if (!line.product || line.product.track_stock !== 1) continue
        const entry = wanted.get(line.product.id) ?? { product: line.product, qty: 0 }
        entry.qty += toMilli(line.quantity)
        wanted.set(line.product.id, entry)
      }
      for (const { product, qty } of wanted.values()) {
        const have = product.stock ?? 0
        if (qty > have) throw new ShopError('Only {have} {unit} of {name} in stock.', { have: fromMilli(Math.max(have, 0)), unit: product.unit, name: product.name })
      }
    }

    const billDiscount = Number(input.discount ?? 0)
    if (!Number.isFinite(billDiscount) || billDiscount < 0) throw new ShopError('The discount is not a valid amount.')
    const itemDiscount = lines.reduce((sum, line) => sum + line.discount, 0)
    if (!senior && discountNeedsApproval(billDiscount + itemDiscount, grossOfLines(lines), settings.discountApprovalPercent)) {
      throw new ShopError("A discount above {percent}% needs a Manager's approval.", { percent: settings.discountApprovalPercent })
    }

    // The customer, if one is named: offers for members and loyalty points need to know.
    const customerId = input.customerId || null
    let customer: { id: string; name: string; phone: string | null; credit_limit_paise: number } | undefined
    if (customerId) {
      customer = await tx.db.get('SELECT id, name, phone, credit_limit_paise FROM customers WHERE id = ? AND deleted_at IS NULL', [customerId])
      if (!customer) throw new ShopError('This customer no longer exists.')
    }

    // Offers and points, worked out from the offers that are switched on. A screen cannot send an offer.
    const now = tx.now()
    const rules = await saleRules(tx)
    const redeemPoints = Number(input.redeemPoints ?? 0)
    if (!Number.isInteger(redeemPoints) || redeemPoints < 0) throw new ShopError('Points to use must be a whole number.')
    const math = workOutSale({
      lines: lines.map((l) => ({ productId: l.product?.id ?? null, categoryId: l.product?.category_id ?? null, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, gstRate: l.gstRate })),
      billDiscount, at: now, member: !!customer, pointsAvailable: customer && redeemPoints > 0 ? await customerPoints(tx, customer.id) : 0, redeemPoints,
    }, rules)
    if (math.problem) throw new ShopError(math.problem.template, math.problem.vars)
    const bill = math.bill
    const totalPaise = toPaise(bill.total)

    // An exchange: the credit note is written first, in this same transaction, and pays for the new bill before any money does.
    const exchanged = input.exchange ? await createExchangeReturn(tx, actor, { invoiceId: input.exchange.invoiceId, lines: input.exchange.lines, reason: input.exchange.reason, approvedById: input.approvedById }) : null
    const exchangePaise = exchanged ? toPaise(applyExchangeCredit(bill.total, exchanged.credit).applied) : 0

    // A gift voucher pays next, at most what is left after the exchange. It is money paid ahead, so the bill's GST does not change.
    let voucherPaise = 0
    let voucherCode: string | null = null
    if (input.voucher) {
      const asked = toPaise(Number(input.voucher.amount))
      if (!Number.isFinite(asked) || asked <= 0) throw new ShopError('Enter the amount to take from the voucher.')
      const voucher = await findVoucher(tx, input.voucher.code)
      if (!voucher) throw new ShopError('No gift voucher has this code.')
      const stopped = voucherProblem(voucher)
      if (stopped) throw stopped
      voucherPaise = Math.min(asked, totalPaise - exchangePaise)
      if (voucherPaise > toPaise(voucher.balance)) throw new ShopError('Voucher {code} has only {balance} left.', { code: voucher.code, balance: rupees(toPaise(voucher.balance)) })
      voucherCode = voucher.code
    }
    const payablePaise = totalPaise - exchangePaise - voucherPaise
    const payable = fromPaise(payablePaise)

    // Payment.
    const method = input.paymentMethod
    if (method !== 'split' && method !== 'credit' && !(PAYMENT_METHODS as readonly string[]).includes(method)) throw new ShopError('Choose how the bill is paid.')
    let kept: Array<{ method: string; amountPaise: number }> = []
    let changePaise = 0
    if (method === 'split') {
      let split
      try { split = settleSplitPayment(input.payments, payable) } catch (error) { throw new ShopError((error as Error).message) }
      kept = split.payments.map((p) => ({ method: p.method, amountPaise: toPaise(p.amount) }))
      changePaise = toPaise(split.change)
    } else if (method !== 'credit') {
      const received = input.amountReceived === undefined || input.amountReceived === null ? payable : Number(input.amountReceived)
      if (!Number.isFinite(received) || received < 0) throw new ShopError('The amount received is not a valid amount.')
      const receivedPaise = toPaise(received)
      if (method !== 'cash' && receivedPaise > payablePaise) throw new ShopError('Only cash can give change. Enter the exact amount.')
      const paid = Math.min(receivedPaise, payablePaise)
      changePaise = receivedPaise - paid
      if (paid > 0) kept = [{ method, amountPaise: paid }]
    }
    const moneyPaise = kept.reduce((sum, p) => sum + p.amountPaise, 0)
    if (voucherPaise > 0) kept.push({ method: 'voucher', amountPaise: voucherPaise })
    if (exchangePaise > 0) kept.push({ method: 'exchange', amountPaise: exchangePaise })
    const receivedPaise = kept.reduce((sum, p) => sum + p.amountPaise, 0)
    const duePaise = Math.max(totalPaise - receivedPaise, 0)

    // Money left unpaid must be charged to a customer.
    if (duePaise > 0) {
      if (!customer) throw new ShopError('A sale without a customer must be paid in full. Choose a customer to leave an amount unpaid.')
      const after = toPaise(await customerBalance(tx, customer.id)) + duePaise
      if (customer.credit_limit_paise > 0 && after > customer.credit_limit_paise && !senior) {
        throw new ShopError('{name} would owe {after}, above the credit limit of {limit}. A Manager must approve.', { name: customer.name, after: rupees(after), limit: rupees(customer.credit_limit_paise) })
      }
      // The shop's own rule (off until set under Money to collect): no more credit while an old bill is long overdue.
      if (!senior && (await creditStopReason(tx, customer.id))) throw new ShopError('{name} has an old bill that is long overdue. A Manager must approve more credit.', { name: customer.name })
    }

    const sessionId = await openCashSessionId(tx)
    const number = await nextBillNumber(tx, 'invoice', settings.invoicePrefix, now)
    const status: BillStatus = duePaise === 0 ? 'paid' : receivedPaise > 0 ? 'partial' : 'unpaid'
    // A bill the voucher paid alone is a voucher bill, whatever button was pressed.
    const storedMethod = method === 'credit' || (method !== 'split' && receivedPaise === 0 && duePaise > 0) ? 'credit' : voucherPaise > 0 && moneyPaise === 0 && duePaise === 0 ? 'voucher' : method
    const invoiceId = await insertRow(tx, 'invoices', {
      number, bill_date: localStamp(now), customer_id: customerId, status, payment_method: storedMethod,
      total_paise: totalPaise, tax_paise: toPaise(bill.tax), discount_paise: toPaise(bill.discount), round_off_paise: toPaise(bill.roundOff), received_paise: receivedPaise, credit_paise: duePaise,
      loyalty_redeemed: math.loyaltyRedeemed, loyalty_discount_paise: toPaise(math.loyaltyDiscount), loyalty_earned: math.loyaltyEarned,
      bill_offer_id: math.billOffer?.offerId ?? null, bill_offer_name: math.billOffer?.name ?? null, bill_offer_discount_paise: toPaise(math.billOffer?.discount ?? 0),
      notes: text(input.notes), user_id: actor.id, user_name: actor.name, cash_session_id: sessionId, started_at: text(input.startedAt),
    })

    const savedLines: BillLine[] = []
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const result = bill.lines[i]
      // Never more than the line's whole discount (a typed-in discount and an offer together cannot go past the line's worth).
      const offer = math.lineOffers[i] ? { ...math.lineOffers[i]!, discount: Math.min(math.lineOffers[i]!.discount, result.discount) } : null
      const id = await insertRow(tx, 'invoice_items', {
        invoice_id: invoiceId, line_no: i + 1, product_id: line.product?.id ?? null, name: line.name, unit: line.unit, hsn: line.hsn, qty_m: toMilli(result.quantity), unit_price_paise: toPaise(result.unitPrice),
        mrp_paise: line.mrp === null ? null : toPaise(line.mrp), cost_paise: line.cost === null ? null : toPaise(line.cost), discount_paise: toPaise(result.discount), gst_rate: line.gstRate,
        taxable_paise: toPaise(result.taxable), tax_paise: toPaise(result.tax), total_paise: toPaise(result.total),
        offer_id: offer?.offerId ?? null, offer_name: offer?.name ?? null, offer_discount_paise: toPaise(offer?.discount ?? 0), offer_units_m: toMilli(offer?.units ?? 0),
      })
      if (line.product && line.product.track_stock === 1) {
        await addStockMovement(tx, actor, { productId: line.product.id, quantity: -result.quantity, kind: 'sale', refTable: 'invoices', refId: invoiceId, unitCost: line.cost })
      }
      savedLines.push({ id, lineNo: i + 1, productId: line.product?.id ?? null, name: line.name, nameMl: line.product?.name_ml ?? null, unit: line.unit, hsn: line.hsn, quantity: result.quantity, unitPrice: result.unitPrice, mrp: line.mrp, discount: result.discount, gstRate: line.gstRate, taxable: result.taxable, tax: result.tax, total: result.total, offerName: offer?.name ?? null, offerDiscount: offer?.discount ?? 0 })
    }

    const at = now.toISOString()
    const reference = text(input.reference)
    const referenceOf = (paidBy: string) => (paidBy === 'cash' ? null : paidBy === 'exchange' ? exchanged?.number ?? null : paidBy === 'voucher' ? voucherCode : reference)
    for (const payment of kept) {
      await insertRow(tx, 'invoice_payments', { invoice_id: invoiceId, method: payment.method, amount_paise: payment.amountPaise, reference: referenceOf(payment.method), cash_session_id: sessionId, at })
    }
    // Ties the credit note to this bill and hands back whatever the new bill did not use up.
    if (exchanged && input.exchange) await finishExchange(tx, actor, { returnId: exchanged.returnId, invoiceId, billTotal: bill.total, refundMethod: input.exchange.refundMethod, reference: input.exchange.reference ?? undefined })
    if (duePaise > 0 && customer) {
      await addLedgerRow(tx, actor, { customerId: customer.id, amount: fromPaise(duePaise), kind: 'credit_sale', invoiceId, cashSessionId: sessionId })
    }
    // The voucher's balance is read again and the money taken in this same transaction, so it cannot be spent twice.
    if (voucherPaise > 0 && voucherCode) await spendVoucher(tx, actor, { code: voucherCode, amount: fromPaise(voucherPaise), invoiceId })
    await postBillPoints(tx, actor, { invoiceId, customerId, redeemed: math.loyaltyRedeemed, earned: math.loyaltyEarned })
    const loyalty: BillPoints | null = customer && (math.loyaltyRedeemed > 0 || math.loyaltyEarned > 0)
      ? { redeemed: math.loyaltyRedeemed, discount: math.loyaltyDiscount, earned: math.loyaltyEarned, balance: await customerPoints(tx, customer.id) }
      : null

    // Offers are the shop's own rule, so a bill with only offers on it is an ordinary bill; a typed-in discount is not.
    const special = toPaise(math.typedDiscount) > 0 || lines.some((l) => l.product && toPaise(l.unitPrice) !== l.product.selling_price_paise) || lines.some((l) => !l.product)
    await logActivity(tx, actor, 'bill:save', {
      id: invoiceId, number, total: bill.total, discount: bill.discount, customerId, method: storedMethod, credit: fromPaise(duePaise), approvedById: input.approvedById ?? null,
      ...(math.offerSavings > 0 ? { offers: math.offerSavings } : {}), ...(loyalty ? { pointsUsed: loyalty.redeemed, pointsEarned: loyalty.earned } : {}), ...(voucherCode ? { voucher: voucherCode, voucherPaid: fromPaise(voucherPaise) } : {}),
      ...(special ? { lines: lines.map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: l.unitPrice, listPrice: l.product ? fromPaise(l.product.selling_price_paise) : null, discount: l.discount })) } : {}),
    }, special)

    return {
      id: invoiceId, number, billDate: localStamp(now), customerId, customerName: customer?.name ?? null, customerPhone: customer?.phone ?? null, status, paymentMethod: storedMethod,
      total: bill.total, received: fromPaise(receivedPaise), credit: fromPaise(duePaise), userName: actor.name, tax: bill.tax, discount: bill.discount, roundOff: bill.roundOff, change: fromPaise(changePaise),
      notes: text(input.notes), lines: savedLines, payments: kept.map((p) => ({ method: p.method, amount: fromPaise(p.amountPaise), reference: referenceOf(p.method), at })),
      billOffer: math.billOffer ? { name: math.billOffer.name, discount: math.billOffer.discount } : null, loyalty,
    }
  })
}

/**
 * Cancels a bill made by mistake. Nothing is removed: the bill stays with the
 * status "cancelled", its stock comes back as new movements, what it put on
 * the customer's account is taken off, and the money is handed back (minus
 * payment rows, in today's register day).
 */
export async function cancelBill(ctx: Ctx, actor: Actor, invoiceId: string, reason: string, approvedById?: string | null): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const bill = await getBill(tx, invoiceId)
    if (!bill) throw new ShopError('This bill no longer exists.')
    if (bill.status === 'cancelled') throw new ShopError('This bill is already cancelled.')
    if (!text(reason)) throw new ShopError('Write the reason.')
    // After a return the bill's money and stock have already partly gone back; cancelling on top would hand them back twice.
    if (await billHasReturns(tx, invoiceId)) throw new ShopError('Items of this bill were already returned. It cannot be cancelled; take the rest back as a return.')
    if (bill.payments.some((payment) => payment.method === 'exchange')) throw new ShopError('This bill was paid by an exchange. It cannot be cancelled; take the items back as a return.')
    if (!(await isSenior(tx, actor.id)) && !(await isSenior(tx, approvedById))) throw new ShopError("Cancelling a bill needs a Manager's approval.")
    const sessionId = await openCashSessionId(tx)
    const at = tx.now().toISOString()
    const moved = await tx.db.all<{ product_id: string; qty_m: number; unit_cost_paise: number | null }>("SELECT product_id, qty_m, unit_cost_paise FROM stock_movements WHERE ref_table = 'invoices' AND ref_id = ? AND kind = 'sale' AND deleted_at IS NULL", [invoiceId])
    for (const row of moved) {
      await addStockMovement(tx, actor, { productId: row.product_id, quantity: -fromMilli(row.qty_m), kind: 'cancel', reason, refTable: 'invoices', refId: invoiceId, unitCost: row.unit_cost_paise === null ? null : fromPaise(row.unit_cost_paise) })
    }
    for (const payment of bill.payments) {
      await insertRow(tx, 'invoice_payments', { invoice_id: invoiceId, method: payment.method, amount_paise: -toPaise(payment.amount), reference: 'cancelled', cash_session_id: sessionId, at })
    }
    if (bill.customerId && toPaise(bill.credit) > 0) {
      await addLedgerRow(tx, actor, { customerId: bill.customerId, amount: -bill.credit, kind: 'cancel', invoiceId, note: reason })
    }
    // Money taken from gift vouchers goes back onto them; points used come back and points earned are taken back.
    const voucherBack = await putBackVouchers(tx, actor, invoiceId)
    const pointsChange = await reverseBillPoints(tx, actor, invoiceId, reason.trim())
    await updateRow(tx, 'invoices', invoiceId, { status: 'cancelled', notes: [bill.notes, `Cancelled: ${reason.trim()}`].filter(Boolean).join('\n') })
    await logActivity(tx, actor, 'bill:cancel', { id: invoiceId, number: bill.number, total: bill.total, reason: reason.trim(), approvedById: approvedById ?? null, ...(voucherBack > 0 ? { voucherBack } : {}), ...(pointsChange !== 0 ? { pointsChange } : {}) }, true)
  })
}

interface SummaryRow {
  id: string; number: string; bill_date: string; customer_id: string | null; customer_name: string | null; status: string; payment_method: string; total_paise: number; received_paise: number; credit_paise: number; user_name: string | null
}
const SUMMARY = `SELECT i.id, i.number, i.bill_date, i.customer_id, c.name AS customer_name, i.status, i.payment_method, i.total_paise, i.received_paise, i.credit_paise, i.user_name
  FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id`
const toSummary = (r: SummaryRow): BillSummary => ({
  id: r.id, number: r.number, billDate: r.bill_date, customerId: r.customer_id, customerName: r.customer_name, status: r.status as BillStatus, paymentMethod: r.payment_method,
  total: fromPaise(r.total_paise), received: fromPaise(r.received_paise), credit: fromPaise(r.credit_paise), userName: r.user_name,
})

export async function getBill(ctx: Ctx, id: string): Promise<Bill | null> {
  const row = await ctx.db.get<SummaryRow & { customer_phone: string | null; tax_paise: number; discount_paise: number; round_off_paise: number; notes: string | null; loyalty_redeemed: number; loyalty_discount_paise: number; loyalty_earned: number; bill_offer_name: string | null; bill_offer_discount_paise: number }>(
    `SELECT i.id, i.number, i.bill_date, i.customer_id, c.name AS customer_name, c.phone AS customer_phone, i.status, i.payment_method, i.total_paise, i.received_paise, i.credit_paise, i.user_name, i.tax_paise, i.discount_paise, i.round_off_paise, i.notes,
            i.loyalty_redeemed, i.loyalty_discount_paise, i.loyalty_earned, i.bill_offer_name, i.bill_offer_discount_paise
     FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id WHERE i.id = ? AND i.deleted_at IS NULL`,
    [id],
  )
  if (!row) return null
  const lines = await ctx.db.all<{ id: string; line_no: number; product_id: string | null; name: string; name_ml: string | null; unit: string | null; hsn: string | null; qty_m: number; unit_price_paise: number; mrp_paise: number | null; discount_paise: number; gst_rate: number; taxable_paise: number; tax_paise: number; total_paise: number; offer_name: string | null; offer_discount_paise: number }>(
    'SELECT l.id, l.line_no, l.product_id, l.name, p.name_ml, l.unit, l.hsn, l.qty_m, l.unit_price_paise, l.mrp_paise, l.discount_paise, l.gst_rate, l.taxable_paise, l.tax_paise, l.total_paise, l.offer_name, l.offer_discount_paise FROM invoice_items l LEFT JOIN products p ON p.id = l.product_id WHERE l.invoice_id = ? AND l.deleted_at IS NULL ORDER BY l.line_no',
    [id],
  )
  // A cancelled bill has a minus row for every payment; show the payments as they were made.
  const payments = await ctx.db.all<{ method: string; amount_paise: number; reference: string | null; at: string }>(
    'SELECT method, amount_paise, reference, at FROM invoice_payments WHERE invoice_id = ? AND amount_paise > 0 AND deleted_at IS NULL ORDER BY at, id',
    [id],
  )
  return {
    ...toSummary(row), customerPhone: row.customer_phone, tax: fromPaise(row.tax_paise), discount: fromPaise(row.discount_paise), roundOff: fromPaise(row.round_off_paise), change: 0, notes: row.notes,
    lines: lines.map((l) => ({ id: l.id, lineNo: l.line_no, productId: l.product_id, name: l.name, nameMl: l.name_ml, unit: l.unit, hsn: l.hsn, quantity: fromMilli(l.qty_m), unitPrice: fromPaise(l.unit_price_paise), mrp: l.mrp_paise === null ? null : fromPaise(l.mrp_paise), discount: fromPaise(l.discount_paise), gstRate: l.gst_rate, taxable: fromPaise(l.taxable_paise), tax: fromPaise(l.tax_paise), total: fromPaise(l.total_paise), offerName: l.offer_name, offerDiscount: fromPaise(l.offer_discount_paise) })),
    payments: payments.map((p) => ({ method: p.method, amount: fromPaise(p.amount_paise), reference: p.reference, at: p.at })),
    billOffer: row.bill_offer_name && row.bill_offer_discount_paise > 0 ? { name: row.bill_offer_name, discount: fromPaise(row.bill_offer_discount_paise) } : null,
    loyalty: row.customer_id && (row.loyalty_redeemed > 0 || row.loyalty_earned > 0)
      ? { redeemed: row.loyalty_redeemed, discount: fromPaise(row.loyalty_discount_paise), earned: row.loyalty_earned, balance: await customerPoints(ctx, row.customer_id) }
      : null,
  }
}

export interface BillQuery {
  /** Local days, YYYY-MM-DD, both included. */
  from?: string
  to?: string
  customerId?: string
  /** A bill number or its last digits. */
  number?: string
  status?: BillStatus
  limit?: number
  offset?: number
}

/** Bills, newest first. */
export async function listBills(ctx: Ctx, query: BillQuery = {}): Promise<BillSummary[]> {
  const where = ['i.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (query.from) { where.push('i.bill_date >= ?'); params.push(query.from) }
  if (query.to) { where.push('i.bill_date < ?'); params.push(`${query.to}T99`) }
  if (query.customerId) { where.push('i.customer_id = ?'); params.push(query.customerId) }
  if (query.status) { where.push('i.status = ?'); params.push(query.status) }
  const number = String(query.number ?? '').trim().toUpperCase()
  if (number) {
    if (/^\d{1,5}$/.test(number)) { where.push('i.number LIKE ?'); params.push(`%-${number.padStart(5, '0')}`) }
    else { where.push('i.number = ?'); params.push(number) }
  }
  params.push(Math.min(Math.max(query.limit ?? 50, 1), 500), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<SummaryRow>(`${SUMMARY} WHERE ${where.join(' AND ')} ORDER BY i.bill_date DESC, i.id DESC LIMIT ? OFFSET ?`, params)
  return rows.map(toSummary)
}

export interface SalesTotals {
  bills: number
  total: number
  tax: number
  discount: number
  /** Went on customers' accounts. */
  credit: number
  cancelled: number
  /** Money taken by method (cancelled bills' money handed back is taken off). */
  byMethod: Record<string, number>
}

/** Sales between two local days (both included). Cancelled bills are counted apart. */
export async function salesTotals(ctx: Ctx, from: string, to: string): Promise<SalesTotals> {
  const range: SqlValue[] = [from, `${to}T99`]
  const row = await ctx.db.get<{ bills: number; total: number | null; tax: number | null; discount: number | null; credit: number | null; cancelled: number | null }>(
    `SELECT SUM(CASE WHEN status <> 'cancelled' THEN 1 ELSE 0 END) AS bills, SUM(CASE WHEN status <> 'cancelled' THEN total_paise ELSE 0 END) AS total, SUM(CASE WHEN status <> 'cancelled' THEN tax_paise ELSE 0 END) AS tax,
            SUM(CASE WHEN status <> 'cancelled' THEN discount_paise ELSE 0 END) AS discount, SUM(CASE WHEN status <> 'cancelled' THEN credit_paise ELSE 0 END) AS credit, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
     FROM invoices WHERE deleted_at IS NULL AND bill_date >= ? AND bill_date < ?`,
    range,
  )
  const methods = await ctx.db.all<{ method: string; amount: number }>(
    `SELECT p.method, SUM(p.amount_paise) AS amount FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
     WHERE i.deleted_at IS NULL AND p.deleted_at IS NULL AND i.bill_date >= ? AND i.bill_date < ? GROUP BY p.method`,
    range,
  )
  return {
    bills: row?.bills ?? 0, total: fromPaise(row?.total ?? 0), tax: fromPaise(row?.tax ?? 0), discount: fromPaise(row?.discount ?? 0), credit: fromPaise(row?.credit ?? 0), cancelled: row?.cancelled ?? 0,
    byMethod: Object.fromEntries(methods.filter((m) => m.amount !== 0).map((m) => [m.method, fromPaise(m.amount)])),
  }
}
