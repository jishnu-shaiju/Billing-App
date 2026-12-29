import { fromPaise, roundQty, toPaise } from './billing'

/*
 * Removed items ("voids"): a line taken off a bill after it was scanned, a
 * whole bill cleared, or a quantity lowered before the bill was saved. Each is
 * recorded with who did it and why, because removing a scanned item after the
 * customer has paid is a common way for money to go missing at a till.
 */

/**
 * Turned off for now: items come off the bill straight away, nothing is asked
 * or recorded, and the Settings field is hidden. Set to true to turn it back on
 * (the table, reports and Manager check are all still in place).
 */
export const VOID_REASONS_ENABLED = false

/** line = one item taken off; bill = the whole bill cleared; reduced = a quantity lowered (recorded when the bill is saved or held). */
export type VoidKind = 'line' | 'bill' | 'reduced'

export const VOID_REASONS = ['Scanned by mistake', 'Customer changed mind', 'Price too high for customer', 'Damaged item', 'Other'] as const

/** A Cashier removing items worth at least this much needs a Manager or Admin (0 = never ask). */
export const DEFAULT_VOID_APPROVAL_AMOUNT = 200
export const MAX_VOID_APPROVAL_AMOUNT = 100_000
/** Closing the day short or over by more than this (₹) needs a reason (and a Manager for a Cashier). */
export const DEFAULT_CASH_DIFFERENCE_LIMIT = 50
export const MAX_CASH_DIFFERENCE_LIMIT = 100_000
/** Remind to move cash to the safe when the drawer holds more than this (₹). */
export const DEFAULT_DRAWER_CASH_LIMIT = 10_000
export const MAX_DRAWER_CASH_LIMIT = 10_000_000
/** The cash-out reason that marks money moved from the drawer to the safe. */
export const SAFE_DROP_REASON = 'Safe drop'
export const isSafeDrop = (reason: string | null | undefined) => String(reason ?? '').trim().toLowerCase() === SAFE_DROP_REASON.toLowerCase()

export interface VoidItem {
  productId: number
  name: string
  quantity: number
  unitPrice: number
}

export interface VoidInput {
  kind: VoidKind
  items: VoidItem[]
  reason: string
  /** The saved bill the reduction belongs to, when there is one. */
  invoiceId?: number
}

const MAX_ITEMS = 500

/** Value of the removed items at their selling price. */
export function voidValue(items: Array<{ quantity: number; unitPrice: number }>): number {
  return fromPaise(items.reduce((sum, item) => sum + Math.round(roundQty(Number(item.quantity) || 0) * toPaise(Number(item.unitPrice) || 0)), 0))
}

/** Does this removal need a Manager? Reductions are only recorded, never stopped. */
export function voidNeedsApproval(kind: VoidKind, value: number, limit: number): boolean {
  return kind !== 'reduced' && limit > 0 && toPaise(value) >= toPaise(limit)
}

/** The reason as stored: one of the listed reasons, or "Other: <text>". */
export function voidReasonText(choice: string, other: string): string | null {
  if (!(VOID_REASONS as readonly string[]).includes(choice)) return null
  if (choice !== 'Other') return choice
  const text = other.trim().replace(/\s+/g, ' ').slice(0, 120)
  return text ? `Other: ${text}` : null
}

/** Checks what the till sends; throws a message the cashier can act on. */
export function parseVoidInput(raw: unknown): VoidInput {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const kind = value.kind
  if (kind !== 'line' && kind !== 'bill' && kind !== 'reduced') throw new Error('Unknown kind of removal.')
  if (!Array.isArray(value.items) || value.items.length === 0 || value.items.length > MAX_ITEMS) throw new Error('There is nothing to remove.')
  const items = value.items.map((entry) => {
    const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
    const quantity = roundQty(Number(item.quantity))
    const unitPrice = Number(item.unitPrice)
    const productId = Number(item.productId)
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 100) : ''
    if (!Number.isFinite(productId) || !name) throw new Error('A removed item has no name.')
    if (!(quantity > 0) || quantity > 100_000) throw new Error(`Invalid quantity for ${name}.`)
    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 10_000_000) throw new Error(`Invalid price for ${name}.`)
    return { productId: Math.trunc(productId), name, quantity, unitPrice: fromPaise(toPaise(unitPrice)) }
  })
  const reason = typeof value.reason === 'string' ? value.reason.trim().slice(0, 130) : ''
  if (kind !== 'reduced') {
    const listed = (VOID_REASONS as readonly string[]).includes(reason) && reason !== 'Other'
    if (!listed && !/^Other: \S/.test(reason)) throw new Error('Choose why the items are being removed.')
  }
  const invoiceId = Number(value.invoiceId)
  return { kind, items, reason: kind === 'reduced' ? reason || 'Quantity lowered before saving' : reason, ...(Number.isInteger(invoiceId) && invoiceId > 0 ? { invoiceId } : {}) }
}

/**
 * Lines whose quantity was lowered since they were first added: the
 * difference, for recording when the bill is saved or held.
 */
export function reductionsOf(highest: Map<number, number>, cart: Array<{ productId: number; quantity: number; name: string; unitPrice: number }>): VoidItem[] {
  const result: VoidItem[] = []
  for (const line of cart) {
    const most = highest.get(line.productId)
    if (most === undefined) continue
    const lowered = roundQty(most - line.quantity)
    if (lowered > 0) result.push({ productId: line.productId, name: line.name, quantity: lowered, unitPrice: line.unitPrice })
  }
  return result
}
