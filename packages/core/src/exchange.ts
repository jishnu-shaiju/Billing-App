import { fromPaise, toPaise } from './billing'

/** Items being returned in an exchange, chosen on the sales screen and saved with the new bill. */
export interface PendingExchange {
  invoiceId: number
  invoiceNumber: string
  /** damaged: written off instead of going back on the shelf. */
  lines: Array<{ invoiceItemId: number; quantity: number; name: string; damaged?: boolean }>
  /** Credit the return gives (after any money still due on the old bill). */
  credit: number
  /** How credit left over after the new bill is paid back. */
  refundMethod: 'cash' | 'upi' | 'card'
  reason: string
}

/**
 * How exchange credit meets the new bill: it pays the bill first, the
 * customer pays what is left, and credit worth more than the bill is paid back.
 */
export function exchangeSplit(billTotal: number, credit: number): { applied: number; toPay: number; refund: number } {
  const totalPaise = Math.max(toPaise(Number(billTotal) || 0), 0)
  const creditPaise = Math.max(toPaise(Number(credit) || 0), 0)
  const appliedPaise = Math.min(totalPaise, creditPaise)
  return { applied: fromPaise(appliedPaise), toPay: fromPaise(totalPaise - appliedPaise), refund: fromPaise(creditPaise - appliedPaise) }
}

/** Quantity typed for a returned line: a number from 0 to what can still be returned (up to 3 decimals). */
export function exchangeQtyError(text: string, returnable: number): string | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0 || !/^\d*(\.\d{0,3})?$/.test(trimmed)) return 'Enter a quantity.'
  if (value > returnable + 1e-9) return `Only ${returnable} can be returned.`
  return null
}
