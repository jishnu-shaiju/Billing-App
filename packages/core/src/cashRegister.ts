/**
 * Cash register rules shared by the main process and the Cash Register page:
 * counting notes, who had the drawer when a difference happened, the
 * close-day reminder, monthly limits for expenses, and the UPI / card check.
 */

export const DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const
export type NoteCounts = Partial<Record<number, number>>

/** Cash moved from the safe into the drawer (a cash in with this reason); it comes off the safe. */
export const FROM_SAFE_REASON = 'From safe'
export const isFromSafe = (reason: string | null | undefined) => String(reason ?? '').trim().toLowerCase() === FROM_SAFE_REASON.toLowerCase()

export const DEFAULT_CLOSE_REMINDER_TIME = '22:00'

/** "22:00" style time. */
export function isClockTime(text: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text.trim())
}

/** Only whole, non-negative counts of known notes; anything else is dropped. */
export function cleanCounts(input: unknown): NoteCounts {
  const result: NoteCounts = {}
  if (!input || typeof input !== 'object') return result
  for (const note of DENOMINATIONS) {
    const value = Number((input as Record<string, unknown>)[note])
    if (Number.isInteger(value) && value > 0 && value <= 100_000) result[note] = value
  }
  return result
}

/** Total of counted notes and coins, in rupees. */
export function countsTotal(counts: NoteCounts): number {
  return DENOMINATIONS.reduce((sum, note) => sum + (counts[note] ?? 0) * note, 0)
}

/**
 * Closing reminder: due when the day is still open past the reminder time,
 * or when it was opened on an earlier day. `time` "" = no reminder for the time.
 */
export function closeReminderDue(openedAt: string | null, time: string, now: Date = new Date()): boolean {
  if (!openedAt) return false
  const opened = new Date(openedAt)
  if (Number.isNaN(opened.getTime())) return false
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (opened.getTime() < today.getTime()) return true
  if (!isClockTime(time)) return false
  const [hours, minutes] = time.split(':').map(Number)
  const due = new Date(now)
  due.setHours(hours, minutes, 0, 0)
  return now.getTime() >= due.getTime()
}

/** A drawer count during or at the end of a day: running totals (the difference so far). */
export interface CountPoint {
  /** Who had the drawer up to this count. */
  holder: string
  /** counted − expected at this count (negative = short), for the day so far. */
  difference: number
}

/**
 * Each count's difference is for the whole day so far, so each person is given
 * only the change since the count before (a hand-over at 2 pm short ₹50, close
 * short ₹80: ₹50 to the morning cashier, ₹30 to the afternoon one).
 */
export function differenceByHolder(points: CountPoint[]): Array<{ holder: string; difference: number }> {
  const result: Array<{ holder: string; difference: number }> = []
  let before = 0
  for (const point of points) {
    const paise = Math.round(point.difference * 100) - Math.round(before * 100)
    result.push({ holder: point.holder, difference: paise / 100 })
    before = point.difference
  }
  return result
}

/** A reason as a key: case and outer spaces do not matter (as LOWER(TRIM(reason)) in SQL). */
export const reasonKey = (reason: string) => reason.trim().toLowerCase()

export interface BudgetRow {
  reason: string
  limit: number
  spent: number
}

/** 'over' past the limit, 'near' from 80 %, else 'ok'. */
export function budgetState(row: Pick<BudgetRow, 'limit' | 'spent'>): 'ok' | 'near' | 'over' {
  if (!(row.limit > 0)) return 'ok'
  if (row.spent > row.limit + 0.004) return 'over'
  if (row.spent >= row.limit * 0.8) return 'near'
  return 'ok'
}

export interface PaymentCheckRow {
  method: 'upi' | 'card'
  /** What the app recorded: sales paid this way plus dues and delivery money collected this way. */
  system: number
  /** What the UPI app or card machine settlement shows; null when not typed. */
  reported: number | null
  /** reported − system; null when not typed. */
  difference: number | null
}

/** UPI and card at close: the app's figures against the UPI app and the card machine. */
export function paymentCheck(
  summary: { salesByMethod: Record<string, number>; collectedByMethod?: Record<string, number> },
  reported: { upi?: number | null; card?: number | null },
): PaymentCheckRow[] {
  return (['upi', 'card'] as const).map((method) => {
    const system = Math.round(((summary.salesByMethod[method] ?? 0) + (summary.collectedByMethod?.[method] ?? 0)) * 100) / 100
    const value = reported[method]
    const has = value !== null && value !== undefined && Number.isFinite(value)
    return { method, system, reported: has ? Number(value) : null, difference: has ? Math.round((Number(value) - system) * 100) / 100 : null }
  })
}
