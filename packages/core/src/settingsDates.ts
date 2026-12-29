/** SQLite CURRENT_TIMESTAMP ("2026-12-05 10:00:00") is UTC without a zone; other dates are ISO. */
export function parseDbDate(value: string | null | undefined): Date {
  if (!value) return new Date(NaN)
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value) ? new Date(`${value.replace(' ', 'T')}Z`) : new Date(value)
}

/** "06 Dec 2026, 10:32". */
export function formatDateTime(value: string | null | undefined): string {
  const date = parseDbDate(value)
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** "Today 10:32", "Yesterday 18:05", "3 days ago", "12 Oct 2026" or "Never". */
export function formatLastLogin(value: string | null | undefined, now = new Date()): string {
  if (!value) return 'Never'
  const date = parseDbDate(value)
  if (Number.isNaN(date.getTime())) return 'Never'
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000)
  if (days <= 0) return `Today ${time}`
  if (days === 1) return `Yesterday ${time}`
  if (days < 7) return `${days} days ago`
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}
