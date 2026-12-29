/*
 * Customers' birthdays and anniversaries: day and month only ("MM-DD"), no
 * year (the shop does not need it). Reminders for the coming days.
 */

export type SpecialDayKind = 'birthday' | 'anniversary'
export const UPCOMING_DAYS = 7

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** "MM-DD", or null for empty. Throws a message for the user when it is not a real day. */
export function cleanDayMonth(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const match = /^(\d{1,2})-(\d{1,2})$/.exec(String(value).trim())
  const month = match ? Number(match[1]) : 0
  const day = match ? Number(match[2]) : 0
  if (!match || month < 1 || month > 12 || day < 1 || day > DAYS_IN_MONTH[month - 1]) throw new Error('Choose a real day and month.')
  return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function dayMonthText(value: string | null | undefined): string {
  if (!value) return ''
  const [month, day] = value.split('-').map(Number)
  return month >= 1 && month <= 12 ? `${day} ${MONTHS[month - 1]}` : ''
}

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

/** Days until the next time this day comes round (0 = today). 29 Feb falls on 28 Feb in other years. */
export function daysUntil(value: string | null | undefined, today = new Date()): number | null {
  if (!value) return null
  const [month, dayInput] = value.split('-').map(Number)
  if (!month || !dayInput) return null
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  for (const year of [today.getFullYear(), today.getFullYear() + 1]) {
    const day = month === 2 && dayInput === 29 && !isLeap(year) ? 28 : dayInput
    const time = Date.UTC(year, month - 1, day)
    if (time >= start) return Math.round((time - start) / 86_400_000)
  }
  return null
}

export interface SpecialDay {
  kind: SpecialDayKind
  days: number
}

/** The customer's birthday or anniversary within `within` days, soonest first. */
export function upcomingSpecialDays(customer: { birthday?: string | null; anniversary?: string | null }, today = new Date(), within = UPCOMING_DAYS): SpecialDay[] {
  const list: SpecialDay[] = []
  for (const kind of ['birthday', 'anniversary'] as const) {
    const days = daysUntil(customer[kind], today)
    if (days !== null && days < within) list.push({ kind, days })
  }
  return list.sort((a, b) => a.days - b.days)
}

export function specialDayText(day: SpecialDay): string {
  const name = day.kind === 'birthday' ? 'Birthday' : 'Anniversary'
  return day.days === 0 ? `${name} today` : day.days === 1 ? `${name} tomorrow` : `${name} in ${day.days} days`
}

/** The greeting for WhatsApp. */
export function wishText(kind: SpecialDayKind, customerName: string, shopName: string): string {
  const first = customerName.trim().split(/\s+/)[0] || customerName.trim()
  return kind === 'birthday'
    ? `Happy birthday, ${first}! 🎂 Wishing you a wonderful year. — ${shopName}`
    : `Happy anniversary, ${first}! 💐 Best wishes to you both. — ${shopName}`
}
