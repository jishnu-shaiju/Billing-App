/*
 * Cashier speed for the end-of-day report: how long a bill takes from the
 * first item going on it to the sale being saved. The middle value (median)
 * is used, so a bill left open while a customer fetched something does not
 * spoil the figure; bills open for more than 30 minutes are left out.
 */

export interface BillTiming {
  cashier: string | null
  /** When the first item went on the bill (ISO), or null for bills made before this was recorded. */
  startedAt: string | null
  /** When the sale was saved (ISO). */
  savedAt: string
  items: number
}

export interface CashierSpeed {
  cashier: string
  bills: number
  /** Bills with a start time (the speed figures use only these). */
  timedBills: number
  items: number
  /** Median seconds per bill, or null when no bill was timed. */
  medianSeconds: number | null
  /** Items scanned per minute over the timed bills, or null. */
  itemsPerMinute: number | null
}

export const LONGEST_BILL_SECONDS = 30 * 60

const median = (values: number[]) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function cashierSpeed(bills: BillTiming[]): CashierSpeed[] {
  const byCashier = new Map<string, { bills: number; items: number; seconds: number[]; timedItems: number }>()
  for (const bill of bills) {
    const name = String(bill.cashier ?? '').trim() || 'Unknown'
    const entry = byCashier.get(name) ?? { bills: 0, items: 0, seconds: [], timedItems: 0 }
    entry.bills += 1
    entry.items += Math.max(Number(bill.items) || 0, 0)
    const start = bill.startedAt ? Date.parse(bill.startedAt) : NaN
    const end = Date.parse(bill.savedAt)
    const seconds = (end - start) / 1000
    if (Number.isFinite(seconds) && seconds >= 1 && seconds <= LONGEST_BILL_SECONDS) {
      entry.seconds.push(seconds)
      entry.timedItems += Math.max(Number(bill.items) || 0, 0)
    }
    byCashier.set(name, entry)
  }
  return [...byCashier.entries()].map(([cashier, entry]) => {
    const total = entry.seconds.reduce((sum, value) => sum + value, 0)
    const middle = median(entry.seconds)
    return {
      cashier,
      bills: entry.bills,
      timedBills: entry.seconds.length,
      items: entry.items,
      medianSeconds: middle === null ? null : Math.round(middle),
      itemsPerMinute: total > 0 ? Math.round((entry.timedItems / (total / 60)) * 10) / 10 : null,
    }
  }).sort((a, b) => b.bills - a.bills || a.cashier.localeCompare(b.cashier))
}

/** 95 → "1m 35s"; 40 → "40s". */
export function durationText(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—'
  const whole = Math.round(seconds)
  return whole >= 60 ? `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s` : `${whole}s`
}

/** Checks the start time the till sends with a sale: a real time, not in the future, at most 12 hours before `now`. */
export function cleanStartedAt(value: unknown, now = new Date()): string | null {
  if (typeof value !== 'string' || value.length > 40) return null
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return null
  if (time > now.getTime() + 60_000 || time < now.getTime() - 12 * 3600_000) return null
  return new Date(time).toISOString()
}
