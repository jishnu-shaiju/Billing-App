/*
 * The "scan to pay" QR on a bill. Taken from the old app's src/main/upiQr.ts;
 * the pay link itself is made by @shop/core/upi.
 */
import { upiPayLink } from '@shop/core/upi'

/** What the receipt needs to print the pay QR. */
export interface ReceiptUpi {
  upiId: string
  /** The amount asked for, "100.00". */
  amount: string
  /** The upi://pay link the QR holds. */
  link: string
}

/** "Scan to pay" block for a receipt: the QR asks the customer's UPI app for this amount. */
export function receiptUpiQr(upiId: string, payeeName: string, amount: number, note: string): ReceiptUpi {
  return { upiId, amount: amount.toFixed(2), link: upiPayLink(upiId, payeeName || upiId, amount, note) }
}

/**
 * The amount the bill's UPI QR asks for: the money still due; otherwise what
 * was paid by UPI (the customer scans the bill to pay). Bills paid fully by
 * cash or card get no QR (0), so nobody pays twice.
 */
export function billUpiAmount(bill: {
  due: number
  /** 'cash', 'upi', 'card', ... or 'split'. */
  paymentMethod?: string | null
  /** The parts of a split payment. */
  payments?: Array<{ method: string; amount: number }> | null
  amountReceived?: number | null
  total: number
}): number {
  const paise = (value: number) => Math.max(0, Math.round((Number(value) || 0) * 100))
  if (paise(bill.due) > 0) return paise(bill.due) / 100
  if (bill.paymentMethod === 'upi') return Math.min(paise(bill.amountReceived ?? bill.total), paise(bill.total)) / 100
  if (Array.isArray(bill.payments)) return bill.payments.filter((part) => part?.method === 'upi').reduce((sum, part) => sum + paise(Number(part.amount)), 0) / 100
  return 0
}
