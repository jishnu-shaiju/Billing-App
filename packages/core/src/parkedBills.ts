import { t } from './i18n'
/*
 * Parked bills: a bill put aside with one key (the customer went back for an
 * item) while the next customer is served. They are saved as held bills with
 * a PARK- reference, so they survive a restart, and shown as tabs on the till.
 */

export const PARK_PREFIX = 'PARK-'
/** More than this many parked bills is a sign they are being forgotten. */
export const MAX_PARKED_BILLS = 9

export function isParkedReference(reference: string | null | undefined): boolean {
  return typeof reference === 'string' && reference.startsWith(PARK_PREFIX)
}

export function newParkReference(now: Date = new Date()): string {
  return `${PARK_PREFIX}${now.getTime().toString(36).toUpperCase()}`
}

/** "Sunil" or "Bill 2", for the tab. */
export function parkedLabel(bill: { customerName?: string | null }, index: number): string {
  const name = (bill.customerName ?? '').trim()
  return name && !/^walk[\s-]?in\b/i.test(name) ? name.slice(0, 18) : t('Bill {number}', { number: index + 1 })
}

/** "4 min" / "1 h 5 min" since the bill was parked. */
export function parkedFor(sinceIso: string, now: Date = new Date()): string {
  // SQLite's CURRENT_TIMESTAMP is UTC without a zone ("2026-12-06 11:00:00").
  const text = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(sinceIso) ? `${sinceIso.replace(' ', 'T')}Z` : sinceIso
  const minutes = Math.max(Math.floor((now.getTime() - Date.parse(text)) / 60000), 0)
  if (!Number.isFinite(minutes)) return ''
  if (minutes < 60) return t('{minutes} min', { minutes })
  return t('{hours} h {minutes} min', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}
