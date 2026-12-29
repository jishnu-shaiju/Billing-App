/*
 * The sale receipt (also a held bill and a credit note, which share its
 * layout). The rules are the old app's: what is printed and when comes from
 * src/main/receipts.ts (getReceiptData), the layout and the Malayalam wording
 * from src/main/receiptHtml.ts.
 *
 * Two steps, as in the old app:
 *   receiptDataFrom(bill, shop, options)  -> ReceiptData (everything as printed text)
 *   buildReceiptDocument(data)            -> PrintDocument (blocks for the printer)
 * buildReceipt() does both.
 */
import { billDiscountFromTotal, calculateBill, calculateMrpSavings, summarizeGstByRate } from '@shop/core/billing'
import { translate } from '@shop/core/i18n'
import { formatMeasure, measureOf } from '@shop/core/quickWeight'
import { savingsBreakdown, showSavingsParts } from '@shop/core/receiptSavings'
import { normalizeProductNameMode, normalizeReceiptLanguage, type ReceiptLanguage } from '@shop/core/types'
import { isValidUpiId } from '@shop/core/upi'
import type { PrintBlock, PrintDocument, RowCell } from './layout'
import { normalizePaperWidth, paperColumns, type PaperWidth } from './paper'
import type { RasterImage } from './raster'
import { billUpiAmount, receiptUpiQr, type ReceiptUpi } from './upiQr'

export type { ReceiptLanguage }

/* ------------------------------------------------------------------ */
/* What the app gives                                                   */
/* ------------------------------------------------------------------ */

/** The shop's details printed at the top. */
export interface ReceiptShop {
  name: string
  address?: string | null
  phone?: string | null
  /** The shop's GSTIN; printed as "GSTIN: ...". A Tax Invoice (B2B) needs it. */
  gstin?: string | null
  /** The shop's UPI ID (name@bank) for the pay QR. */
  upiId?: string | null
  /** The payee name the UPI app shows; the shop's name when empty. */
  upiName?: string | null
}

/** One line of a bill. Money in rupees, quantity in the product's unit. */
export interface ReceiptBillLine {
  /** The product's English name. */
  name: string
  /** The product's Malayalam name, if it has one. */
  nameMl?: string | null
  quantity: number
  /** "kg", "g", "L", "ml", "Nos", "pkt"... "Nos" when empty. Weights and volumes print as "500 g" / "1.25 kg". */
  unit?: string | null
  /** Price of one unit as charged (GST included). */
  unitPrice: number
  /** The line's amount: quantity × price less the line's own discount. */
  total: number
  /** The line's own discount in rupees (item discount and item offer), if any. Used only to work GST out when `taxable` and `tax` are not given. */
  discount?: number | null
  /** Printed under the item only when it is above the price charged. */
  mrp?: number | null
  hsn?: string | null
  /** The offer applied to this line and what it took off. */
  offerName?: string | null
  offerDiscount?: number | null
  /** GST % of the line, and its taxable value and GST as saved with the sale. Without the last two, GST is worked out again the till's way. */
  gstRate?: number | null
  taxable?: number | null
  tax?: number | null
  /** Credit note only: the item came back damaged ("(damaged)" is printed after its name). */
  damaged?: boolean
}

/** A bill to print. Money in rupees. */
export interface ReceiptBill {
  /** 'sale' unless set. 'held' = not paid yet (the whole total is due). 'creditNote' = a sales return. */
  kind?: 'sale' | 'held' | 'creditNote'
  /** Bill number, held-bill reference or credit note number. */
  billNumber: string
  /** When the bill was made: a Date or an ISO time. Printed as dd/mm/yyyy in the phone's time zone. */
  date: Date | string
  /** Empty for a walk-in sale: "Cash Customer" is printed. */
  customerName?: string | null
  customerPhone?: string | null
  /**
   * A business customer with a GSTIN (from @shop/core/b2b buyerTax). The bill
   * is then a "Tax Invoice" with these details and the HSN codes. Ignored when
   * the shop has no GSTIN.
   */
  buyer?: { gstin: string; address?: string | null; placeOfSupply: string } | null
  lines: ReceiptBillLine[]
  /** The bill's WHOLE discount: item discounts and offers, bill discount, bill offer and points. For "You saved". */
  discount?: number | null
  /** The bill offer (spend ₹X get ₹Y off): its name and discount. */
  billOffer?: { name: string; discount: number } | null
  /** GST inside the total. */
  tax?: number | null
  /** Round-off to the whole rupee, signed. */
  roundOff?: number | null
  /** What the customer has to pay. */
  total: number
  /** The whole GST is IGST (bill to a GSTIN of another state). */
  igst?: boolean
  /** Money received for this bill so far (at the till and later). */
  amountReceived?: number | null
  /** Still to pay; total − received when left out. */
  due?: number | null
  /** 'cash', 'upi', 'card', 'cheque', or 'split'. */
  paymentMethod?: string | null
  /** The amount per method. Printed under "Received" for a split payment (see ReceiptOptions.showPaymentMethod). */
  payments?: Array<{ method: string; amount: number }> | null
  /** Cash handed over by the customer and the change given back. Printed only when there was change. */
  cashGiven?: number | null
  change?: number | null
  /** A reference for the UPI payment, when the shop recorded one. */
  upiRef?: string | null
  /** Loyalty points used on the bill (and their rupee value), earned on it, and the customer's balance now. */
  loyalty?: { redeemed: number; discount: number; earned: number; balance: number } | null
  /** For kind 'creditNote': the bill it is against and how the value went back. */
  creditNote?: {
    /** The original bill's number; "No bill" when left out. */
    against?: string | null
    /** Taken off the customer's due. */
    dueAdjusted?: number | null
    /** Given back as money or store credit. */
    refundAmount?: number | null
    /** 'cash', 'upi', 'card'... or 'voucher' for store credit. */
    refundMethod?: string | null
    voucherCode?: string | null
    /** Last day of the store credit, as printed (e.g. "2027-03-31"). */
    voucherExpiresOn?: string | null
  } | null
}

/** The shop's receipt settings and choices for this print. */
export interface ReceiptOptions {
  /** 80 unless 58. */
  paperWidth?: PaperWidth
  /** Labels in English, Malayalam or both; both unless set (as in the old app). */
  language?: ReceiptLanguage
  /** 'name' = English product names (the Malayalam name under it when the language is not English); 'name_ml' = the Malayalam name where a product has one. */
  productNameMode?: 'name' | 'name_ml'
  /** The shop's footer text. */
  footer?: string | null
  /** Print the UPI pay QR (needs ReceiptShop.upiId). */
  upiQr?: boolean
  /** Offers starting soon, from @shop/core/receiptSavings comingOffers(); printed on sale bills only. */
  comingSoon?: string[] | null
  /** The heading, when not the usual one ("Invoice", "Tax Invoice", "Held Bill", "Credit Note"). */
  title?: string | null
  /** Print the method under "Received" for a bill paid one way too (the old app printed the methods only for a split payment). */
  showPaymentMethod?: boolean
  /** The shop's logo as a 1-bit image (see imageToRaster), printed above the name. */
  logo?: RasterImage | null
}

/* ------------------------------------------------------------------ */
/* What is printed                                                      */
/* ------------------------------------------------------------------ */

/** Everything on a receipt, as the text that is printed. */
export interface ReceiptData {
  storeName: string
  address?: string
  phone?: string
  gstNumber?: string
  logo?: RasterImage
  /** Heading above the bill number: "Invoice" unless set (e.g. "Held Bill"). */
  title?: string
  invoiceNumber: string
  date: string
  /** Customer name, or "Cash Customer" for walk-in sales. */
  customer: string
  customerPhone?: string
  /** B2B bill (customer with a GSTIN): printed under Bill To; the title is then "Tax Invoice". */
  buyer?: { gstin: string; address?: string; placeOfSupply: string }
  /** `name` is the printed name; `nameMl` the product's Malayalam name to print with it, if it has one. */
  items: Array<{ name: string; nameMl?: string; qty: string; rate: string; total: string; /** Shown when above the rate. */ mrp?: string; hsn?: string; /** Offer applied, e.g. "Buy 2 get 1 -30.00". */ offer?: string }>
  /** Language of the printed labels and names. English when not set. */
  language?: ReceiptLanguage
  /** Number of lines on the bill. */
  itemCount: number
  /** Sum of quantities, e.g. "7.5". */
  totalQty: string
  subtotal: string
  tax: string
  total: string
  received: string
  due: string
  /** Round-off to the whole rupee, signed ("+0.40", "-0.30"); left out when zero. */
  roundOff?: string
  /** "You saved" amount (MRP savings + discounts); left out when zero. */
  saved?: string
  /** What "You saved" is made of, printed under it when it says more than the total: below MRP, each offer by name, discount, points. */
  savingsParts?: Array<{ kind: 'mrp' | 'offer' | 'discount' | 'points'; name?: string; amount: string }>
  /** Offers starting soon ("Rice 10% off from 22 Dec"), when switched on in Settings. */
  comingSoon?: string[]
  /** Amount per method, printed under "Received". */
  payments?: Array<{ method: string; amount: string }>
  /** Cash handed over and change given back; both printed when set. */
  cashGiven?: string
  change?: string
  upiRef?: string
  /** A credit note instead of a bill: the invoice it is against, and how the value went back instead of Received/Due. */
  creditNote?: { against: string; refundLines: Array<{ label: string; labelMl: string; amount: string }> }
  /** Loyalty points used on the bill (and their rupee value), earned on it, and the customer's balance now. */
  loyalty?: { redeemed: number; value: string; earned: number; balance: number }
  /** The bill offer: its name and discount. */
  billOffer?: { name: string; amount: string }
  /** GST per rate (taxable value, CGST, SGST); printed when the bill has GST. `igst` set = printed in place of CGST and SGST. */
  gstSummary?: Array<{ rate: string; taxable: string; cgst: string; sgst: string; igst?: string }>
  footer?: string
  /** Paper roll width; 80 mm when not set. */
  paperWidth?: PaperWidth
  /** UPI "scan to pay" QR: the amount due, or the amount paid by UPI. */
  upi?: ReceiptUpi
}

/**
 * Receipt wording in English and Malayalam. GSTIN stays in English (it is the
 * legal name of the number). Wording should be checked by a fluent reader.
 */
export const RECEIPT_LABELS = {
  invoice: ['Invoice', 'ബിൽ'],
  no: ['No', 'നമ്പർ'],
  billTo: ['Bill To', 'ഉപഭോക്താവ്'],
  phone: ['Phone', 'ഫോൺ'],
  mobile: ['Mo', 'ഫോൺ'],
  item: ['Item', 'സാധനം'],
  qty: ['Qty', 'അളവ്'],
  rate: ['Rate', 'വില'],
  amount: ['Amt', 'തുക'],
  items: ['Items', 'ഇനങ്ങൾ'],
  totalQty: ['Total qty', 'ആകെ അളവ്'],
  subtotal: ['Subtotal', 'ഉപതുക'],
  tax: ['Tax', 'നികുതി'],
  total: ['Total', 'ആകെ'],
  received: ['Received', 'ലഭിച്ചത്'],
  due: ['Due', 'കുടിശ്ശിക'],
  thanks: ['Thank you for shopping!', 'നന്ദി, വീണ്ടും വരിക!'],
  mrp: ['MRP', 'എം.ആർ.പി'],
  roundOff: ['Round off', 'റൗണ്ട് ഓഫ്'],
  saved: ['You saved', 'നിങ്ങൾ ലാഭിച്ചത്'],
  creditNote: ['Credit Note', 'ക്രെഡിറ്റ് നോട്ട്'],
  against: ['Against invoice', 'ബിൽ നമ്പർ'],
  offer: ['Offer', 'ഓഫർ'],
  pointsUsed: ['Points used', 'ഉപയോഗിച്ച പോയിന്റ്'],
  pointsEarned: ['Points earned', 'ലഭിച്ച പോയിന്റ്'],
  pointsBalance: ['Points balance', 'ബാക്കി പോയിന്റ്'],
  belowMrp: ['Below MRP', 'എം.ആർ.പി യിൽ കുറവ്'],
  discount: ['Discount', 'കിഴിവ്'],
  points: ['Points', 'പോയിന്റ്'],
  comingSoon: ['Coming soon', 'ഉടൻ വരുന്നു'],
  // New on the phone (not on the old receipt); the Malayalam is the app's own wording for the same words on screen.
  cashGiven: ['Cash given', translate('ml', 'Cash received')],
  change: ['Change', translate('ml', 'Change')],
} as const satisfies Record<string, readonly [string, string]>

export type ReceiptLabelKey = keyof typeof RECEIPT_LABELS

/** A label in the receipt's language. In "both", English comes first: "Total / ആകെ". */
export function receiptLabel(key: ReceiptLabelKey, language: ReceiptLanguage): string {
  const [en, ml] = RECEIPT_LABELS[key]
  return language === 'en' ? en : language === 'ml' ? ml : `${en} / ${ml}`
}

/* ------------------------------------------------------------------ */
/* Formatting (as the old receipts.ts)                                  */
/* ------------------------------------------------------------------ */

export const formatCurrency = (value: number): string => (Number(value) || 0).toFixed(2)

/** "+0.40" / "-0.30", or undefined for no round-off (so the line is left out). */
export function formatRoundOff(value: number): string | undefined {
  const paise = Math.round((Number(value) || 0) * 100)
  if (paise === 0) return undefined
  return `${paise > 0 ? '+' : '-'}${(Math.abs(paise) / 100).toFixed(2)}`
}

/** MRP is printed under an item only when it is above the price charged. */
export function formatMrp(mrp: unknown, unitPrice: number): string | undefined {
  const value = Number(mrp)
  return value > 0 && Math.round(value * 100) > Math.round(unitPrice * 100) ? formatCurrency(value) : undefined
}

export function formatQuantityValue(value: number): string {
  const formatted = Number(value).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
  return formatted === '-0' ? '0' : formatted
}

/** "2 Nos", "500 g", "1.25 kg": weights and volumes read in their natural size; the rate stays per the product unit. */
export function formatQtyWithUnit(quantity: number, unit?: string | null): string {
  const cleanedUnit = (unit || 'Nos').trim()
  if (measureOf(cleanedUnit)) return formatMeasure(Number(quantity), cleanedUnit)
  return `${formatQuantityValue(quantity)} ${cleanedUnit}`.trim()
}

const two = (value: number) => String(value).padStart(2, '0')

/** "30/11/2026" in the phone's time zone; a text that is not a date is printed as it is. */
export function formatReceiptDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', exchange: 'Exchange credit', voucher: 'Gift voucher' }

const clean = (value: string | null | undefined): string | undefined => String(value ?? '').trim() || undefined

/** GST of each line as saved with the sale; recalculated the till's way only for a line that has none. */
function gstLines(bill: ReceiptBill): Array<{ gstRate: number; taxable: number; tax: number }> {
  const rates = bill.lines.map((line) => Number(line.gstRate) || 0)
  const needs = bill.lines.some((line) => line.taxable === null || line.taxable === undefined || line.tax === null || line.tax === undefined)
  const again = needs
    ? calculateBill(
        bill.lines.map((line, index) => ({ quantity: line.quantity, unitPrice: line.unitPrice, discount: Number(line.discount) || 0, gstSlab: rates[index] })),
        billDiscountFromTotal(Number(bill.discount) || 0, bill.lines.map((line) => ({ discount: Number(line.discount) || 0 }))),
      ).lines
    : []
  return bill.lines.map((line, index) => ({ gstRate: rates[index], taxable: line.taxable ?? again[index].taxable, tax: line.tax ?? again[index].tax }))
}

/**
 * GST per rate for the bill, printed only when the bill has GST. CGST and SGST
 * are the two halves (sale within the state); a bill marked IGST shows one IGST column.
 */
function formatGstSummary(lines: Array<{ gstRate: number; taxable: number; tax: number }>, igst = false): ReceiptData['gstSummary'] {
  const summary = summarizeGstByRate(lines)
  if (!summary.some((row) => row.tax > 0)) return undefined
  if (igst) return summary.map((row) => ({ rate: `${row.rate}%`, taxable: formatCurrency(row.taxable), cgst: '', sgst: '', igst: formatCurrency(row.tax) }))
  return summary.map((row) => ({ rate: `${row.rate}%`, taxable: formatCurrency(row.taxable), cgst: formatCurrency(row.cgst), sgst: formatCurrency(row.sgst) }))
}

/**
 * Everything printed on the receipt, from the bill, the shop and the receipt
 * settings. The old app's rules:
 * - MRP under an item only when above the price; "You saved" = below MRP + the bill's whole discount.
 * - the savings parts only when they say more than the total (more than one, or an offer).
 * - Subtotal = total − round off − tax; the round-off line only when not zero.
 * - GST summary only when the bill has GST.
 * - payment methods only for a split payment (or one part that is exchange credit or a gift voucher).
 * - UPI QR (when switched on and the shop has a valid UPI ID): for the money due, else for what was paid by UPI; none for cash or card.
 * - a customer with a GSTIN, in a shop with a GSTIN, gets a "Tax Invoice".
 */
export function receiptDataFrom(bill: ReceiptBill, shop: ReceiptShop, options: ReceiptOptions = {}): ReceiptData {
  const kind = bill.kind ?? 'sale'
  const nameMode = normalizeProductNameMode(options.productNameMode)
  const total = Number(bill.total) || 0
  const tax = Number(bill.tax) || 0
  const roundOff = Number(bill.roundOff) || 0
  const discount = Number(bill.discount) || 0
  const received = kind === 'sale' ? Number(bill.amountReceived) || 0 : 0
  const due = kind === 'creditNote' ? 0 : kind === 'held' ? total : bill.due ?? Math.max(0, total - received)
  const gstNumber = clean(shop.gstin)
  const buyer = gstNumber && bill.buyer?.gstin ? { gstin: bill.buyer.gstin, address: clean(bill.buyer.address), placeOfSupply: bill.buyer.placeOfSupply } : undefined
  const totalQty = bill.lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0)
  const savingLines = bill.lines.map((line) => ({ quantity: line.quantity, unitPrice: line.unitPrice, mrp: line.mrp, offerName: line.offerName, offerDiscount: line.offerDiscount }))
  const saved = kind === 'creditNote' ? 0 : calculateMrpSavings(savingLines, discount)
  const parts = savingsBreakdown({ lines: savingLines, discount, billOffer: bill.billOffer ?? null, loyaltyDiscount: Number(bill.loyalty?.discount) || 0 })

  // One part is shown only when it is exchange credit or a gift voucher (the rest of the bill was not paid).
  const paid = (bill.payments ?? []).filter((payment) => payment && Number(payment.amount) > 0)
  const showPayments = kind === 'sale' && (paid.length >= 2 || (paid.length === 1 && (options.showPaymentMethod || paid[0].method === 'exchange' || paid[0].method === 'voucher')))
  const change = Number(bill.change) || 0

  let upi: ReceiptUpi | undefined
  const upiId = String(shop.upiId ?? '').trim()
  if (kind === 'sale' && options.upiQr === true && isValidUpiId(upiId)) {
    const amount = billUpiAmount({ due, paymentMethod: bill.paymentMethod, payments: bill.payments, amountReceived: bill.amountReceived, total })
    if (amount > 0) upi = receiptUpiQr(upiId, clean(shop.upiName) || shop.name || '', amount, bill.billNumber)
  }

  let creditNote: ReceiptData['creditNote']
  if (kind === 'creditNote') {
    const note = bill.creditNote ?? {}
    // Store credit: the voucher code and its last day go on the note, so the customer can spend it.
    const refundLabel = note.refundMethod === 'voucher'
      ? `Store credit ${note.voucherCode ?? ''}${note.voucherExpiresOn ? ` (use by ${note.voucherExpiresOn})` : ''}`.trim()
      : `Refund (${PAYMENT_METHOD_LABELS[note.refundMethod ?? ''] ?? note.refundMethod ?? ''})`
    creditNote = {
      against: clean(note.against) ?? 'No bill',
      refundLines: [
        ...(Number(note.dueAdjusted) > 0 ? [{ label: 'Adjusted against due', labelMl: 'കുടിശ്ശികയിൽ കുറച്ചത്', amount: formatCurrency(Number(note.dueAdjusted)) }] : []),
        ...(Number(note.refundAmount) > 0 ? [{ label: refundLabel, labelMl: 'തിരികെ നൽകിയത്', amount: formatCurrency(Number(note.refundAmount)) }] : []),
      ],
    }
  }

  const loyalty = bill.loyalty && kind === 'sale' && (Number(bill.loyalty.redeemed) > 0 || Number(bill.loyalty.earned) > 0)
    ? { redeemed: Number(bill.loyalty.redeemed) || 0, value: formatCurrency(Number(bill.loyalty.discount) || 0), earned: Number(bill.loyalty.earned) || 0, balance: Number(bill.loyalty.balance) || 0 }
    : undefined

  return {
    storeName: clean(shop.name) ?? 'Store',
    address: clean(shop.address),
    phone: clean(shop.phone),
    gstNumber,
    logo: options.logo ?? undefined,
    title: clean(options.title) ?? (kind === 'held' ? 'Held Bill' : buyer ? 'Tax Invoice' : undefined),
    buyer,
    invoiceNumber: bill.billNumber,
    date: formatReceiptDate(bill.date),
    customer: clean(bill.customerName) ?? 'Cash Customer',
    customerPhone: clean(bill.customerPhone),
    itemCount: bill.lines.length,
    totalQty: formatQuantityValue(totalQty),
    items: bill.lines.map((line) => {
      // The Malayalam name is the printed name when the shop chose that and the product has one; it is then not repeated under itself.
      const malayalam = clean(line.nameMl)
      const printed = (nameMode === 'name_ml' && malayalam) || clean(line.name) || 'Product'
      const isReturn = kind === 'creditNote'
      return {
        name: `${printed}${isReturn && line.damaged ? ' (damaged)' : ''}`,
        nameMl: nameMode === 'name_ml' ? undefined : malayalam,
        qty: formatQtyWithUnit(line.quantity, line.unit),
        rate: formatCurrency(isReturn ? (line.quantity > 0 ? line.total / line.quantity : 0) : line.unitPrice),
        total: formatCurrency(line.total),
        mrp: isReturn ? undefined : formatMrp(line.mrp, line.unitPrice),
        hsn: clean(line.hsn),
        offer: !isReturn && line.offerName && Number(line.offerDiscount) > 0 ? `${line.offerName} -${formatCurrency(Number(line.offerDiscount))}` : undefined,
      }
    }),
    loyalty,
    billOffer: kind !== 'creditNote' && bill.billOffer?.name && Number(bill.billOffer.discount) > 0 ? { name: String(bill.billOffer.name), amount: formatCurrency(Number(bill.billOffer.discount)) } : undefined,
    gstSummary: formatGstSummary(gstLines(bill), bill.igst === true),
    subtotal: formatCurrency(total - roundOff - tax),
    tax: formatCurrency(tax),
    roundOff: formatRoundOff(roundOff),
    total: formatCurrency(total),
    saved: saved > 0 ? formatCurrency(saved) : undefined,
    savingsParts: saved > 0 && showSavingsParts(parts) ? parts.map((part) => ({ ...part, amount: formatCurrency(part.amount) })) : undefined,
    comingSoon: kind === 'sale' && options.comingSoon?.length ? [...options.comingSoon] : undefined,
    received: formatCurrency(received),
    payments: showPayments ? paid.map((payment) => ({ method: PAYMENT_METHOD_LABELS[payment.method] ?? payment.method, amount: formatCurrency(Number(payment.amount) || 0) })) : undefined,
    cashGiven: kind === 'sale' && change > 0 && Number(bill.cashGiven) > 0 ? formatCurrency(Number(bill.cashGiven)) : undefined,
    change: kind === 'sale' && change > 0 && Number(bill.cashGiven) > 0 ? formatCurrency(change) : undefined,
    upiRef: kind === 'sale' ? clean(bill.upiRef) : undefined,
    due: formatCurrency(due),
    footer: clean(options.footer),
    language: normalizeReceiptLanguage(options.language),
    paperWidth: normalizePaperWidth(options.paperWidth),
    upi,
    creditNote,
  }
}

/* ------------------------------------------------------------------ */
/* Layout                                                               */
/* ------------------------------------------------------------------ */

const right = (text: string, width: number | 'auto' = 'auto'): RowCell => ({ text, width, align: 'right' })

/**
 * The receipt as blocks, laid out like the old "Preview Thermal Receipt":
 * shop header, title, number and date, Bill To, numbered items, item count,
 * totals, "You saved", GST summary, footer, received and due, points, UPI QR,
 * coming offers, thank-you line, cut.
 *
 * 80 mm: # | Item | Qty | Rate | Amt columns. 58 mm: the name on one line and
 * "qty x rate ... amount" under it. Labels and item names follow
 * `data.language`; any line with Malayalam is drawn as an image when encoded.
 */
export function buildReceiptDocument(data: ReceiptData): PrintDocument {
  const language: ReceiptLanguage = data.language ?? 'en'
  const paperWidth = normalizePaperWidth(data.paperWidth)
  const columns = paperColumns(paperWidth)
  const narrow = paperWidth === 58
  const blocks: PrintBlock[] = []
  const label = (key: ReceiptLabelKey) => receiptLabel(key, language)
  const offerWord = language === 'ml' ? RECEIPT_LABELS.offer[1] : RECEIPT_LABELS.offer[0]
  const rule = () => blocks.push({ kind: 'rule' })
  const centre = (text: string, bold = false) => blocks.push({ kind: 'text', text, align: 'center', bold })
  const pair = (left: string, value: string, style: { bold?: boolean; size?: 'tall'; indent?: number } = {}) =>
    blocks.push({ kind: 'row', cells: [...(style.indent ? [{ text: '', width: style.indent }] : []), { text: left }, right(value)], bold: style.bold, size: style.size })

  // Header
  if (data.logo) blocks.push({ kind: 'image', image: data.logo, align: 'center' })
  blocks.push({ kind: 'text', text: data.storeName, align: 'center', bold: true, size: [...data.storeName].length <= columns / 2 ? 'double' : 'tall' })
  if (data.address) centre(data.address)
  if (data.phone) centre(`${label('phone')}: ${data.phone}`)
  if (data.gstNumber) centre(`GSTIN: ${data.gstNumber}`)
  rule()
  centre(data.creditNote ? label('creditNote') : !data.title || data.title === 'Invoice' ? label('invoice') : data.title, true)
  pair(`${label('no')}: ${data.invoiceNumber}`, data.date)
  if (data.creditNote) blocks.push({ kind: 'text', text: `${label('against')}: ${data.creditNote.against}` })
  blocks.push({ kind: 'text', text: `${label('billTo')}: ${data.customer}`, bold: true })
  if (data.customerPhone) blocks.push({ kind: 'text', text: `${label('mobile')}: ${data.customerPhone}` })
  if (data.buyer) {
    // B2B: the buyer's details a Tax Invoice needs (statutory terms in English).
    if (data.buyer.address) blocks.push({ kind: 'text', text: data.buyer.address })
    blocks.push({ kind: 'text', text: `GSTIN: ${data.buyer.gstin}`, bold: true })
    blocks.push({ kind: 'text', text: `Place of supply: ${data.buyer.placeOfSupply}` })
  }
  rule()

  // Items
  const NO = 3
  const QTY = 8
  const RATE = 8
  const AMT = 9
  const heading = (index: 0 | 1) => {
    const word = (key: ReceiptLabelKey) => RECEIPT_LABELS[key][index]
    blocks.push({
      kind: 'row',
      bold: true,
      cells: narrow
        ? [{ text: '#', width: NO }, { text: word('item') }, right(word('amount'), AMT)]
        : [{ text: '#', width: NO }, { text: word('item') }, right(word('qty'), QTY), right(word('rate'), RATE), right(word('amount'), AMT)],
    })
  }
  // In "both" the Malayalam headings go on their own line under the English ones.
  if (language !== 'ml') heading(0)
  if (language !== 'en') heading(1)
  const under = (text: string, bold = false) => blocks.push({ kind: 'row', bold, cells: [{ text: '', width: NO }, { text }] })
  data.items.forEach((item, index) => {
    const nameMl = item.nameMl?.trim()
    const name = language === 'ml' && nameMl ? nameMl : item.name
    if (narrow) blocks.push({ kind: 'row', cells: [{ text: String(index + 1), width: NO }, { text: name }] })
    else blocks.push({ kind: 'row', cells: [{ text: String(index + 1), width: NO }, { text: name }, right(item.qty, QTY), right(item.rate, RATE), right(item.total, AMT)] })
    if (language === 'both' && nameMl) under(nameMl)
    // "MRP" and "HSN" are printed in English on bilingual bills: they are short and widely read.
    const notes = [item.hsn ? `HSN ${item.hsn}` : '', item.mrp ? `${language === 'ml' ? RECEIPT_LABELS.mrp[1] : 'MRP'} ${item.mrp}` : ''].filter(Boolean)
    if (notes.length) under(notes.join(' · '))
    if (item.offer) under(`${offerWord}: ${item.offer}`, true)
    if (narrow) blocks.push({ kind: 'row', cells: [{ text: '', width: NO }, { text: `${item.qty} x ${item.rate}` }, right(item.total)] })
  })
  rule()

  // Totals
  if (language === 'both') {
    // Both labels in two languages do not fit on one line, so "both" gives each its own row.
    pair(label('items'), String(data.itemCount), { bold: true })
    pair(label('totalQty'), data.totalQty, { bold: true })
  } else {
    pair(`${label('items')}: ${data.itemCount}`, `${label('totalQty')}: ${data.totalQty}`, { bold: true })
  }
  pair(label('subtotal'), data.subtotal)
  if (Number(data.tax) > 0) pair(label('tax'), data.tax)
  if (data.billOffer) pair(`${offerWord}: ${data.billOffer.name}`, `-${data.billOffer.amount}`)
  if (data.loyalty?.redeemed) pair(`${label('pointsUsed')} (${data.loyalty.redeemed})`, `-${data.loyalty.value}`)
  if (data.roundOff) pair(label('roundOff'), data.roundOff)
  pair(label('total'), `₹${data.total}`, { bold: true, size: 'tall' })
  if (data.saved) pair(label('saved'), `₹${data.saved}`, { bold: true })
  for (const part of data.savingsParts ?? []) {
    const name = part.kind === 'offer' ? `${offerWord}: ${part.name ?? ''}` : label(part.kind === 'mrp' ? 'belowMrp' : part.kind)
    pair(name, part.amount, { indent: 2 })
  }

  // GST summary by rate; the statutory terms stay in English in every language.
  if (data.gstSummary?.length) {
    const widths = narrow ? [6, 10, 8, 8] : [8, 14, 13, 13]
    const gstRow = (cells: string[], bold = false) =>
      blocks.push({ kind: 'row', bold, cells: cells.map((text, index) => (index === 0 ? { text, width: widths[0] } : right(text, cells.length === 3 && index === 2 ? widths[2] + widths[3] : widths[index]))) })
    rule()
    if (data.gstSummary[0].igst !== undefined) {
      gstRow(['GST%', 'Taxable', 'IGST'], true)
      for (const row of data.gstSummary) gstRow([row.rate, row.taxable, row.igst ?? ''])
    } else {
      gstRow(['GST%', 'Taxable', 'CGST', 'SGST'], true)
      for (const row of data.gstSummary) gstRow([row.rate, row.taxable, row.cgst, row.sgst])
    }
  }

  if (data.footer) {
    rule()
    centre(data.footer)
  }
  rule()

  // Money: how a credit note went back, or received and due.
  if (data.creditNote) {
    for (const refund of data.creditNote.refundLines) {
      const text = language === 'en' || !refund.labelMl ? refund.label : language === 'ml' ? refund.labelMl : `${refund.label} / ${refund.labelMl}`
      pair(text, refund.amount, { bold: true })
    }
  } else {
    pair(label('received'), data.received)
    for (const payment of data.payments ?? []) pair(payment.method, payment.amount, { indent: 2 })
    if (data.cashGiven && data.change) {
      pair(label('cashGiven'), data.cashGiven, { indent: 2 })
      pair(label('change'), data.change, { indent: 2 })
    }
    pair(label('due'), data.due, { bold: true })
    if (data.upiRef) pair('UPI ref', data.upiRef, { indent: 2 })
  }
  if (data.loyalty && (data.loyalty.earned > 0 || data.loyalty.redeemed > 0)) {
    rule()
    if (data.loyalty.earned > 0) pair(label('pointsEarned'), `+${data.loyalty.earned}`)
    pair(label('pointsBalance'), String(data.loyalty.balance), { bold: true })
  }
  if (data.upi && !data.creditNote) {
    rule()
    centre(`Scan to pay ₹${data.upi.amount} by UPI`, true)
    blocks.push({ kind: 'qr', data: data.upi.link })
    centre(data.upi.upiId)
  }
  if (data.comingSoon?.length && !data.creditNote) {
    rule()
    centre(label('comingSoon'), true)
    for (const offer of data.comingSoon) centre(offer)
  }
  rule()
  if (language !== 'ml') centre(RECEIPT_LABELS.thanks[0])
  if (language !== 'en') centre(RECEIPT_LABELS.thanks[1])
  blocks.push({ kind: 'cut' })
  return { paperWidth, blocks }
}

/** The receipt for a bill, ready to encode: receiptDataFrom() then buildReceiptDocument(). */
export function buildReceipt(bill: ReceiptBill, shop: ReceiptShop, options: ReceiptOptions = {}): PrintDocument {
  return buildReceiptDocument(receiptDataFrom(bill, shop, options))
}
