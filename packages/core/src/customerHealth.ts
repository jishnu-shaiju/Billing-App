import { parseCardCode } from './loyaltyCard'
/**
 * Customers: checking phone numbers and emails when saving, and spotting
 * problems on the list (two records for one person, a bad email, money owed
 * over the credit limit). Pure functions shared by the page, the till and the
 * main process.
 */

export interface PhoneCheck {
  /** The number as stored: 10 digits for a mobile, 0 + STD code + number for a landline. */
  phone: string | null
  error?: string
}

/**
 * Indian phone numbers: a 10-digit mobile (starts 6–9; +91, 91 or 0 in front
 * is dropped) or a landline written with its 0 + STD code (11 digits).
 * Spaces, dashes, dots and brackets are ignored. Empty is allowed.
 */
export function cleanPhone(raw: unknown): PhoneCheck {
  const text = String(raw ?? '').trim()
  if (!text) return { phone: null }
  if (/[^\d\s\-+().]/.test(text)) return { phone: null, error: 'Phone number: use digits only.' }
  let digits = text.replace(/\D/g, '')
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) digits = digits.slice(1)
  if (digits.length === 10 && /^[6-9]/.test(digits)) return { phone: digits }
  if (digits.length === 11 && digits.startsWith('0') && digits[1] !== '0') return { phone: digits }
  return { phone: null, error: 'Phone number: enter a 10-digit mobile number, or a landline with its STD code (0484 2345678).' }
}

/** A plain email check: something@something.domain, no spaces. */
export function isValidEmail(raw: unknown): boolean {
  const text = String(raw ?? '').trim()
  return text.length <= 254 && /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/.test(text)
}

/** The email as stored, or an error. Empty is allowed. */
export function cleanEmail(raw: unknown): { email: string | null; error?: string } {
  const text = String(raw ?? '').trim()
  if (!text) return { email: null }
  if (!isValidEmail(text)) return { email: null, error: 'Email: enter a full address like name@example.com, or leave it empty.' }
  return { email: text.toLowerCase() }
}

/** The key two records share when they are the same phone (numbers saved before checking are cleaned the same way). */
export function phoneKey(raw: unknown): string {
  const checked = cleanPhone(raw)
  if (checked.phone) return checked.phone
  return String(raw ?? '').replace(/\D/g, '')
}

/** "Walk-in Customer" and similar: the till's stand-in, not a real person. */
export const isWalkIn = (name: unknown) => /^walk[\s-]?in\b/i.test(String(name ?? '').trim())

const normName = (name: unknown) => String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

export interface HealthCustomer {
  id: number
  name: string
  phone?: string | null
  email?: string | null
  creditLimit?: number | null
  outstandingBalance?: number | null
  active?: boolean | number | null
}

export type CustomerIssueCode = 'duplicate-name' | 'phone-shared' | 'bad-email' | 'bad-phone' | 'no-phone' | 'over-limit'

export interface CustomerIssue {
  code: CustomerIssueCode
  label: string
  severity: 'bad' | 'warn' | 'info'
}

/** Counts used to spot duplicates: the same name, or the same phone, on more than one record. */
export function duplicateKeys(customers: HealthCustomer[]): { names: Set<string>; phones: Set<string> } {
  const names = new Map<string, number>()
  const phones = new Map<string, number>()
  for (const customer of customers) {
    if (isWalkIn(customer.name)) continue
    const name = normName(customer.name)
    if (name) names.set(name, (names.get(name) ?? 0) + 1)
    const phone = phoneKey(customer.phone)
    if (phone) phones.set(phone, (phones.get(phone) ?? 0) + 1)
  }
  const many = (map: Map<string, number>) => new Set(Array.from(map.entries()).filter(([, n]) => n > 1).map(([key]) => key))
  return { names: many(names), phones: many(phones) }
}

/** Money owed above the credit limit (a limit of 0 means no limit has been set: never over). */
export function overLimitBy(customer: HealthCustomer): number {
  const owes = Number(customer.outstandingBalance) || 0
  const limit = Math.max(0, Number(customer.creditLimit) || 0)
  return limit > 0 && owes > limit + 0.004 ? Math.round((owes - limit) * 100) / 100 : 0
}

/** Problems on one customer, worst first. */
export function customerIssues(customer: HealthCustomer, duplicates?: { names: Set<string>; phones: Set<string> }): CustomerIssue[] {
  if (isWalkIn(customer.name)) return []
  const issues: CustomerIssue[] = []
  if (overLimitBy(customer) > 0) {
    issues.push({ code: 'over-limit', label: 'Over credit limit', severity: 'bad' })
  }
  if (duplicates?.names.has(normName(customer.name))) issues.push({ code: 'duplicate-name', label: 'Possible duplicate', severity: 'warn' })
  const phone = String(customer.phone ?? '').trim()
  if (!phone) issues.push({ code: 'no-phone', label: 'No phone', severity: 'info' })
  else if (cleanPhone(phone).error) issues.push({ code: 'bad-phone', label: 'Check phone', severity: 'warn' })
  else if (duplicates?.phones.has(phoneKey(phone))) issues.push({ code: 'phone-shared', label: 'Phone shared', severity: 'warn' })
  const email = String(customer.email ?? '').trim()
  if (email && !isValidEmail(email)) issues.push({ code: 'bad-email', label: 'Bad email', severity: 'warn' })
  return issues
}

export const customerNeedsAttention = (issues: CustomerIssue[]) => issues.some((issue) => issue.severity !== 'info')

/** Whole days from a date ("YYYY-MM-DD…") to today, or null when there is none. */
export function daysSince(date: string | null | undefined, today = new Date()): number | null {
  if (!date) return null
  const day = String(date).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const then = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.max(0, Math.round((now - then) / 86_400_000))
}

/** "Today", "Yesterday", "5 days ago", "3 months ago", "Never". */
export function lastVisitText(date: string | null | undefined, today = new Date()): string {
  const days = daysSince(date, today)
  if (days === null) return 'Never'
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 60) return `${days} days ago`
  const months = Math.round(days / 30)
  return months < 24 ? `${months} months ago` : `${Math.round(days / 365)} years ago`
}

/** Another customer (not this one) already using this phone number, if any. */
export function phoneOwner<T extends HealthCustomer>(customers: T[], phone: unknown, exceptId?: number | null): T | null {
  const key = phoneKey(phone)
  if (!key) return null
  return customers.find((customer) => customer.id !== exceptId && phoneKey(customer.phone) === key) ?? null
}

/**
 * Customers page and till search: name, phone (typed any way: "98200 02222",
 * "+91…", or just the last digits), GSTIN, area, email or notes.
 */
export function customerMatches(
  customer: HealthCustomer & { gstNumber?: string | null; area?: string | null; notes?: string | null; city?: string | null },
  query: string,
): boolean {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return true
  const card = parseCardCode(q)
  if (card !== null) return customer.id === card
  const digits = q.replace(/[\s\-+().]/g, '')
  if (/^\d{3,}$/.test(digits)) {
    const phone = String(customer.phone ?? '').replace(/\D/g, '')
    if (phone.includes(digits) || phoneKey(customer.phone).includes(phoneKey(digits) || digits)) return true
  }
  return [customer.name, customer.email, customer.gstNumber, customer.area, customer.city, customer.notes]
    .some((value) => String(value ?? '').toLowerCase().includes(q))
}
