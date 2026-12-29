/*
 * Sales screen, Previous Bills: the search sent to the main process, the
 * words shown for payment and status, the day ranges and the shift totals.
 */

export const HISTORY_PAGE = 50
export const HISTORY_MAX_PAGE = 200
export const HISTORY_SEARCH_MAX = 60

export type HistoryDay = 'today' | 'yesterday' | 'week' | 'date' | 'all'
export type HistoryStatus = 'active' | 'cancelled'

export interface BillHistoryQuery {
  search?: string
  /** ISO times; bills saved from `from` up to (not including) `to`. */
  from?: string | null
  to?: string | null
  /** Only bills made by the signed-in user. */
  mine?: boolean
  /** Only bills with money still due. */
  creditDue?: boolean
  status?: HistoryStatus
  limit?: number
  offset?: number
}

export interface CleanHistoryQuery {
  search: string
  from: string | null
  to: string | null
  mine: boolean
  creditDue: boolean
  status: HistoryStatus
  limit: number
  offset: number
}

export interface BillHistoryRow {
  id: number
  invoiceNumber: string
  invoiceDate: string
  customerId: number | null
  customerName: string | null
  customerPhone: string | null
  itemCount: number
  totalAmount: number
  remainingDue: number
  paymentMethod: string
  paymentSplit: string | null
  status: string
  cashier: string | null
  /** The counter the bill was made at; null while the shop has one counter. */
  counterName?: string | null
  notes: string | null
  /** Value of the items returned from this bill (credit notes). */
  returnedAmount: number
}

export interface BillHistoryPage {
  rows: BillHistoryRow[]
  hasMore: boolean
}

export interface BillDetailLine {
  id: number
  productId: number
  name: string
  unit: string | null
  quantity: number
  unitPrice: number
  discount: number
  total: number
  returnedQty: number
}

export interface BillDetail {
  bill: BillHistoryRow & { discount: number; tax: number; roundOff: number; amountReceived: number; loyaltyDiscount: number; upiPaymentId?: string | null; upiPayer?: string | null }
  lines: BillDetailLine[]
  returns: Array<{ id: number; returnNumber: string; date: string; amount: number; refundMethod: string | null }>
}

const isIso = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value))

/** Checks what the screen sends: short search text, real times, sane page sizes. */
export function cleanHistoryQuery(input: unknown): CleanHistoryQuery {
  const raw = (input && typeof input === 'object' ? input : {}) as BillHistoryQuery
  const search = String(raw.search ?? '').replace(/\s+/g, ' ').trim().slice(0, HISTORY_SEARCH_MAX)
  const limit = Math.min(HISTORY_MAX_PAGE, Math.max(1, Math.floor(Number(raw.limit) || HISTORY_PAGE)))
  const offset = Math.min(100_000, Math.max(0, Math.floor(Number(raw.offset) || 0)))
  return {
    search,
    from: isIso(raw.from) ? new Date(raw.from).toISOString() : null,
    to: isIso(raw.to) ? new Date(raw.to).toISOString() : null,
    mine: raw.mine === true,
    creditDue: raw.creditDue === true,
    status: raw.status === 'cancelled' ? 'cancelled' : 'active',
    limit,
    offset,
  }
}

/** The local-time span of a day filter, as ISO times; nulls for "all". `date` is YYYY-MM-DD. */
export function historyRange(day: HistoryDay, now = new Date(), date?: string): { from: string | null; to: string | null } {
  const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate())
  const addDays = (value: Date, days: number) => new Date(value.getFullYear(), value.getMonth(), value.getDate() + days)
  const today = startOf(now)
  switch (day) {
    case 'today': return { from: today.toISOString(), to: addDays(today, 1).toISOString() }
    case 'yesterday': return { from: addDays(today, -1).toISOString(), to: today.toISOString() }
    case 'week': return { from: addDays(today, -6).toISOString(), to: addDays(today, 1).toISOString() }
    case 'date': {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '')
      if (!match) return { from: today.toISOString(), to: addDays(today, 1).toISOString() }
      const start = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      return { from: start.toISOString(), to: addDays(start, 1).toISOString() }
    }
    default: return { from: null, to: null }
  }
}

export const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', credit: 'Credit', split: 'Split',
  exchange: 'Exchange', voucher: 'Gift voucher', unpaid: 'Credit',
}

export const methodLabel = (method: string | null | undefined) => {
  const key = String(method ?? '').trim().toLowerCase()
  return METHOD_LABELS[key] ?? (key ? key.charAt(0).toUpperCase() + key.slice(1) : '—')
}

interface Part { method: string; amount: number }

function splitParts(json: string | null | undefined): Part[] {
  if (!json) return []
  try {
    const parsed = JSON.parse(json) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((part) => ({ method: String((part as Part)?.method ?? ''), amount: Number((part as Part)?.amount) || 0 }))
      .filter((part) => part.method && part.amount > 0)
  } catch {
    return []
  }
}

/** "Cash", or "Cash ₹100 + UPI ₹140" for a split bill ("Split" when `short`). */
export function paymentText(row: Pick<BillHistoryRow, 'paymentMethod' | 'paymentSplit'>, short = false): string {
  const parts = splitParts(row.paymentSplit)
  if (parts.length > 1 && short) return 'Split'
  if (parts.length > 1) return parts.map((part) => `${methodLabel(part.method)} ₹${part.amount.toFixed(2)}`).join(' + ')
  if (parts.length === 1) return methodLabel(parts[0].method)
  return methodLabel(row.paymentMethod)
}

export type BillTone = 'ok' | 'warn' | 'bad' | 'muted'

/** The status pill: Cancelled, Returned, Part returned, Credit due ₹X, or Paid. */
export function billStatus(row: Pick<BillHistoryRow, 'status' | 'remainingDue' | 'totalAmount' | 'returnedAmount'>): { label: string; tone: BillTone } {
  if (row.status === 'cancelled') return { label: 'Cancelled', tone: 'muted' }
  const returned = Number(row.returnedAmount) || 0
  const total = Number(row.totalAmount) || 0
  if (returned > 0 && returned >= total - 0.5) return { label: 'Returned', tone: 'muted' }
  const due = Number(row.remainingDue) || 0
  if (due > 0.004) return { label: due >= total - 0.004 ? `Credit ₹${due.toFixed(2)}` : `Due ₹${due.toFixed(2)}`, tone: 'warn' }
  if (returned > 0) return { label: 'Part returned', tone: 'ok' }
  return { label: 'Paid', tone: 'ok' }
}

/** Why a cancelled bill was cancelled, from the note written when it was cancelled. */
export function cancelReason(notes: string | null | undefined): string | null {
  const line = String(notes ?? '').split('\n').reverse().find((text) => text.startsWith('Cancelled '))
  if (!line) return null
  const colon = line.indexOf(': ')
  return colon > 0 ? line.slice(colon + 2).trim() || null : null
}

export interface ShiftTotals {
  bills: number
  total: number
  byMethod: Array<{ method: string; label: string; amount: number }>
  due: number
}

const money = (value: number) => Math.round(value * 100) / 100

/** Bills, takings and money by payment method for the bills given (cancelled ones left out). */
export function shiftTotals(rows: Array<Pick<BillHistoryRow, 'status' | 'totalAmount' | 'remainingDue' | 'paymentMethod' | 'paymentSplit'>>): ShiftTotals {
  const byMethod = new Map<string, number>()
  let bills = 0, total = 0, due = 0
  for (const row of rows) {
    if (row.status === 'cancelled') continue
    bills++
    total += Number(row.totalAmount) || 0
    const rowDue = Math.max(0, Number(row.remainingDue) || 0)
    due += rowDue
    const parts = splitParts(row.paymentSplit)
    if (parts.length) {
      for (const part of parts) byMethod.set(part.method, (byMethod.get(part.method) ?? 0) + part.amount)
    } else {
      const paid = (Number(row.totalAmount) || 0) - rowDue
      const method = String(row.paymentMethod || 'cash').toLowerCase()
      if (paid > 0 && method !== 'credit' && method !== 'unpaid') byMethod.set(method, (byMethod.get(method) ?? 0) + paid)
    }
  }
  return {
    bills,
    total: money(total),
    due: money(due),
    byMethod: [...byMethod.entries()]
      .map(([method, amount]) => ({ method, label: methodLabel(method), amount: money(amount) }))
      .filter((entry) => entry.amount > 0)
      .sort((a, b) => b.amount - a.amount),
  }
}

/** "14:05" today, "Yesterday 14:05", or "3 Dec, 14:05". */
export function billTime(iso: string, now = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const time = date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (sameDay(date, now)) return time
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(date, yesterday)) return `Yesterday ${time}`
  const day = date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
  return `${day}, ${time}`
}
