/** "Last visit today / yesterday / 5 days ago / on 12 Mar 2026"; "First visit" when there is none. */
export function lastVisitText(lastVisit: string | null | undefined, now = new Date()): string {
  const date = lastVisit ? new Date(lastVisit) : null
  if (!date || Number.isNaN(date.getTime())) return 'First visit'
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000)
  if (days <= 0) return 'Last visit today'
  if (days === 1) return 'Last visit yesterday'
  if (days < 60) return `Last visit ${days} days ago`
  return `Last visit on ${date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
}
