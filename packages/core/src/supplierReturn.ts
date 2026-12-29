/*
 * Goods sent back to a supplier (damaged, expired, wrong or too many), and
 * the debit note that goes with them.
 *
 * A return takes the goods out of stock. What they cost either comes off
 * what the shop owes the supplier ("credit"), or the supplier pays it back
 * ("refund"), which leaves what is owed as it was.
 */

export const SUPPLIER_RETURN_REASONS = ['Damaged', 'Expired', 'Wrong item', 'Too many sent', 'Poor quality', 'Other'] as const
export type SupplierReturnSettlement = 'credit' | 'refund'
export const SUPPLIER_REFUND_METHODS = ['cash', 'upi', 'bank', 'cheque'] as const
export const MAX_SUPPLIER_RETURN_LINES = 200

export interface SupplierReturnLineInput { productId: number; quantity: number; purchasePrice?: number; gstSlab?: number }

export interface SupplierReturnInput {
  supplierId: number
  /** The purchase the goods came with; null = goods from older or unknown purchases. */
  purchaseId?: number | null
  reason: string
  notes?: string
  settlement: SupplierReturnSettlement
  /** How the supplier paid the money back (refund only). */
  refundMethod?: string
  lines: SupplierReturnLineInput[]
}

export interface SupplierReturnItem {
  id: number
  productId: number
  productName: string
  unit: string
  quantity: number
  purchasePrice: number
  gstSlab: number
  /** Quantity × price with GST. */
  total: number
}

export interface SupplierReturn {
  id: number
  returnNumber: string
  supplierId: number
  supplierName: string
  purchaseId: number | null
  /** The purchase's own number and the supplier's bill number, when the return names a purchase. */
  purchaseNumber: string
  supplierBillNo: string
  returnDate: string
  reason: string
  notes: string
  settlement: SupplierReturnSettlement
  refundMethod: string
  /** Before GST. */
  subtotal: number
  tax: number
  total: number
  createdBy: string
  createdAt: string
  items: SupplierReturnItem[]
}

/** A line of a purchase with what can still be sent back from it. */
export interface ReturnableLine {
  productId: number
  productName: string
  unit: string
  purchasePrice: number
  gstSlab: number
  bought: number
  alreadyReturned: number
  stockQty: number
  /** The most that can go back now: not more than was bought and is left, nor more than is in stock. */
  canReturn: number
}

const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100

/** The money of one returned line: before GST, the GST, and the two together. */
export function returnLineMoney(quantity: number, purchasePrice: number, gstSlab: number): { taxable: number; tax: number; total: number } {
  const taxable = round2(quantity * purchasePrice)
  const tax = round2(taxable * (Number(gstSlab) || 0) / 100)
  return { taxable, tax, total: round2(taxable + tax) }
}

export function returnTotals(lines: Array<{ quantity: number; purchasePrice: number; gstSlab: number }>): { subtotal: number; tax: number; total: number } {
  let subtotal = 0
  let tax = 0
  for (const line of lines) {
    const money = returnLineMoney(line.quantity, line.purchasePrice, line.gstSlab)
    subtotal += money.taxable
    tax += money.tax
  }
  return { subtotal: round2(subtotal), tax: round2(tax), total: round2(subtotal + tax) }
}

/** "DN-00012": the number printed on the debit note. */
export const supplierReturnNumber = (sequence: number): string => `DN-${String(sequence).padStart(5, '0')}`
