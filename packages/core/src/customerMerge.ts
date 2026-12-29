/**
 * Merging duplicate customers: one record is kept, the others are folded into
 * it. Bills, payments, returns, points and orders move to the kept record;
 * money owed and loyalty points add up; empty details on the kept record are
 * filled from the others. The planning is here (pure, tested); the main
 * process moves the records in one transaction.
 */
import { isWalkIn } from './customerHealth'

export interface MergeCustomer {
  id: number
  name: string
  phone?: string | null
  email?: string | null
  gstNumber?: string | null
  address?: string | null
  area?: string | null
  deliveryNotes?: string | null
  notes?: string | null
  creditLimit?: number | null
  outstandingBalance?: number | null
  loyaltyPoints?: number | null
}

/** Text fields filled on the kept record when it has none. */
export const MERGE_FILL_FIELDS = ['phone', 'email', 'gstNumber', 'address', 'area', 'deliveryNotes'] as const

export interface MergePlan {
  keepId: number
  removeIds: number[]
  /** New values for the kept record. */
  set: {
    outstandingBalance: number
    loyaltyPoints: number
    creditLimit: number
    notes: string | null
  } & Partial<Record<(typeof MERGE_FILL_FIELDS)[number], string>>
}

const text = (value: unknown) => String(value ?? '').trim()
const money = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100

/** Why these customers cannot be merged, or null. */
export function mergeError(keep: MergeCustomer | undefined, others: MergeCustomer[]): string | null {
  if (!keep) return 'Choose the customer to keep.'
  if (!others.length) return 'Choose at least two customers to merge.'
  if (others.some((other) => other.id === keep.id)) return 'The kept customer is also in the list to merge.'
  if ([keep, ...others].some((customer) => isWalkIn(customer.name))) return 'The walk-in customer cannot be merged.'
  return null
}

export function planCustomerMerge(keep: MergeCustomer, others: MergeCustomer[]): MergePlan {
  const problem = mergeError(keep, others)
  if (problem) throw new Error(problem)
  const all = [keep, ...others]
  const set: MergePlan['set'] = {
    outstandingBalance: money(all.reduce((sum, customer) => sum + money(customer.outstandingBalance), 0)),
    loyaltyPoints: all.reduce((sum, customer) => sum + Math.max(0, Math.round(Number(customer.loyaltyPoints) || 0)), 0),
    // The highest limit any of them had (0 = no limit set stays 0 only if all were 0).
    creditLimit: Math.max(...all.map((customer) => money(customer.creditLimit))),
    notes: Array.from(new Set(all.map((customer) => text(customer.notes)).filter(Boolean))).join('\n') || null,
  }
  for (const field of MERGE_FILL_FIELDS) {
    if (text(keep[field])) continue
    const found = others.map((other) => text(other[field])).find(Boolean)
    if (found) set[field] = found
  }
  return { keepId: keep.id, removeIds: others.map((other) => other.id), set }
}
