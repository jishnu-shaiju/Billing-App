/*
 * A customer's credit statement (credit bills and payments with a running
 * balance) and the WhatsApp reminder for what they owe.
 */

export interface StatementLine {
  date: string
  kind: 'bill' | 'payment'
  ref: string
  /** Added to what they owe (bill) or taken off it (payment). */
  amount: number
  balance: number
}

export interface CustomerStatement {
  from: string
  to: string
  opening: number
  lines: StatementLine[]
  closing: number
}

const round = (value: number) => Math.round(value * 100) / 100

/**
 * Lines from `from` onwards, ending at what the customer owes now. The
 * opening balance is worked back from that, so balances set by hand (without a
 * bill) are still counted.
 */
export function buildStatement(
  owesNow: number,
  credits: Array<{ date: string; ref: string; amount: number }>,
  payments: Array<{ date: string; ref: string; amount: number }>,
  from: string,
  to: string,
): CustomerStatement {
  const inPeriod = [
    ...credits.filter((row) => row.date >= from).map((row) => ({ date: row.date, kind: 'bill' as const, ref: row.ref, amount: round(row.amount) })),
    ...payments.filter((row) => row.date >= from).map((row) => ({ date: row.date, kind: 'payment' as const, ref: row.ref, amount: round(row.amount) })),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === 'bill' ? -1 : 1))
  const change = inPeriod.reduce((sum, line) => sum + (line.kind === 'bill' ? line.amount : -line.amount), 0)
  const closing = round(Number(owesNow) || 0)
  const opening = round(closing - change)
  let balance = opening
  const lines = inPeriod.map((line) => {
    balance = round(balance + (line.kind === 'bill' ? line.amount : -line.amount))
    return { ...line, balance }
  })
  return { from, to, opening, lines, closing }
}

const rupees = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The reminder message: polite, with the amount, the oldest unpaid bill and how to pay. */
export function creditReminderText(input: {
  customerName: string
  shopName: string
  shopPhone?: string | null
  owes: number
  oldestUnpaidDays?: number | null
  upiId?: string | null
}): string {
  const first = input.customerName.trim().split(/\s+/)[0] || input.customerName.trim()
  const lines = [
    `Hello ${first},`,
    `This is a reminder from ${input.shopName}: your account shows *${rupees(input.owes)}* due${input.oldestUnpaidDays && input.oldestUnpaidDays > 0 ? ` (oldest bill ${input.oldestUnpaidDays} day${input.oldestUnpaidDays === 1 ? '' : 's'} ago)` : ''}.`,
  ]
  if (input.upiId) lines.push(`You can pay by UPI to ${input.upiId}, or at the counter.`)
  else lines.push('You can pay at the counter on your next visit.')
  lines.push(`Thank you!${input.shopPhone ? ` For any question, call ${input.shopPhone}.` : ''}`)
  return lines.join('\n')
}
