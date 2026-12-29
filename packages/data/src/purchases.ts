import { isValidQuantity, roundQty } from '@shop/core/billing'
import { logActivity } from './activity'
import { nextBillNumber } from './billNumbers'
import { GST_RATES, isSenior, localDay } from './bills'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx } from './context'
import type { SqlValue } from './driver'
import { addStockMovement } from './stock'
import { addBatch, removeBatchesOf } from './stockTasks/expiry'
import { addSupplierLedgerRow, addSupplierMoney, isSupplierPaymentMethod, supplierBalance } from './suppliers'
import { fromMilli, fromPaise, toMilli, toPaise } from './units'

/*
 * Purchases: goods received with the supplier's bill, and goods sent back.
 * A purchase is saved in one transaction: the purchase, its lines, the stock
 * that came in, the new cost (and price) on each product, what went on the
 * supplier's account, what was paid now, and the activity log.
 *
 * The cost typed on a line is for one unit BEFORE GST, as in the old
 * application: a line comes to quantity × cost, plus GST on top at the line's
 * rate. That cost is what becomes the product's purchase price. (Selling
 * prices are the other way round: they include GST.)
 */

export const MAX_PURCHASE_LINES = 300
export const SUPPLIER_RETURN_REASONS = ['Damaged', 'Expired', 'Wrong item', 'Too many sent', 'Poor quality', 'Other'] as const
export const SUPPLIER_REFUND_METHODS = ['cash', 'upi', 'bank', 'cheque'] as const
export const MAX_SUPPLIER_RETURN_LINES = 200

export interface PurchaseLineInput {
  productId: string
  quantity: number
  /** Cost of one unit before GST. */
  cost: number
  /** Left out, the product's own GST rate. */
  gstRate?: number
  /** A new selling price (with GST) to put on the product. */
  sellingPrice?: number | null
  /** A new MRP to put on the product. */
  mrp?: number | null
  batchNo?: string | null
  /** YYYY-MM-DD */
  expiryDate?: string | null
}

export interface PurchaseInput {
  supplierId: string
  /** The number on the supplier's own bill. The same number cannot be saved twice for one supplier. */
  billNumber?: string | null
  /** The date on the supplier's bill, YYYY-MM-DD. */
  billDate?: string | null
  /** The day the goods came, YYYY-MM-DD. Left out, today. */
  receivedDate?: string | null
  lines: PurchaseLineInput[]
  /** Rupees the supplier took off the whole bill, after GST. It does not change the cost of the items. */
  discount?: number
  /** Paid to the supplier now; the rest goes on the supplier's account. */
  amountPaid?: number
  /** How it was paid: one of SUPPLIER_PAYMENT_METHODS. Needed when something is paid now. */
  paymentMethod?: string | null
  /** UPI or bank reference, cheque number. */
  reference?: string | null
  notes?: string | null
}

export interface PurchaseLine {
  id: string
  lineNo: number
  productId: string
  name: string
  unit: string | null
  hsn: string | null
  quantity: number
  /** Cost of one unit before GST. */
  cost: number
  gstRate: number
  taxable: number
  tax: number
  total: number
  /** The MRP and selling price this purchase put on the product, when it did. */
  mrp: number | null
  sellingPrice: number | null
  batchNo: string | null
  expiryDate: string | null
}

export type PurchaseStatus = 'saved' | 'cancelled'

export interface PurchaseSummary {
  id: string
  supplierId: string
  supplierName: string
  billNumber: string | null
  billDate: string | null
  receivedDate: string
  total: number
  paidNow: number
  paymentMethod: string | null
  status: PurchaseStatus
  userName: string | null
  at: string
  /** Value of the goods of this purchase that went back to the supplier. */
  returned: number
}

export interface Purchase extends PurchaseSummary {
  /** Before GST. */
  taxable: number
  tax: number
  discount: number
  notes: string | null
  cancelReason: string | null
  lines: PurchaseLine[]
}

const isDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00`))
const money = (paise: number) => fromPaise(paise).toFixed(2)

/** The money of one line: quantity × cost before GST, the GST on it, and the two together, in paise. */
function lineMoney(qtyM: number, costPaise: number, gstRate: number): { taxable: number; tax: number; total: number } {
  const taxable = Math.round((qtyM * costPaise) / 1000)
  const tax = Math.round((taxable * gstRate) / 100)
  return { taxable, tax, total: taxable + tax }
}

/** The money of one purchase line in rupees, for a screen to show before saving: the cost is before GST and the GST comes on top. */
export function purchaseLineMoney(quantity: number, cost: number, gstRate: number): { taxable: number; tax: number; total: number } {
  const m = lineMoney(toMilli(quantity), toPaise(cost), gstRate)
  return { taxable: fromPaise(m.taxable), tax: fromPaise(m.tax), total: fromPaise(m.total) }
}

interface ProductRow { id: string; name: string; unit: string; hsn: string | null; purchase_price_paise: number; selling_price_paise: number; mrp_paise: number | null; gst_rate: number; track_stock: number; supplier_id: string | null; stock: number | null }
const PRODUCT = `SELECT p.id, p.name, p.unit, p.hsn, p.purchase_price_paise, p.selling_price_paise, p.mrp_paise, p.gst_rate, p.track_stock, p.supplier_id, s.total AS stock
  FROM products p LEFT JOIN stock_levels s ON s.product_id = p.id WHERE p.id = ? AND p.deleted_at IS NULL`

/** Saves goods received. Returns the purchase as saved. */
export async function savePurchase(ctx: Ctx, actor: Actor, input: PurchaseInput): Promise<Purchase> {
  return inTransaction(ctx, async (tx) => {
    const supplier = await tx.db.get<{ id: string; name: string }>('SELECT id, name FROM suppliers WHERE id = ? AND deleted_at IS NULL', [input.supplierId ?? ''])
    if (!supplier) throw new ShopError('Choose the supplier.')
    if (!Array.isArray(input.lines) || input.lines.length === 0) throw new ShopError('Add at least one item to the purchase.')
    if (input.lines.length > MAX_PURCHASE_LINES) throw new ShopError('A purchase can have at most {max} items.', { max: MAX_PURCHASE_LINES })

    const today = localDay(tx.now())
    const receivedDate = text(input.receivedDate) ?? today
    if (!isDay(receivedDate)) throw new ShopError('The date the goods came is not a valid date.')
    if (receivedDate > today) throw new ShopError('The date the goods came cannot be after today.')
    const billDate = text(input.billDate)
    if (billDate && !isDay(billDate)) throw new ShopError("The date on the supplier's bill is not a valid date.")
    const billNumber = text(input.billNumber)
    if (billNumber) {
      const same = await tx.db.get<{ received_date: string }>("SELECT received_date FROM purchases WHERE supplier_id = ? AND supplier_bill_no = ? AND status <> 'cancelled' AND deleted_at IS NULL", [supplier.id, billNumber])
      if (same) throw new ShopError('Bill {number} of {name} is already saved (goods received on {date}).', { number: billNumber, name: supplier.name, date: same.received_date })
    }

    // Lines: checked against the product records.
    const lines: Array<{ product: ProductRow; qtyM: number; costPaise: number; gstRate: number; money: ReturnType<typeof lineMoney>; mrpPaise: number | null; sellingPaise: number | null; batchNo: string | null; expiryDate: string | null }> = []
    for (const line of input.lines) {
      const product = await tx.db.get<ProductRow>(PRODUCT, [line.productId ?? ''])
      if (!product) throw new ShopError('An item on this purchase is no longer in Products. Remove it and add it again.')
      const name = product.name
      if (!isValidQuantity(line.quantity)) throw new ShopError('Enter a quantity for {name}.', { name })
      const cost = Number(line.cost)
      if (!Number.isFinite(cost) || cost < 0) throw new ShopError('Enter what {name} cost.', { name })
      const gstRate = line.gstRate === undefined || line.gstRate === null ? Number(product.gst_rate) || 0 : Number(line.gstRate)
      if (!GST_RATES.includes(gstRate)) throw new ShopError('Choose a GST rate for {name}.', { name })
      const given = (value: number | null | undefined) => value !== null && value !== undefined
      const mrp = given(line.mrp) ? Number(line.mrp) : null
      const selling = given(line.sellingPrice) ? Number(line.sellingPrice) : null
      if (mrp !== null && (!Number.isFinite(mrp) || mrp <= 0)) throw new ShopError('The MRP of {name} is not a valid amount.', { name })
      if (selling !== null && (!Number.isFinite(selling) || selling <= 0)) throw new ShopError('The selling price of {name} is not a valid amount.', { name })
      const mrpAfter = mrp !== null ? toPaise(mrp) : product.mrp_paise
      const sellingAfter = selling !== null ? toPaise(selling) : product.selling_price_paise
      if ((mrp !== null || selling !== null) && mrpAfter && mrpAfter > 0 && sellingAfter > mrpAfter) throw new ShopError('The selling price of {name} cannot be above its MRP.', { name })
      const expiryDate = text(line.expiryDate)
      if (expiryDate && !isDay(expiryDate)) throw new ShopError('The expiry date of {name} is not a valid date.', { name })
      const qtyM = toMilli(roundQty(line.quantity))
      const costPaise = toPaise(cost)
      lines.push({ product, qtyM, costPaise, gstRate, money: lineMoney(qtyM, costPaise, gstRate), mrpPaise: mrp === null ? null : toPaise(mrp), sellingPaise: selling === null ? null : toPaise(selling), batchNo: text(line.batchNo), expiryDate })
    }

    const taxable = lines.reduce((sum, l) => sum + l.money.taxable, 0)
    const tax = lines.reduce((sum, l) => sum + l.money.tax, 0)
    const discount = toPaise(Number(input.discount ?? 0))
    if (!Number.isFinite(discount) || discount < 0) throw new ShopError('The discount is not a valid amount.')
    if (discount > taxable + tax) throw new ShopError('The discount is more than the bill.')
    const total = taxable + tax - discount
    const paid = toPaise(Number(input.amountPaid ?? 0))
    if (!Number.isFinite(paid) || paid < 0) throw new ShopError('The amount paid is not a valid amount.')
    if (paid > total) throw new ShopError('The amount paid (₹{paid}) is more than the bill (₹{total}).', { paid: money(paid), total: money(total) })
    if (paid > 0 && !isSupplierPaymentMethod(input.paymentMethod)) throw new ShopError('Choose how it was paid.')
    const method = paid > 0 ? (input.paymentMethod as string) : null

    const at = tx.now().toISOString()
    const id = await insertRow(tx, 'purchases', {
      supplier_id: supplier.id, supplier_bill_no: billNumber, supplier_bill_date: billDate, received_date: receivedDate, taxable_paise: taxable, tax_paise: tax, discount_paise: discount, total_paise: total,
      paid_now_paise: paid, payment_method: method, notes: text(input.notes), user_id: actor.id, user_name: actor.name, status: 'saved', at,
    })

    const priceChanges: Array<{ productId: string; name: string; what: 'cost' | 'selling' | 'mrp'; from: number | null; to: number }> = []
    // The same product may be on two lines (two batches): the later line's prices are the ones that stay.
    const latest = new Map<string, { cost: number; selling: number; mrp: number | null; supplierId: string | null }>()
    let lineNo = 0
    for (const line of lines) {
      lineNo += 1
      const { product } = line
      await insertRow(tx, 'purchase_items', {
        purchase_id: id, line_no: lineNo, product_id: product.id, name: product.name, unit: product.unit, hsn: product.hsn, qty_m: line.qtyM, cost_paise: line.costPaise, gst_rate: line.gstRate,
        taxable_paise: line.money.taxable, tax_paise: line.money.tax, total_paise: line.money.total, mrp_paise: line.mrpPaise, selling_price_paise: line.sellingPaise, batch_no: line.batchNo, expiry_date: line.expiryDate,
      })
      if (product.track_stock === 1) {
        await addStockMovement(tx, actor, { productId: product.id, quantity: fromMilli(line.qtyM), kind: 'purchase', refTable: 'purchases', refId: id, unitCost: fromPaise(line.costPaise), note: line.batchNo ? `Batch ${line.batchNo}` : null })        // A batch number or an expiry date on the line is kept for the expiry warnings. It moves no stock.
        if (line.batchNo || line.expiryDate) await addBatch(tx, actor, { productId: product.id, batchNo: line.batchNo, expiryDate: line.expiryDate, quantity: fromMilli(line.qtyM), receivedDate, unitCost: fromPaise(line.costPaise), refTable: 'purchases', refId: id })
      }
      const now = latest.get(product.id) ?? { cost: product.purchase_price_paise, selling: product.selling_price_paise, mrp: product.mrp_paise, supplierId: product.supplier_id }
      const changes: Record<string, SqlValue> = {}
      // Goods that came free (cost 0) do not wipe out what the product normally costs.
      if (line.costPaise > 0 && line.costPaise !== now.cost) {
        priceChanges.push({ productId: product.id, name: product.name, what: 'cost', from: fromPaise(now.cost), to: fromPaise(line.costPaise) })
        changes.purchase_price_paise = now.cost = line.costPaise
      }
      if (line.mrpPaise !== null && line.mrpPaise !== now.mrp) {
        priceChanges.push({ productId: product.id, name: product.name, what: 'mrp', from: now.mrp === null ? null : fromPaise(now.mrp), to: fromPaise(line.mrpPaise) })
        changes.mrp_paise = now.mrp = line.mrpPaise
      }
      if (line.sellingPaise !== null && line.sellingPaise !== now.selling) {
        priceChanges.push({ productId: product.id, name: product.name, what: 'selling', from: fromPaise(now.selling), to: fromPaise(line.sellingPaise) })
        await logActivity(tx, actor, 'products:setPrice', { id: product.id, name: product.name, from: fromPaise(now.selling), to: fromPaise(line.sellingPaise), purchaseId: id }, true)
        changes.selling_price_paise = now.selling = line.sellingPaise
      }
      // A product that had no supplier gets this one, so the reorder list knows where it comes from.
      if (!now.supplierId) changes.supplier_id = now.supplierId = supplier.id
      latest.set(product.id, now)
      if (Object.keys(changes).length > 0) await updateRow(tx, 'products', product.id, changes)
    }

    if (total > 0) await addSupplierLedgerRow(tx, actor, { supplierId: supplier.id, amount: fromPaise(total), kind: 'purchase', purchaseId: id, reference: billNumber })
    if (paid > 0) await addSupplierMoney(tx, actor, { supplierId: supplier.id, amount: fromPaise(paid), method: method as string, purchaseId: id, reference: text(input.reference) ?? billNumber })

    await logActivity(tx, actor, 'purchase:save', { id, supplierId: supplier.id, supplier: supplier.name, billNumber, total: fromPaise(total), paid: fromPaise(paid), method, items: lines.length, priceChanges }, true)
    return (await getPurchase(tx, id)) as Purchase
  })
}

/**
 * Takes back a purchase entered by mistake (Manager or Admin). Nothing is
 * removed: the stock goes out again, the supplier's account gets the opposite
 * rows, and the purchase is marked cancelled. The products keep the cost and
 * prices the purchase gave them; correct those in Products when needed.
 */
export async function cancelPurchase(ctx: Ctx, actor: Actor, purchaseId: string, reason: string, approvedById?: string | null): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const purchase = await getPurchase(tx, purchaseId)
    if (!purchase) throw new ShopError('This purchase no longer exists.')
    if (purchase.status === 'cancelled') throw new ShopError('This purchase is already cancelled.')
    if (!text(reason)) throw new ShopError('Write the reason.')
    if (!(await isSenior(tx, actor.id)) && !(await isSenior(tx, approvedById))) throw new ShopError('Only a Manager or the owner can cancel a purchase.')
    // The debit note names this purchase, so the purchase stays while the note does.
    if (await tx.db.get("SELECT 1 AS yes FROM supplier_returns WHERE purchase_id = ? AND status <> 'cancelled' AND deleted_at IS NULL", [purchaseId])) throw new ShopError('Goods from this purchase were returned to the supplier. Cancel that return first.')
    const note = `Cancelled: ${reason.trim()}`
    const moved = await tx.db.all<{ product_id: string; qty_m: number; unit_cost_paise: number | null }>("SELECT product_id, qty_m, unit_cost_paise FROM stock_movements WHERE ref_table = 'purchases' AND ref_id = ? AND kind = 'purchase' AND deleted_at IS NULL", [purchaseId])
    for (const row of moved) {
      await addStockMovement(tx, actor, { productId: row.product_id, quantity: -fromMilli(row.qty_m), kind: 'cancel', reason, refTable: 'purchases', refId: purchaseId, unitCost: row.unit_cost_paise === null ? null : fromPaise(row.unit_cost_paise) })
    }
    if (toPaise(purchase.total) > 0) await addSupplierLedgerRow(tx, actor, { supplierId: purchase.supplierId, amount: -purchase.total, kind: 'purchase', purchaseId, reference: purchase.billNumber, note })
    const payments = await tx.db.all<{ id: string; amount_paise: number; method: string; reference: string | null }>('SELECT id, amount_paise, method, reference FROM supplier_payments WHERE purchase_id = ? AND reverses_id IS NULL AND amount_paise > 0 AND deleted_at IS NULL', [purchaseId])
    for (const payment of payments) {
      await addSupplierMoney(tx, actor, { supplierId: purchase.supplierId, amount: -fromPaise(payment.amount_paise), method: payment.method, purchaseId, reference: payment.reference, note, reversesId: payment.id })
    }
    await removeBatchesOf(tx, 'purchases', purchaseId)
    await updateRow(tx, 'purchases', purchaseId, { status: 'cancelled', cancelled_at: tx.now().toISOString(), cancel_reason: reason.trim() })
    await logActivity(tx, actor, 'purchase:cancel', { id: purchaseId, supplierId: purchase.supplierId, supplier: purchase.supplierName, billNumber: purchase.billNumber, total: purchase.total, reason: reason.trim(), approvedById: approvedById ?? null }, true)
  })
}

interface SummaryRow {
  id: string; supplier_id: string; supplier_name: string; supplier_bill_no: string | null; supplier_bill_date: string | null; received_date: string; total_paise: number; paid_now_paise: number; payment_method: string | null
  status: string; user_name: string | null; at: string; returned: number | null
}
const SUMMARY = `SELECT p.id, p.supplier_id, s.name AS supplier_name, p.supplier_bill_no, p.supplier_bill_date, p.received_date, p.total_paise, p.paid_now_paise, p.payment_method, p.status, p.user_name, p.at,
  (SELECT SUM(r.total_paise) FROM supplier_returns r WHERE r.purchase_id = p.id AND r.status <> 'cancelled' AND r.deleted_at IS NULL) AS returned
  FROM purchases p JOIN suppliers s ON s.id = p.supplier_id`
const toSummary = (r: SummaryRow): PurchaseSummary => ({
  id: r.id, supplierId: r.supplier_id, supplierName: r.supplier_name, billNumber: r.supplier_bill_no, billDate: r.supplier_bill_date, receivedDate: r.received_date, total: fromPaise(r.total_paise), paidNow: fromPaise(r.paid_now_paise),
  paymentMethod: r.payment_method, status: r.status as PurchaseStatus, userName: r.user_name, at: r.at, returned: fromPaise(r.returned ?? 0),
})

export async function getPurchase(ctx: Ctx, id: string): Promise<Purchase | null> {
  const row = await ctx.db.get<SummaryRow & { taxable_paise: number; tax_paise: number; discount_paise: number; notes: string | null; cancel_reason: string | null }>(
    `${SUMMARY.replace(' FROM purchases p', ', p.taxable_paise, p.tax_paise, p.discount_paise, p.notes, p.cancel_reason FROM purchases p')} WHERE p.id = ? AND p.deleted_at IS NULL`, [id])
  if (!row) return null
  const lines = await ctx.db.all<{ id: string; line_no: number; product_id: string; name: string; unit: string | null; hsn: string | null; qty_m: number; cost_paise: number; gst_rate: number; taxable_paise: number; tax_paise: number; total_paise: number; mrp_paise: number | null; selling_price_paise: number | null; batch_no: string | null; expiry_date: string | null }>(
    'SELECT id, line_no, product_id, name, unit, hsn, qty_m, cost_paise, gst_rate, taxable_paise, tax_paise, total_paise, mrp_paise, selling_price_paise, batch_no, expiry_date FROM purchase_items WHERE purchase_id = ? AND deleted_at IS NULL ORDER BY line_no', [id])
  return {
    ...toSummary(row), taxable: fromPaise(row.taxable_paise), tax: fromPaise(row.tax_paise), discount: fromPaise(row.discount_paise), notes: row.notes, cancelReason: row.cancel_reason,
    lines: lines.map((l) => ({
      id: l.id, lineNo: l.line_no, productId: l.product_id, name: l.name, unit: l.unit, hsn: l.hsn, quantity: fromMilli(l.qty_m), cost: fromPaise(l.cost_paise), gstRate: l.gst_rate, taxable: fromPaise(l.taxable_paise), tax: fromPaise(l.tax_paise),
      total: fromPaise(l.total_paise), mrp: l.mrp_paise === null ? null : fromPaise(l.mrp_paise), sellingPrice: l.selling_price_paise === null ? null : fromPaise(l.selling_price_paise), batchNo: l.batch_no, expiryDate: l.expiry_date,
    })),
  }
}

export interface PurchaseQuery {
  /** The day the goods came, YYYY-MM-DD, both included. */
  from?: string
  to?: string
  supplierId?: string
  /** Part of the supplier's bill number or of the supplier's name. */
  search?: string
  /** Default: cancelled purchases are listed too, marked as such. */
  hideCancelled?: boolean
  limit?: number
  offset?: number
}

/** Purchases, newest first. */
export async function listPurchases(ctx: Ctx, query: PurchaseQuery = {}): Promise<PurchaseSummary[]> {
  const where = ['p.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (query.from) { where.push('p.received_date >= ?'); params.push(query.from) }
  if (query.to) { where.push('p.received_date <= ?'); params.push(query.to) }
  if (query.supplierId) { where.push('p.supplier_id = ?'); params.push(query.supplierId) }
  if (query.hideCancelled) where.push("p.status <> 'cancelled'")
  const search = String(query.search ?? '').trim()
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    where.push("(p.supplier_bill_no LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')")
    params.push(like, like)
  }
  params.push(Math.min(Math.max(query.limit ?? 50, 1), 500), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<SummaryRow>(`${SUMMARY} WHERE ${where.join(' AND ')} ORDER BY p.received_date DESC, p.at DESC, p.id DESC LIMIT ? OFFSET ?`, params)
  return rows.map(toSummary)
}

export interface PurchaseTotals {
  /** Purchases that count (cancelled ones do not). */
  count: number
  /** Before GST. */
  taxable: number
  /** GST paid to suppliers on these purchases. */
  tax: number
  total: number
  /** Paid when the goods came. */
  paidNow: number
  /** Value of goods sent back to suppliers in the same days (by the day they went back). */
  returned: number
}

/** What was bought in a period (days the goods came, YYYY-MM-DD, both included). */
export async function purchaseTotals(ctx: Ctx, from: string, to: string, supplierId?: string): Promise<PurchaseTotals> {
  const only = supplierId ? ' AND supplier_id = ?' : ''
  const extra = supplierId ? [supplierId] : []
  const row = await ctx.db.get<{ n: number; taxable: number | null; tax: number | null; total: number | null; paid: number | null }>(
    `SELECT COUNT(*) AS n, SUM(taxable_paise) AS taxable, SUM(tax_paise) AS tax, SUM(total_paise) AS total, SUM(paid_now_paise) AS paid FROM purchases
     WHERE received_date >= ? AND received_date <= ? AND status <> 'cancelled' AND deleted_at IS NULL${only}`, [from, to, ...extra])
  const back = await ctx.db.get<{ total: number | null }>(`SELECT SUM(total_paise) AS total FROM supplier_returns WHERE return_date >= ? AND return_date <= ? AND status <> 'cancelled' AND deleted_at IS NULL${only}`, [from, to, ...extra])
  return { count: row?.n ?? 0, taxable: fromPaise(row?.taxable ?? 0), tax: fromPaise(row?.tax ?? 0), total: fromPaise(row?.total ?? 0), paidNow: fromPaise(row?.paid ?? 0), returned: fromPaise(back?.total ?? 0) }
}

export interface LastPurchase {
  purchaseId: string
  supplierId: string
  supplierName: string
  receivedDate: string
  quantity: number
  /** Cost of one unit before GST. */
  cost: number
  gstRate: number
}

/** The last time a product was bought (from one supplier, when given): what it cost and from whom. */
export async function lastPurchaseOf(ctx: Ctx, productId: string, supplierId?: string): Promise<LastPurchase | null> {
  const row = await ctx.db.get<{ purchase_id: string; supplier_id: string; supplier_name: string; received_date: string; qty_m: number; cost_paise: number; gst_rate: number }>(
    `SELECT i.purchase_id, p.supplier_id, s.name AS supplier_name, p.received_date, i.qty_m, i.cost_paise, i.gst_rate
     FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id JOIN suppliers s ON s.id = p.supplier_id
     WHERE i.product_id = ? AND i.deleted_at IS NULL AND p.deleted_at IS NULL AND p.status <> 'cancelled'${supplierId ? ' AND p.supplier_id = ?' : ''}
     ORDER BY p.received_date DESC, p.at DESC, i.line_no DESC LIMIT 1`, supplierId ? [productId, supplierId] : [productId])
  return row ? { purchaseId: row.purchase_id, supplierId: row.supplier_id, supplierName: row.supplier_name, receivedDate: row.received_date, quantity: fromMilli(row.qty_m), cost: fromPaise(row.cost_paise), gstRate: row.gst_rate } : null
}

/** The supplier's newest purchase that was not cancelled, for "repeat the last order". */
export async function lastPurchaseFrom(ctx: Ctx, supplierId: string): Promise<Purchase | null> {
  const row = await ctx.db.get<{ id: string }>("SELECT id FROM purchases WHERE supplier_id = ? AND status <> 'cancelled' AND deleted_at IS NULL ORDER BY received_date DESC, at DESC, id DESC LIMIT 1", [supplierId])
  return row ? getPurchase(ctx, row.id) : null
}

export interface SupplierProduct {
  productId: string
  name: string
  unit: string
  stock: number
  /** The product's purchase price now. */
  currentCost: number
  /** What this supplier charged the last time, and the time before. */
  lastCost: number
  previousCost: number | null
  lastDate: string
  /** How many times it was bought from this supplier. */
  times: number
}

/** The products bought from a supplier, newest purchase first, with the last cost and the one before. */
export async function supplierProducts(ctx: Ctx, supplierId: string, limit = 200): Promise<SupplierProduct[]> {
  const rows = await ctx.db.all<{ product_id: string; name: string; unit: string; stock_m: number | null; purchase_price_paise: number; last_cost: number; previous_cost: number | null; last_date: string; times: number }>(
    `WITH lines AS (
       SELECT i.product_id, i.cost_paise, p.received_date,
              ROW_NUMBER() OVER (PARTITION BY i.product_id ORDER BY p.received_date DESC, p.at DESC, i.line_no DESC) AS n,
              COUNT(*) OVER (PARTITION BY i.product_id) AS times
       FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id
       WHERE p.supplier_id = ? AND p.status <> 'cancelled' AND p.deleted_at IS NULL AND i.deleted_at IS NULL
     )
     SELECT pr.id AS product_id, pr.name, pr.unit, sl.total AS stock_m, pr.purchase_price_paise, l1.cost_paise AS last_cost, l2.cost_paise AS previous_cost, l1.received_date AS last_date, l1.times
     FROM lines l1 JOIN products pr ON pr.id = l1.product_id LEFT JOIN lines l2 ON l2.product_id = l1.product_id AND l2.n = 2 LEFT JOIN stock_levels sl ON sl.product_id = pr.id
     WHERE l1.n = 1 AND pr.deleted_at IS NULL ORDER BY l1.received_date DESC, pr.name LIMIT ?`,
    [supplierId, Math.min(Math.max(limit, 1), 500)],
  )
  return rows.map((r) => ({ productId: r.product_id, name: r.name, unit: r.unit, stock: fromMilli(r.stock_m ?? 0), currentCost: fromPaise(r.purchase_price_paise), lastCost: fromPaise(r.last_cost), previousCost: r.previous_cost === null ? null : fromPaise(r.previous_cost), lastDate: r.last_date, times: r.times }))
}

// Goods sent back to a supplier ---------------------------------------------------

export type SupplierReturnSettlement = 'credit' | 'refund'

export interface SupplierReturnLineInput {
  productId: string
  quantity: number
  /** Cost of one unit before GST. Used only when the return names no purchase; left out, the product's purchase price. */
  cost?: number
  gstRate?: number
}

export interface SupplierReturnInput {
  supplierId: string
  /** The purchase the goods came with. Left out for goods from older or unknown purchases. */
  purchaseId?: string | null
  reason: string
  notes?: string | null
  /** credit: taken off what the shop owes. refund: the supplier paid the money back. */
  settlement: SupplierReturnSettlement
  /** How the supplier paid the money back (refund only): one of SUPPLIER_REFUND_METHODS. */
  refundMethod?: string | null
  lines: SupplierReturnLineInput[]
}

export interface SupplierReturnLine {
  id: string
  lineNo: number
  productId: string
  name: string
  unit: string | null
  quantity: number
  cost: number
  gstRate: number
  taxable: number
  tax: number
  total: number
}

export interface SupplierReturnSummary {
  id: string
  /** The debit note number. */
  number: string
  supplierId: string
  supplierName: string
  purchaseId: string | null
  /** The supplier's bill number of that purchase. */
  billNumber: string | null
  returnDate: string
  reason: string
  settlement: SupplierReturnSettlement
  refundMethod: string | null
  total: number
  status: 'saved' | 'cancelled'
  userName: string | null
  at: string
}

export interface SupplierReturn extends SupplierReturnSummary {
  notes: string | null
  taxable: number
  tax: number
  lines: SupplierReturnLine[]
}

/** A product of a purchase with what can still be sent back of it. */
export interface SupplierReturnableLine {
  productId: string
  name: string
  unit: string
  /** Cost of one unit before GST, as bought (the average when it was on two lines). */
  cost: number
  gstRate: number
  bought: number
  alreadyReturned: number
  stock: number
  /** The most that can go back now: not more than is left of what was bought, nor more than is in stock. */
  canReturn: number
}

interface ReturnableRow { product_id: string; name: string; unit: string; track_stock: number; stock_m: number | null; bought_m: number; taxable_paise: number; gst_rate: number; returned_m: number | null }

async function returnableRows(ctx: Ctx, purchaseId: string): Promise<Array<ReturnableRow & { costPaise: number; leftM: number }>> {
  const rows = await ctx.db.all<ReturnableRow>(
    `SELECT i.product_id, pr.name, pr.unit, pr.track_stock, sl.total AS stock_m, SUM(i.qty_m) AS bought_m, SUM(i.taxable_paise) AS taxable_paise, MAX(i.gst_rate) AS gst_rate,
            (SELECT SUM(ri.qty_m) FROM supplier_return_items ri JOIN supplier_returns r ON r.id = ri.return_id
              WHERE r.purchase_id = i.purchase_id AND ri.product_id = i.product_id AND r.status <> 'cancelled' AND r.deleted_at IS NULL AND ri.deleted_at IS NULL) AS returned_m
     FROM purchase_items i JOIN products pr ON pr.id = i.product_id LEFT JOIN stock_levels sl ON sl.product_id = pr.id
     WHERE i.purchase_id = ? AND i.deleted_at IS NULL GROUP BY i.product_id ORDER BY MIN(i.line_no)`, [purchaseId])
  return rows.map((r) => ({ ...r, costPaise: r.bought_m > 0 ? Math.round((r.taxable_paise * 1000) / r.bought_m) : 0, leftM: Math.max(r.bought_m - (r.returned_m ?? 0), 0) }))
}

/** The products of a purchase with what can still be sent back from each. */
export async function supplierReturnableLines(ctx: Ctx, purchaseId: string): Promise<SupplierReturnableLine[]> {
  return (await returnableRows(ctx, purchaseId)).map((r) => {
    const stock = Math.max(r.stock_m ?? 0, 0)
    return {
      productId: r.product_id, name: r.name, unit: r.unit, cost: fromPaise(r.costPaise), gstRate: r.gst_rate, bought: fromMilli(r.bought_m), alreadyReturned: fromMilli(r.returned_m ?? 0), stock: fromMilli(r.stock_m ?? 0),
      canReturn: fromMilli(r.track_stock === 1 ? Math.min(r.leftM, stock) : r.leftM),
    }
  })
}

/**
 * Saves goods sent back to a supplier: the debit note with its lines, the
 * stock that left, and the supplier's account. With "refund" the supplier
 * paid the money back, so what the shop owes stays as it was.
 */
export async function saveSupplierReturn(ctx: Ctx, actor: Actor, input: SupplierReturnInput): Promise<SupplierReturn> {
  return inTransaction(ctx, async (tx) => {
    const supplier = await tx.db.get<{ id: string; name: string }>('SELECT id, name FROM suppliers WHERE id = ? AND deleted_at IS NULL', [input.supplierId ?? ''])
    if (!supplier) throw new ShopError('Choose the supplier the goods go back to.')
    const reason = text(input.reason)
    if (!reason) throw new ShopError('Choose why the goods are going back.')
    const settlement: SupplierReturnSettlement = input.settlement === 'refund' ? 'refund' : 'credit'
    const refundMethod = settlement === 'refund' ? String(input.refundMethod ?? '') : null
    if (settlement === 'refund' && !(SUPPLIER_REFUND_METHODS as readonly string[]).includes(refundMethod ?? '')) throw new ShopError('Choose how the supplier paid the money back.')

    const purchaseId = input.purchaseId || null
    let bought: Map<string, Awaited<ReturnType<typeof returnableRows>>[number]> | null = null
    let billNumber: string | null = null
    if (purchaseId) {
      const purchase = await tx.db.get<{ supplier_id: string; status: string; supplier_bill_no: string | null }>('SELECT supplier_id, status, supplier_bill_no FROM purchases WHERE id = ? AND deleted_at IS NULL', [purchaseId])
      if (!purchase) throw new ShopError('This purchase no longer exists.')
      if (purchase.status === 'cancelled') throw new ShopError('This purchase is already cancelled.')
      if (purchase.supplier_id !== supplier.id) throw new ShopError('That purchase is not from {name}.', { name: supplier.name })
      billNumber = purchase.supplier_bill_no
      bought = new Map((await returnableRows(tx, purchaseId)).map((row) => [row.product_id, row]))
    }

    const list = Array.isArray(input.lines) ? input.lines : []
    if (list.length === 0) throw new ShopError('Enter the quantity of at least one item that goes back.')
    if (list.length > MAX_SUPPLIER_RETURN_LINES) throw new ShopError('A return can have at most {max} items.', { max: MAX_SUPPLIER_RETURN_LINES })
    const seen = new Set<string>()
    const lines: Array<{ product: ProductRow; qtyM: number; costPaise: number; gstRate: number; money: ReturnType<typeof lineMoney> }> = []
    for (const line of list) {
      const product = await tx.db.get<ProductRow>(PRODUCT, [line.productId ?? ''])
      if (!product) throw new ShopError('A product on the return is no longer in Products.')
      const name = product.name
      if (seen.has(product.id)) throw new ShopError('{name} is on the return twice.', { name })
      seen.add(product.id)
      if (!isValidQuantity(line.quantity)) throw new ShopError('Enter how much of {name} goes back.', { name })
      const qtyM = toMilli(roundQty(line.quantity))
      const stock = product.stock ?? 0
      if (product.track_stock === 1 && qtyM > stock) throw new ShopError('Only {have} {unit} of {name} in stock.', { have: fromMilli(Math.max(stock, 0)), unit: product.unit, name })
      let costPaise: number
      let gstRate: number
      if (bought) {
        // From a purchase: at the cost it was bought for, and not more than is left of it.
        const row = bought.get(product.id)
        if (!row) throw new ShopError('{name} was not on that purchase.', { name })
        if (qtyM > row.leftM) throw new ShopError('Only {left} {unit} of {name} is left to return from that purchase.', { left: fromMilli(row.leftM), unit: product.unit, name })
        costPaise = row.costPaise
        gstRate = row.gst_rate
      } else {
        const cost = line.cost === undefined || line.cost === null ? fromPaise(product.purchase_price_paise) : Number(line.cost)
        if (!Number.isFinite(cost) || cost < 0) throw new ShopError('Enter what {name} cost.', { name })
        costPaise = toPaise(cost)
        gstRate = line.gstRate === undefined || line.gstRate === null ? Number(product.gst_rate) || 0 : Number(line.gstRate)
        if (!GST_RATES.includes(gstRate)) throw new ShopError('Choose a GST rate for {name}.', { name })
      }
      lines.push({ product, qtyM, costPaise, gstRate, money: lineMoney(qtyM, costPaise, gstRate) })
    }
    const taxable = lines.reduce((sum, l) => sum + l.money.taxable, 0)
    const tax = lines.reduce((sum, l) => sum + l.money.tax, 0)
    const total = taxable + tax

    const number = await nextBillNumber(tx, 'debit_note', 'DN')
    const id = await insertRow(tx, 'supplier_returns', {
      number, supplier_id: supplier.id, purchase_id: purchaseId, return_date: localDay(tx.now()), reason, notes: text(input.notes), settlement, refund_method: refundMethod,
      taxable_paise: taxable, tax_paise: tax, total_paise: total, user_id: actor.id, user_name: actor.name, status: 'saved', at: tx.now().toISOString(),
    })
    let lineNo = 0
    for (const line of lines) {
      lineNo += 1
      await insertRow(tx, 'supplier_return_items', {
        return_id: id, line_no: lineNo, product_id: line.product.id, name: line.product.name, unit: line.product.unit, qty_m: line.qtyM, cost_paise: line.costPaise, gst_rate: line.gstRate,
        taxable_paise: line.money.taxable, tax_paise: line.money.tax, total_paise: line.money.total,
      })
      if (line.product.track_stock === 1) {
        await addStockMovement(tx, actor, { productId: line.product.id, quantity: -fromMilli(line.qtyM), kind: 'purchase_return', reason, note: number, refTable: 'supplier_returns', refId: id, unitCost: fromPaise(line.costPaise) })
      }
    }
    if (total > 0) {
      await addSupplierLedgerRow(tx, actor, { supplierId: supplier.id, amount: -fromPaise(total), kind: 'return', purchaseId, reference: number, note: reason })
      // Money back: the supplier's account is as before, and the money is counted as coming in.
      if (settlement === 'refund') await addSupplierMoney(tx, actor, { supplierId: supplier.id, amount: -fromPaise(total), method: refundMethod as string, purchaseId: null, reference: number, note: 'Money back for returned goods' })
    }
    await logActivity(tx, actor, 'purchase:return', { id, number, supplierId: supplier.id, supplier: supplier.name, purchaseId, billNumber, total: fromPaise(total), settlement, refundMethod, reason, balance: await supplierBalance(tx, supplier.id) }, true)
    return (await getSupplierReturn(tx, id)) as SupplierReturn
  })
}

/** Takes back a return entered by mistake (Manager or Admin): the goods are in stock again and the supplier's account is as before. The debit note stays, marked cancelled. */
export async function cancelSupplierReturn(ctx: Ctx, actor: Actor, returnId: string, reason: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const saved = await getSupplierReturn(tx, returnId)
    if (!saved) throw new ShopError('This return no longer exists.')
    if (saved.status === 'cancelled') throw new ShopError('This return is already cancelled.')
    if (!text(reason)) throw new ShopError('Write the reason.')
    if (!(await isSenior(tx, actor.id))) throw new ShopError('Only a Manager or the owner can cancel a return to a supplier.')
    const note = `Cancelled: ${reason.trim()}`
    const moved = await tx.db.all<{ product_id: string; qty_m: number; unit_cost_paise: number | null }>("SELECT product_id, qty_m, unit_cost_paise FROM stock_movements WHERE ref_table = 'supplier_returns' AND ref_id = ? AND kind = 'purchase_return' AND deleted_at IS NULL", [returnId])
    for (const row of moved) {
      await addStockMovement(tx, actor, { productId: row.product_id, quantity: -fromMilli(row.qty_m), kind: 'cancel', reason, note: saved.number, refTable: 'supplier_returns', refId: returnId, unitCost: row.unit_cost_paise === null ? null : fromPaise(row.unit_cost_paise) })
    }
    if (toPaise(saved.total) > 0) {
      await addSupplierLedgerRow(tx, actor, { supplierId: saved.supplierId, amount: saved.total, kind: 'return', purchaseId: saved.purchaseId, reference: saved.number, note })
      if (saved.settlement === 'refund') await addSupplierMoney(tx, actor, { supplierId: saved.supplierId, amount: saved.total, method: saved.refundMethod ?? 'cash', reference: saved.number, note })
    }
    await updateRow(tx, 'supplier_returns', returnId, { status: 'cancelled', cancelled_at: tx.now().toISOString(), cancel_reason: reason.trim() })
    await logActivity(tx, actor, 'purchase:return_cancel', { id: returnId, number: saved.number, supplierId: saved.supplierId, supplier: saved.supplierName, total: saved.total, reason: reason.trim() }, true)
  })
}

interface ReturnRow {
  id: string; number: string; supplier_id: string; supplier_name: string; purchase_id: string | null; bill_no: string | null; return_date: string; reason: string; notes: string | null; settlement: string; refund_method: string | null
  taxable_paise: number; tax_paise: number; total_paise: number; status: string; user_name: string | null; at: string
}
const RETURN = `SELECT r.id, r.number, r.supplier_id, s.name AS supplier_name, r.purchase_id, p.supplier_bill_no AS bill_no, r.return_date, r.reason, r.notes, r.settlement, r.refund_method, r.taxable_paise, r.tax_paise, r.total_paise, r.status, r.user_name, r.at
  FROM supplier_returns r JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN purchases p ON p.id = r.purchase_id`
const toReturnSummary = (r: ReturnRow): SupplierReturnSummary => ({
  id: r.id, number: r.number, supplierId: r.supplier_id, supplierName: r.supplier_name, purchaseId: r.purchase_id, billNumber: r.bill_no, returnDate: r.return_date, reason: r.reason, settlement: r.settlement as SupplierReturnSettlement,
  refundMethod: r.refund_method, total: fromPaise(r.total_paise), status: r.status as 'saved' | 'cancelled', userName: r.user_name, at: r.at,
})

export async function getSupplierReturn(ctx: Ctx, id: string): Promise<SupplierReturn | null> {
  const row = await ctx.db.get<ReturnRow>(`${RETURN} WHERE r.id = ? AND r.deleted_at IS NULL`, [id])
  if (!row) return null
  const lines = await ctx.db.all<{ id: string; line_no: number; product_id: string; name: string; unit: string | null; qty_m: number; cost_paise: number; gst_rate: number; taxable_paise: number; tax_paise: number; total_paise: number }>(
    'SELECT id, line_no, product_id, name, unit, qty_m, cost_paise, gst_rate, taxable_paise, tax_paise, total_paise FROM supplier_return_items WHERE return_id = ? AND deleted_at IS NULL ORDER BY line_no', [id])
  return {
    ...toReturnSummary(row), notes: row.notes, taxable: fromPaise(row.taxable_paise), tax: fromPaise(row.tax_paise),
    lines: lines.map((l) => ({ id: l.id, lineNo: l.line_no, productId: l.product_id, name: l.name, unit: l.unit, quantity: fromMilli(l.qty_m), cost: fromPaise(l.cost_paise), gstRate: l.gst_rate, taxable: fromPaise(l.taxable_paise), tax: fromPaise(l.tax_paise), total: fromPaise(l.total_paise) })),
  }
}

/** Returns to suppliers, newest first: all, those of one supplier, or those of one purchase. */
export async function listSupplierReturns(ctx: Ctx, query: { supplierId?: string; purchaseId?: string; from?: string; to?: string; limit?: number; offset?: number } = {}): Promise<SupplierReturnSummary[]> {
  const where = ['r.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (query.supplierId) { where.push('r.supplier_id = ?'); params.push(query.supplierId) }
  if (query.purchaseId) { where.push('r.purchase_id = ?'); params.push(query.purchaseId) }
  if (query.from) { where.push('r.return_date >= ?'); params.push(query.from) }
  if (query.to) { where.push('r.return_date <= ?'); params.push(query.to) }
  params.push(Math.min(Math.max(query.limit ?? 50, 1), 500), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<ReturnRow>(`${RETURN} WHERE ${where.join(' AND ')} ORDER BY r.at DESC, r.id DESC LIMIT ? OFFSET ?`, params)
  return rows.map(toReturnSummary)
}
