/**
 * Credit limit per customer. A limit of 0 means "no limit set" (the shop has
 * not decided one), so credit works as before; a limit above 0 is checked on
 * every sale that leaves money owed.
 */

export interface CreditCustomer {
  creditLimit?: number | null
  outstandingBalance?: number | null
}

export interface CreditCheck {
  /** 0 = no limit set. */
  limit: number
  /** Owed before this bill. */
  owes: number
  /** Owed after this bill. */
  after: number
  /** How far `after` is above the limit (0 when within it or no limit). */
  overBy: number
  overLimit: boolean
}

const money = (value: unknown) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}

/** What this bill does to the customer's credit. `newDue` is what this bill leaves unpaid. */
export function creditCheck(customer: CreditCustomer | null | undefined, newDue: number): CreditCheck {
  const limit = Math.max(0, money(customer?.creditLimit))
  const owes = Math.max(0, money(customer?.outstandingBalance))
  const due = Math.max(0, money(newDue))
  const after = money(owes + due)
  const overBy = limit > 0 && due > 0 && after > limit ? money(after - limit) : 0
  return { limit, owes, after, overBy, overLimit: overBy > 0 }
}

/** One line for the till: "Owes ₹1,069.50 of ₹10,000 · after this bill ₹1,500". */
export function creditSummary(check: CreditCheck): string {
  const rupees = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  if (check.limit <= 0) return check.owes > 0 ? `Owes ${rupees(check.owes)} · no credit limit set` : 'No credit limit set'
  const base = `Owes ${rupees(check.owes)} of ${rupees(check.limit)} limit · after this bill ${rupees(check.after)}`
  return check.overLimit ? `${base} (${rupees(check.overBy)} over the limit)` : base
}
