/*
 * Quick date ranges for reports. Days are local YYYY-MM-DD. The Indian
 * financial year runs April to March; GST quarters are Apr–Jun, Jul–Sep,
 * Oct–Dec and Jan–Mar.
 */

export type DatePreset =
  | 'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth'
  | 'thisQuarter' | 'lastQuarter' | 'thisYear' | 'lastYear'

export const DATE_PRESETS: Array<{ id: DatePreset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'thisWeek', label: 'This week' },
  { id: 'lastWeek', label: 'Last week' },
  { id: 'thisMonth', label: 'This month' },
  { id: 'lastMonth', label: 'Last month' },
  { id: 'thisQuarter', label: 'This GST quarter' },
  { id: 'lastQuarter', label: 'Last GST quarter' },
  { id: 'thisYear', label: 'This financial year' },
  { id: 'lastYear', label: 'Last financial year' },
]

export interface DayRange {
  from: string
  to: string
}

const pad = (n: number) => String(n).padStart(2, '0')
export const dayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export function parseDay(day: string): Date {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date)
}

export function addDays(day: string, days: number): string {
  const date = parseDay(day)
  date.setDate(date.getDate() + days)
  return dayOf(date)
}

/** Days from..to, both included. */
export function daysIn(range: DayRange): number {
  const [y1, m1, d1] = range.from.split('-').map(Number)
  const [y2, m2, d2] = range.to.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1
}

/** Start month (0-based) of the GST quarter a month is in. */
const quarterStart = (month: number) => (month >= 3 ? month - ((month - 3) % 3) : 0)

/** The days a preset covers on `now`. Ranges that run into the future end today. */
export function presetRange(preset: DatePreset, now: Date = new Date()): DayRange {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const todayDay = dayOf(today)
  const year = today.getFullYear()
  const month = today.getMonth()
  const upToToday = (from: Date, to: Date): DayRange => ({ from: dayOf(from), to: dayOf(to > today ? today : to) })
  switch (preset) {
    case 'today': return { from: todayDay, to: todayDay }
    case 'yesterday': { const day = addDays(todayDay, -1); return { from: day, to: day } }
    case 'thisWeek': {
      // Weeks start on Monday.
      const back = (today.getDay() + 6) % 7
      return { from: addDays(todayDay, -back), to: todayDay }
    }
    case 'lastWeek': {
      const monday = addDays(todayDay, -((today.getDay() + 6) % 7))
      return { from: addDays(monday, -7), to: addDays(monday, -1) }
    }
    case 'thisMonth': return { from: dayOf(new Date(year, month, 1)), to: todayDay }
    case 'lastMonth': return { from: dayOf(new Date(year, month - 1, 1)), to: dayOf(new Date(year, month, 0)) }
    case 'thisQuarter': {
      const start = quarterStart(month)
      return upToToday(new Date(year, start, 1), new Date(year, start + 3, 0))
    }
    case 'lastQuarter': {
      const start = quarterStart(month)
      const first = new Date(year, start - 3, 1)
      return { from: dayOf(first), to: dayOf(new Date(first.getFullYear(), first.getMonth() + 3, 0)) }
    }
    case 'thisYear': {
      const startYear = month >= 3 ? year : year - 1
      return upToToday(new Date(startYear, 3, 1), new Date(startYear + 1, 2, 31))
    }
    case 'lastYear': {
      const startYear = (month >= 3 ? year : year - 1) - 1
      return { from: dayOf(new Date(startYear, 3, 1)), to: dayOf(new Date(startYear + 1, 2, 31)) }
    }
  }
}

/** The period of the same length just before a range (for comparing). */
export function previousRange(range: DayRange): DayRange {
  const days = daysIn(range)
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) }
}

/** Which preset gives exactly this range today, if any. */
export function matchPreset(range: DayRange, now: Date = new Date()): DatePreset | null {
  return DATE_PRESETS.find((preset) => {
    const candidate = presetRange(preset.id, now)
    return candidate.from === range.from && candidate.to === range.to
  })?.id ?? null
}

/** 05/12/2026 style. */
export function displayDay(day: string): string {
  const [year, month, date] = day.split('-')
  return `${date}/${month}/${year}`
}
