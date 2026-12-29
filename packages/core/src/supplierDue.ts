/**
 * Suppliers: which bill is the oldest still unpaid, and when it falls due.
 * Payments are counted against the oldest bills first (the opening balance
 * before any bill), the usual way a running account is settled.
 */

export interface DueBill {
  /** YYYY-MM-DD; null for the opening balance (owed from before). */
  date: string | null
  amount: number
}

/** The date of the oldest bill not fully covered by `paid`, or 'opening', or null when nothing is owed. */
export function oldestUnpaid(bills: DueBill[], paid: number): string | 'opening' | null {
  let left = Math.round(Math.max(0, Number(paid) || 0) * 100)
  const sorted = bills.slice().sort((a, b) => (a.date === null ? -1 : b.date === null ? 1 : a.date.localeCompare(b.date)))
  for (const bill of sorted) {
    const amount = Math.round((Number(bill.amount) || 0) * 100)
    if (amount <= 0) continue
    if (left >= amount) {
      left -= amount
      continue
    }
    return bill.date ?? 'opening'
  }
  return null
}

export type DueState = 'none' | 'no-terms' | 'ok' | 'soon' | 'late'

export interface SupplierDue {
  state: DueState
  /** Days until due (negative = late); null without terms. */
  days: number | null
  dueDate: string | null
  label: string
}

const dayMs = 86_400_000
const toUtc = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))

/**
 * When the oldest unpaid bill is due: its date + the supplier's payment days.
 * "Soon" is within 3 days. The opening balance is treated as due now.
 */
export function supplierDue(oldest: string | 'opening' | null, balance: number, paymentDays: number, today = new Date()): SupplierDue {
  if (!(balance > 0.004) || !oldest) return { state: 'none', days: null, dueDate: null, label: '—' }
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  if (oldest === 'opening') return { state: 'late', days: 0, dueDate: null, label: 'Opening balance due' }
  const since = Math.round((now - toUtc(oldest)) / dayMs)
  if (!(paymentDays > 0)) return { state: 'no-terms', days: null, dueDate: null, label: since <= 0 ? 'Owed since today' : `Owed for ${since} day${since === 1 ? '' : 's'}` }
  const due = toUtc(oldest) + paymentDays * dayMs
  const days = Math.round((due - now) / dayMs)
  const dueDate = new Date(due).toISOString().slice(0, 10)
  if (days < 0) return { state: 'late', days, dueDate, label: `${-days} day${days === -1 ? '' : 's'} late` }
  if (days === 0) return { state: 'soon', days, dueDate, label: 'Due today' }
  return { state: days <= 3 ? 'soon' : 'ok', days, dueDate, label: `Due in ${days} day${days === 1 ? '' : 's'}` }
}

/* ---- Problems on a supplier record (tags on the Suppliers page) ---- */

/** Words that do not tell two suppliers apart: "Fresh Farms Pvt Ltd" = "fresh farms". */
const FILLER = /\b(pvt|private|ltd|limited|llp|co|company|and|traders|trading|agencies|agency|enterprises|distributors|the|m\/s|ms)\b/g

/** The name with case, punctuation and company words removed. */
export function supplierNameKey(name: unknown): string {
  return String(name ?? '').toLowerCase().replace(/&/g, ' ').replace(/m\/s/g, ' ').replace(/[^a-z0-9\s]/g, ' ').replace(FILLER, ' ').replace(/\s+/g, '')
}

/** Name keys used by more than one supplier. */
export function similarSupplierNames(suppliers: Array<{ name: string }>): Set<string> {
  const seen = new Map<string, number>()
  for (const supplier of suppliers) {
    const key = supplierNameKey(supplier.name)
    if (key) seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  return new Set(Array.from(seen.entries()).filter(([, n]) => n > 1).map(([key]) => key))
}

export interface SupplierIssue {
  code: 'similar-name' | 'no-contact' | 'no-gstin'
  label: string
  severity: 'warn' | 'info'
}

export function supplierIssues(
  supplier: { name: string; phone?: string | null; email?: string | null; gstin?: string | null },
  similar?: Set<string>,
): SupplierIssue[] {
  const issues: SupplierIssue[] = []
  if (similar?.has(supplierNameKey(supplier.name))) issues.push({ code: 'similar-name', label: 'Similar name', severity: 'warn' })
  if (!String(supplier.phone ?? '').trim() && !String(supplier.email ?? '').trim()) issues.push({ code: 'no-contact', label: 'No contact', severity: 'warn' })
  if (!String(supplier.gstin ?? '').trim()) issues.push({ code: 'no-gstin', label: 'No GSTIN', severity: 'info' })
  return issues
}
