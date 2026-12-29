/**
 * Customers and Suppliers pages: helpers that do not touch the database
 * (avatar colour, credit bar, the next 7 days of supplier payments, quick amounts).
 */
import type { SupplierDue } from './supplierDue'

/** One of 6 avatar colours, the same for the same name every time. */
export function avatarTone(name: string): number {
  let hash = 0
  for (const char of name.trim().toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hash % 6
}

export interface CreditUse {
  /** Share of the limit owed, 0–100 (capped); 0 without a limit. */
  percent: number
  tone: 'none' | 'ok' | 'warn' | 'bad'
}

/** Credit bar: amber from 80% of the limit, red over it; "none" when nothing is owed. */
export function creditUse(owesInput: unknown, limitInput: unknown): CreditUse {
  const owes = Number(owesInput) || 0
  const limit = Number(limitInput) || 0
  if (!(owes > 0.004)) return { percent: 0, tone: 'none' }
  if (!(limit > 0)) return { percent: 0, tone: 'ok' }
  const percent = Math.min(100, Math.round((owes / limit) * 100))
  return { percent, tone: owes > limit + 0.004 ? 'bad' : percent >= 80 ? 'warn' : 'ok' }
}

export interface DueDay {
  /** 'late' or the day (YYYY-MM-DD). */
  key: string
  label: string
  amount: number
  count: number
  late: boolean
}

const pad = (value: number) => String(value).padStart(2, '0')
const dayKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/**
 * Suppliers to pay in the next `days` days, by the day their oldest unpaid bill
 * falls due, with what is already late first. Amounts are what each supplier is owed.
 */
export function dueDays(rows: Array<{ due: SupplierDue; owed: number }>, today: Date = new Date(), days = 7): DueDay[] {
  const out: DueDay[] = [{ key: 'late', label: 'Overdue', amount: 0, count: 0, late: true }]
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  for (let index = 0; index < days; index += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    out.push({
      key: dayKey(date),
      label: index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' }),
      amount: 0,
      count: 0,
      late: false,
    })
  }
  const byKey = new Map(out.map((day) => [day.key, day]))
  for (const row of rows) {
    if (!(row.owed > 0.004)) continue
    const bucket = row.due.state === 'late' ? byKey.get('late') : row.due.dueDate ? byKey.get(row.due.dueDate) : undefined
    if (!bucket) continue
    bucket.amount = Math.round((bucket.amount + row.owed) * 100) / 100
    bucket.count += 1
  }
  return out
}

/** Buttons under an amount box: the full amount, half, and round sums below it. */
export function quickAmounts(due: number): Array<{ label: string; value: number }> {
  if (!(due > 0.004)) return []
  const list = [{ label: 'Full', value: Math.round(due * 100) / 100 }]
  if (due >= 2) list.push({ label: 'Half', value: Math.round(due * 50) / 100 })
  for (const value of [500, 1000, 2000]) if (value < due) list.push({ label: `₹${value.toLocaleString('en-IN')}`, value })
  return list
}
