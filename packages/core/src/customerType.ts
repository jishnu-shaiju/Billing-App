/*
 * Customers page: what kind of customer someone is (worked out from their
 * bills) and how they pay their credit (from credit bills and payments).
 */

export type CustomerType = 'regular' | 'new' | 'away' | 'b2b'

export const REGULAR_VISITS_90 = 6
export const NEW_DAYS = 30
export const AWAY_DAYS = 60
export const LATE_DAYS = 30

const DAY = 86_400_000
const dayOf = (value: string | null | undefined) => {
  const time = value ? Date.parse(`${String(value).slice(0, 10)}T00:00:00Z`) : NaN
  return Number.isNaN(time) ? null : time
}
const todayUtc = (today: Date) => Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
const daysBetween = (from: number, to: number) => Math.max(0, Math.round((to - from) / DAY))

export interface TypeInput {
  gstNumber?: string | null
  firstVisit?: string | null
  lastVisit?: string | null
  /** Bills in the last 90 days. */
  visits90: number
}

/** The customer's types, most telling first: B2B can go with any one of new / regular / away. */
export function customerTypes(input: TypeInput, today = new Date()): CustomerType[] {
  const types: CustomerType[] = []
  if (input.gstNumber && String(input.gstNumber).trim()) types.push('b2b')
  const now = todayUtc(today)
  const first = dayOf(input.firstVisit)
  const last = dayOf(input.lastVisit)
  if (first !== null && daysBetween(first, now) < NEW_DAYS) types.push('new')
  else if (last !== null && daysBetween(last, now) >= AWAY_DAYS) types.push('away')
  else if ((Number(input.visits90) || 0) >= REGULAR_VISITS_90) types.push('regular')
  return types
}

export const TYPE_LABELS: Record<CustomerType, string> = {
  regular: 'Regular',
  new: 'New',
  away: 'Not seen lately',
  b2b: 'B2B',
}

export interface PaymentHabit {
  /** Credit bills counted. */
  creditBills: number
  /** Average days from a credit bill to its payment (paid amounts only, weighted by amount). */
  avgDaysToPay: number | null
  /** Unpaid credit still owed (from bills). */
  unpaid: number
  /** Days since the oldest bill that is not fully paid. */
  oldestUnpaidDays: number | null
  late: boolean
}

/**
 * Payments are set against credit bills oldest first. A customer is a late
 * payer when the oldest unpaid bill is over LATE_DAYS old, or when they take
 * over LATE_DAYS to pay on average.
 */
export function paymentHabit(
  credits: Array<{ date: string; amount: number }>,
  payments: Array<{ date: string; amount: number }>,
  today = new Date(),
): PaymentHabit {
  const bills = credits
    .map((credit) => ({ day: dayOf(credit.date), left: Math.round((Number(credit.amount) || 0) * 100) / 100 }))
    .filter((bill): bill is { day: number; left: number } => bill.day !== null && bill.left > 0)
    .sort((a, b) => a.day - b.day)
  const paid = payments
    .map((payment) => ({ day: dayOf(payment.date), amount: Number(payment.amount) || 0 }))
    .filter((payment): payment is { day: number; amount: number } => payment.day !== null && payment.amount > 0)
    .sort((a, b) => a.day - b.day)
  let weighted = 0
  let paidTotal = 0
  let index = 0
  for (const payment of paid) {
    let amount = payment.amount
    while (amount > 0.004 && index < bills.length) {
      const bill = bills[index]
      if (bill.day > payment.day) break // paid before this bill: an advance, not counted
      const used = Math.min(amount, bill.left)
      weighted += used * daysBetween(bill.day, payment.day)
      paidTotal += used
      bill.left = Math.round((bill.left - used) * 100) / 100
      amount -= used
      if (bill.left <= 0.004) index++
    }
  }
  const open = bills.filter((bill) => bill.left > 0.004)
  const now = todayUtc(today)
  const oldestUnpaidDays = open.length ? daysBetween(open[0].day, now) : null
  const avgDaysToPay = paidTotal > 0 ? Math.round(weighted / paidTotal) : null
  return {
    creditBills: bills.length,
    avgDaysToPay,
    unpaid: Math.round(open.reduce((sum, bill) => sum + bill.left, 0) * 100) / 100,
    oldestUnpaidDays,
    late: (oldestUnpaidDays !== null && oldestUnpaidDays > LATE_DAYS) || (avgDaysToPay !== null && avgDaysToPay > LATE_DAYS),
  }
}

/** One line about the habit for the side panel, or null when they never bought on credit. */
export function paymentHabitText(habit: PaymentHabit | null | undefined): string | null {
  if (!habit || !habit.creditBills) return null
  const parts: string[] = []
  if (habit.avgDaysToPay !== null) parts.push(habit.avgDaysToPay <= 7 ? 'Usually pays within a week' : `Pays in about ${habit.avgDaysToPay} days`)
  else parts.push('Has not paid any credit bill yet')
  if (habit.oldestUnpaidDays !== null) parts.push(`oldest unpaid bill ${habit.oldestUnpaidDays} day${habit.oldestUnpaidDays === 1 ? '' : 's'} old`)
  return `${parts.join('; ')}.`
}
