/**
 * Sales screen: a Cashier's bill discount above a share of the bill needs a
 * Manager or Admin to approve it there and then (Settings › Billing & tax).
 */
export const DEFAULT_DISCOUNT_APPROVAL_PERCENT = 10
/** How long an approval can wait for the bill to be saved. */
export const APPROVAL_TTL_MS = 10 * 60 * 1000

/** The bill before discounts: each line's quantity × price. */
export function grossOfLines(lines: Array<{ quantity: number; unitPrice: number }>): number {
  return Math.round(lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0), 0) * 100) / 100
}

/** True when this discount is above the limit (limit 0 = never ask). */
export function discountNeedsApproval(discount: number, gross: number, limitPercent: number): boolean {
  if (!(limitPercent > 0) || !(discount > 0)) return false
  if (!(gross > 0)) return true
  return Math.round(discount * 100) > Math.round((gross * limitPercent) / 100 * 100)
}

/** The discount as a whole-number % of the bill, for messages. */
export function discountPercent(discount: number, gross: number): number {
  return gross > 0 ? Math.round((discount / gross) * 1000) / 10 : 100
}

export interface DiscountApproval {
  cashierId: number
  approverId: number
  approverName: string
  /** The largest discount (₹) approved. */
  amount: number
  expiresAt: number
}

/** Kept in the main process: approvals given at this till, used once by the next bill saved. */
export class DiscountApprovals {
  private readonly approvals = new Map<number, DiscountApproval>()

  constructor(private readonly now: () => number = Date.now) {}

  grant(approval: Omit<DiscountApproval, 'expiresAt'>): DiscountApproval {
    const entry = { ...approval, expiresAt: this.now() + APPROVAL_TTL_MS }
    this.approvals.set(approval.cashierId, entry)
    return entry
  }

  /** Uses up the cashier's approval when it covers this discount; null when there is none. */
  take(cashierId: number, discount: number): DiscountApproval | null {
    const entry = this.approvals.get(cashierId)
    if (!entry) return null
    if (entry.expiresAt <= this.now()) {
      this.approvals.delete(cashierId)
      return null
    }
    if (Math.round(discount * 100) > Math.round(entry.amount * 100)) return null
    this.approvals.delete(cashierId)
    return entry
  }

  clear(cashierId: number) {
    this.approvals.delete(cashierId)
  }
}
