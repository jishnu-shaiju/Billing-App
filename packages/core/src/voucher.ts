/*
 * Gift vouchers: sold (or given free) with a code like GV-7KQ2-M9XA, then
 * spent at the till as a payment, in one go or over several bills, until the
 * balance runs out or the voucher expires. A voucher is prepaid money, so
 * using one is a payment, not a discount: the bill's GST does not change.
 */

/** No 0/O, 1/I/L: easy to read out and type. */
export const VOUCHER_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const VOUCHER_MIN = 10
export const VOUCHER_MAX = 50000
export const VOUCHER_BATCH_MAX = 50
export const VOUCHER_PAID_METHODS = ['cash', 'upi', 'card', 'free'] as const
export type VoucherPaidMethod = (typeof VOUCHER_PAID_METHODS)[number]

const CODE = new RegExp(`^GV-[${VOUCHER_ALPHABET}]{4}-[${VOUCHER_ALPHABET}]{4}$`)

/** "gv 7kq2m9xa" or "GV-7KQ2-M9XA" → "GV-7KQ2-M9XA"; null when it cannot be a voucher code. */
export function normalizeVoucherCode(text: unknown): string | null {
  const raw = String(text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!/^GV[A-Z0-9]{8}$/.test(raw)) return null
  const code = `GV-${raw.slice(2, 6)}-${raw.slice(6, 10)}`
  return CODE.test(code) ? code : null
}

/** A new code from `pick(n)` (a random whole number below n, e.g. crypto.randomInt). */
export function makeVoucherCode(pick: (max: number) => number): string {
  const part = () => Array.from({ length: 4 }, () => VOUCHER_ALPHABET[pick(VOUCHER_ALPHABET.length)]).join('')
  return `GV-${part()}-${part()}`
}

export interface VoucherIssueInput {
  amount: number
  count: number
  paidMethod: VoucherPaidMethod
  /** YYYY-MM-DD, or null for no expiry. */
  expiresOn: string | null
  customerId: number | null
  note: string | null
}

const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(new Date(`${text}T00:00:00Z`).getTime()) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text

/** Checks what the Offers page sends to issue vouchers. `today` is YYYY-MM-DD. Throws a message for the user. */
export function cleanVoucherIssue(input: unknown, today: string): VoucherIssueInput {
  const raw = (input ?? {}) as Record<string, unknown>
  const amount = Math.round(Number(raw.amount) * 100) / 100
  if (!Number.isFinite(amount) || amount < VOUCHER_MIN || amount > VOUCHER_MAX) throw new Error(`The voucher value must be from ₹${VOUCHER_MIN} to ₹${VOUCHER_MAX}.`)
  const count = raw.count === undefined || raw.count === '' ? 1 : Number(raw.count)
  if (!Number.isInteger(count) || count < 1 || count > VOUCHER_BATCH_MAX) throw new Error(`Issue 1 to ${VOUCHER_BATCH_MAX} vouchers at a time.`)
  const paidMethod = String(raw.paidMethod ?? 'cash') as VoucherPaidMethod
  if (!VOUCHER_PAID_METHODS.includes(paidMethod)) throw new Error('Choose how the voucher was paid for.')
  let expiresOn: string | null = null
  if (raw.expiresOn !== undefined && raw.expiresOn !== null && raw.expiresOn !== '') {
    const text = String(raw.expiresOn)
    if (!isDay(text)) throw new Error('The expiry date is not a valid date.')
    if (text < today) throw new Error('The expiry date is in the past.')
    expiresOn = text
  }
  const customerId = raw.customerId === undefined || raw.customerId === null || raw.customerId === '' ? null : Number(raw.customerId)
  if (customerId !== null && (!Number.isInteger(customerId) || customerId <= 0)) throw new Error('Choose the customer again.')
  const note = String(raw.note ?? '').trim().slice(0, 100) || null
  return { amount, count, paidMethod, expiresOn, customerId, note }
}

export interface VoucherState {
  balance: number
  status: string
  expiresOn?: string | null
}

export type VoucherStatus = 'active' | 'used' | 'expired' | 'void'

export function voucherStatus(voucher: VoucherState, today: string): VoucherStatus {
  if (voucher.status === 'void') return 'void'
  if (Number(voucher.balance) < 0.005) return 'used'
  if (voucher.expiresOn && voucher.expiresOn < today) return 'expired'
  return 'active'
}

export const VOUCHER_STATUS_TEXT: Record<VoucherStatus, string> = { active: 'Active', used: 'Used up', expired: 'Expired', void: 'Cancelled' }

/** Why `amount` cannot be taken from the voucher today, or null. */
export function voucherUseError(voucher: VoucherState & { code: string }, amount: number, today: string): string | null {
  const status = voucherStatus(voucher, today)
  if (status === 'void') return `Voucher ${voucher.code} was cancelled.`
  if (status === 'used') return `Voucher ${voucher.code} has no balance left.`
  if (status === 'expired') return `Voucher ${voucher.code} expired on ${voucher.expiresOn}.`
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter the amount to take from the voucher.'
  if (Math.round(amount * 100) > Math.round(Number(voucher.balance) * 100)) return `Voucher ${voucher.code} has only ₹${Number(voucher.balance).toFixed(2)} left.`
  return null
}
