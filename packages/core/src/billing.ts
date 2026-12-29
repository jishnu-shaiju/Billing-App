/**
 * Shared billing maths used by both the renderer (for display) and the main
 * process (as the source of truth when an invoice is saved).
 *
 * - All money is calculated in integer paise to avoid floating-point drift.
 * - Selling prices are GST-inclusive (MRP style): the GST portion is
 *   extracted from the line value, it is never added on top.
 * - Quantities may be fractional (e.g. 0.5 Kg) and are rounded to
 *   QTY_DECIMALS places.
 */

export const QTY_DECIMALS = 3
const QTY_FACTOR = 10 ** QTY_DECIMALS

export function toPaise(rupees: number): number {
  return Math.round((Number(rupees) || 0) * 100)
}

export function fromPaise(paise: number): number {
  return paise / 100
}

export function roundMoney(rupees: number): number {
  return fromPaise(toPaise(rupees))
}

export function roundQty(quantity: number): number {
  return Math.round((Number(quantity) || 0) * QTY_FACTOR) / QTY_FACTOR
}

/**
 * Saved invoices and held bills store the TOTAL discount (item + bill). The
 * terminal keeps item discounts on the lines, so only the rest is bill discount.
 */
export function billDiscountFromTotal(totalDiscount: number, items: Array<{ discount?: number }>): number {
  const itemDiscountPaise = items.reduce((sum, item) => sum + toPaise(Number(item.discount) || 0), 0)
  return fromPaise(Math.max(toPaise(Number(totalDiscount) || 0) - itemDiscountPaise, 0))
}

export function isValidQuantity(quantity: unknown): quantity is number {
  return typeof quantity === 'number' && Number.isFinite(quantity) && roundQty(quantity) > 0
}

export interface BillLineInput {
  quantity: number
  unitPrice: number
  /** Line-level discount in rupees. */
  discount?: number
  /** GST slab in percent (0, 5, 12, 18, 28). Prices are treated as GST-inclusive. */
  gstSlab?: number
}

export interface BillLineResult {
  quantity: number
  unitPrice: number
  /** Line discount actually applied (clamped to the line value). */
  discount: number
  /** quantity x unitPrice - line discount (before the bill-level discount). */
  total: number
  /** GST included in this line after its share of the bill discount. */
  tax: number
  /** Value before GST after the bill discount share: what GST is charged on. */
  taxable: number
}

export interface BillResult {
  lines: BillLineResult[]
  /** Sum of quantity x unitPrice. */
  subtotal: number
  itemDiscount: number
  /** Bill-level discount actually applied (clamped). */
  billDiscount: number
  /** itemDiscount + billDiscount. */
  discount: number
  /** Amount payable (GST-inclusive), after round-off when it is on. */
  total: number
  /** GST included in total (worked out before round-off; round-off is not taxed). */
  tax: number
  /** Added to reach a whole rupee: between -0.50 and +0.49, or 0 when round-off is off. */
  roundOff: number
}

export interface BillOptions {
  /** Round the payable amount to the nearest rupee (50 paise and above round up). */
  roundOff?: boolean
}

/** Nearest whole rupee, in paise (50 paise rounds up). */
export function roundToRupeePaise(paise: number): number {
  return Math.round(paise / 100) * 100
}

export function calculateBill(lines: BillLineInput[], billDiscount = 0, options: BillOptions = {}): BillResult {
  const prepared = lines.map((line) => {
    const quantity = roundQty(line.quantity)
    const unitPricePaise = toPaise(line.unitPrice)
    const grossPaise = Math.round(quantity * unitPricePaise)
    const discountPaise = Math.min(Math.max(toPaise(line.discount ?? 0), 0), grossPaise)
    const slab = Math.max(Number(line.gstSlab) || 0, 0)
    return { quantity, unitPricePaise, grossPaise, discountPaise, netPaise: grossPaise - discountPaise, slab }
  })

  const grossTotal = prepared.reduce((sum, line) => sum + line.grossPaise, 0)
  const itemDiscountTotal = prepared.reduce((sum, line) => sum + line.discountPaise, 0)
  const netTotal = grossTotal - itemDiscountTotal
  const billDiscountPaise = Math.min(Math.max(toPaise(billDiscount), 0), netTotal)

  // Spread the bill discount over lines in proportion to their value so the
  // GST of each slab is computed on what the customer actually paid.
  const shares = prepared.map((line) =>
    netTotal > 0 ? Math.floor((billDiscountPaise * line.netPaise) / netTotal) : 0,
  )
  // Flooring loses < 1 paisa per line, so one pass over the lines that still
  // have value left is always enough to place the remainder.
  let remainder = billDiscountPaise - shares.reduce((sum, share) => sum + share, 0)
  for (let i = 0; remainder > 0 && i < prepared.length; i += 1) {
    if (prepared[i].netPaise - shares[i] > 0) {
      shares[i] += 1
      remainder -= 1
    }
  }

  let taxTotal = 0
  const resultLines: BillLineResult[] = prepared.map((line, index) => {
    const payablePaise = line.netPaise - shares[index]
    const taxPaise = line.slab > 0 ? Math.round((payablePaise * line.slab) / (100 + line.slab)) : 0
    taxTotal += taxPaise
    return {
      quantity: line.quantity,
      unitPrice: fromPaise(line.unitPricePaise),
      discount: fromPaise(line.discountPaise),
      total: fromPaise(line.netPaise),
      tax: fromPaise(taxPaise),
      taxable: fromPaise(payablePaise - taxPaise),
    }
  })

  const payablePaise = netTotal - billDiscountPaise
  const roundedPaise = options.roundOff ? roundToRupeePaise(payablePaise) : payablePaise

  return {
    lines: resultLines,
    subtotal: fromPaise(grossTotal),
    itemDiscount: fromPaise(itemDiscountTotal),
    billDiscount: fromPaise(billDiscountPaise),
    discount: fromPaise(itemDiscountTotal + billDiscountPaise),
    total: fromPaise(roundedPaise),
    tax: fromPaise(taxTotal),
    roundOff: fromPaise(roundedPaise - payablePaise),
  }
}

export const PAYMENT_METHODS = ['cash', 'upi', 'card', 'cheque'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export interface SplitPayment {
  method: PaymentMethod
  amount: number
}

export interface SplitPaymentResult {
  /** Amounts kept per method (cash reduced by the change handed back); zero rows left out. */
  payments: SplitPayment[]
  /** Change given back from the cash part. */
  change: number
}

/**
 * Checks a split payment (e.g. cash + UPI) against the bill total. A split bill
 * must be paid in full; any excess is change and can only come out of cash,
 * because card, UPI and cheque payments are for the exact amount.
 * Throws a message the cashier can act on.
 */
export function settleSplitPayment(payments: unknown, totalRupees: number): SplitPaymentResult {
  if (!Array.isArray(payments)) throw new Error('Split payment needs the amount paid by each method.')
  const byMethod = new Map<PaymentMethod, number>()
  for (const entry of payments) {
    const method = (entry as { method?: unknown })?.method
    const amount = Number((entry as { amount?: unknown })?.amount)
    if (!PAYMENT_METHODS.includes(method as PaymentMethod)) throw new Error('Unknown payment method in split payment.')
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`Invalid ${String(method).toUpperCase()} amount.`)
    byMethod.set(method as PaymentMethod, (byMethod.get(method as PaymentMethod) ?? 0) + toPaise(amount))
  }

  const totalPaise = toPaise(totalRupees)
  const paidPaise = [...byMethod.values()].reduce((sum, value) => sum + value, 0)
  const nonCashPaise = paidPaise - (byMethod.get('cash') ?? 0)
  if ([...byMethod.values()].filter((value) => value > 0).length < 2) {
    throw new Error('Split payment needs amounts for at least two methods. Use a single payment method otherwise.')
  }
  if (paidPaise < totalPaise) {
    throw new Error(`Split payment is short by ₹${fromPaise(totalPaise - paidPaise).toFixed(2)}. A split bill must be paid in full.`)
  }
  if (nonCashPaise > totalPaise) {
    throw new Error('Card, UPI and cheque together are more than the bill total. Only cash can give change.')
  }

  const changePaise = paidPaise - totalPaise
  const kept = PAYMENT_METHODS
    .map((method) => ({ method, amount: fromPaise((byMethod.get(method) ?? 0) - (method === 'cash' ? changePaise : 0)) }))
    .filter((payment) => payment.amount > 0)
  return { payments: kept, change: fromPaise(changePaise) }
}

/** What the customer saved against MRP, plus discounts: shown as "You saved" on the bill. */
export function calculateMrpSavings(lines: Array<{ quantity: number; unitPrice: number; mrp?: number | null }>, discount: number): number {
  const mrpPaise = lines.reduce((sum, line) => {
    const mrp = Number(line.mrp)
    if (!(mrp > 0)) return sum
    return sum + Math.max(Math.round(roundQty(line.quantity) * (toPaise(mrp) - toPaise(line.unitPrice))), 0)
  }, 0)
  return fromPaise(mrpPaise + Math.max(toPaise(discount), 0))
}

/** CGST and SGST halves of an intra-state GST amount (CGST rounded, SGST the rest, so they add up). */
export function splitCgstSgst(tax: number): { cgst: number; sgst: number } {
  const taxPaise = toPaise(tax)
  const cgstPaise = Math.round(taxPaise / 2)
  return { cgst: fromPaise(cgstPaise), sgst: fromPaise(taxPaise - cgstPaise) }
}

export interface GstRateSummary {
  rate: number
  taxable: number
  tax: number
  cgst: number
  sgst: number
}

/** Taxable value and GST per rate for a bill (rates with no value left out), lowest rate first. */
export function summarizeGstByRate(lines: Array<{ gstRate: number; taxable: number; tax: number }>): GstRateSummary[] {
  const byRate = new Map<number, { taxable: number; tax: number }>()
  for (const line of lines) {
    const rate = Number(line.gstRate) || 0
    const current = byRate.get(rate) ?? { taxable: 0, tax: 0 }
    byRate.set(rate, { taxable: current.taxable + toPaise(line.taxable), tax: current.tax + toPaise(line.tax) })
  }
  return [...byRate.entries()]
    .filter(([, totals]) => totals.taxable !== 0 || totals.tax !== 0)
    .sort(([a], [b]) => a - b)
    .map(([rate, totals]) => ({ rate, taxable: fromPaise(totals.taxable), tax: fromPaise(totals.tax), ...splitCgstSgst(fromPaise(totals.tax)) }))
}

/** HSN/SAC code: 4, 6 or 8 digits. Returns the cleaned code, or null when empty. Throws when invalid. */
export function normalizeHsn(value: unknown): string | null {
  const text = String(value ?? '').replace(/\s+/g, '')
  if (!text) return null
  if (!/^(\d{4}|\d{6}|\d{8})$/.test(text)) throw new Error('HSN code must be 4, 6 or 8 digits.')
  return text
}
