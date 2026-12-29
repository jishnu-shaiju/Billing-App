/**
 * Bill (invoice) numbers: PREFIX-FY-NNNNN, e.g. INV-2627-00001. The number
 * restarts at 1 every financial year (1 April). GST rule 46 allows at most 16
 * characters of letters, digits, '-' and '/', so the prefix is 1–5 letters or digits.
 */

export const DEFAULT_INVOICE_PREFIX = 'INV'
export const INVOICE_PREFIX_MAX = 5
const SEQUENCE_DIGITS = 5

/** Indian financial year (April–March) for a local date, e.g. 30 Nov 2026 -> "2627". */
export function financialYearCode(date: Date): string {
  const startYear = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1
  return `${String(startYear % 100).padStart(2, '0')}${String((startYear + 1) % 100).padStart(2, '0')}`
}

/** Upper case, without spaces. */
export function normalizeInvoicePrefix(value: unknown): string {
  return String(value ?? '').toUpperCase().replace(/\s+/g, '')
}

/** Null when the prefix can be used, otherwise what is wrong. */
export function invoicePrefixError(value: unknown): string | null {
  const prefix = normalizeInvoicePrefix(value)
  if (!prefix) return 'Enter a prefix, e.g. INV.'
  if (!/^[A-Z0-9]+$/.test(prefix)) return 'Use only letters and digits.'
  if (prefix.length > INVOICE_PREFIX_MAX) return `Use at most ${INVOICE_PREFIX_MAX} characters, so the bill number stays within the 16 GST allows.`
  return null
}

/** The prefix to use: the saved one if it is valid, otherwise INV. */
export function usableInvoicePrefix(value: unknown): string {
  return invoicePrefixError(value) ? DEFAULT_INVOICE_PREFIX : normalizeInvoicePrefix(value)
}

export function formatInvoiceNumber(prefix: string, financialYear: string, sequence: number): string {
  return `${usableInvoicePrefix(prefix)}-${financialYear}-${String(sequence).padStart(SEQUENCE_DIGITS, '0')}`
}
