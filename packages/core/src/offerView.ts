/**
 * Offers page helpers that do not touch the database: status, search and sort,
 * summary figures, a suggested name, quick date ranges and calendar bars.
 * Days are local YYYY-MM-DD strings.
 */
import type { Offer, OfferKind } from './types'
import { offerUsedUp } from './offers'

export type OfferStatusKey = 'running' | 'later' | 'usedUp' | 'ended' | 'off'
export type OfferTone = 'ok' | 'warn' | 'bad' | 'muted' | 'brand'

const parse = (day: string) => {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date)
}
const pad = (n: number) => String(n).padStart(2, '0')
const format = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export function addDay(day: string, days: number): string {
  const date = parse(day)
  date.setDate(date.getDate() + days)
  return format(date)
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysFrom(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = to.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

export interface OfferStatus {
  key: OfferStatusKey
  label: string
  tone: OfferTone
  /** "Ends in 3 days", "Starts tomorrow", "Limit reached"… */
  note?: string
  /** Days left until the end date (running offers with an end date). */
  daysLeft?: number
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function offerStatus(offer: Offer, today: string): OfferStatus {
  if (!offer.active) return { key: 'off', label: 'Switched off', tone: 'muted' }
  if (offer.endDate && today > offer.endDate) return { key: 'ended', label: 'Ended', tone: 'muted' }
  if (offer.startDate && today < offer.startDate) {
    const days = daysFrom(today, offer.startDate)
    return { key: 'later', label: 'Starts later', tone: 'brand', note: days === 1 ? 'Starts tomorrow' : `Starts in ${days} days` }
  }
  if (offerUsedUp(offer)) return { key: 'usedUp', label: 'Used up', tone: 'warn', note: 'Limit reached' }
  if (offer.endDate) {
    const days = daysFrom(today, offer.endDate)
    return { key: 'running', label: 'Running', tone: days <= 3 ? 'warn' : 'ok', note: days === 0 ? 'Ends today' : `Ends in ${plural(days, 'day')}`, daysLeft: days }
  }
  return { key: 'running', label: 'Running', tone: 'ok', note: 'No end date' }
}

/** The big label on an offer card: "10% OFF", "₹5 OFF", "BUY 2 GET 1", "3 FOR ₹100"… */
export function offerBadge(offer: Pick<Offer, 'kind' | 'value' | 'buyQty' | 'getQty'> & Partial<Pick<Offer, 'minSpend'>>): string {
  const value = Number(offer.value)
  if (offer.kind === 'percent') return `${value}% OFF`
  if (offer.kind === 'flat') return `₹${value} OFF`
  if (offer.kind === 'qty_price') return `${Number(offer.buyQty)} FOR ₹${value}`
  if (offer.kind === 'bill') return `₹${value} OFF ₹${Number(offer.minSpend) || 0}+`
  if (offer.kind === 'combo') return `COMBO ₹${value}`
  if (offer.kind === 'buy_other') return value >= 100 ? `BUY ${Number(offer.buyQty)} GET ${Number(offer.getQty)} FREE` : `BUY ${Number(offer.buyQty)} GET ${value}% OFF`
  if (offer.kind === 'near_expiry') return `EXPIRY ${value}% OFF`
  return `BUY ${Number(offer.buyQty)} GET ${Number(offer.getQty)}`
}

/** What it is on: the product, "All in Biscuits", the combo's products, "Whole bill", or "—". */
export function offerTarget(offer: Pick<Offer, 'productName' | 'categoryName'> & Partial<Pick<Offer, 'kind' | 'items' | 'getProductName'>>): string {
  if (offer.kind === 'bill') return 'Whole bill'
  if (offer.kind === 'combo') {
    const items = offer.items ?? []
    return items.length ? items.map((item) => `${Number(item.quantity) > 1 ? `${Number(item.quantity)} × ` : ''}${item.productName ?? `Product #${item.productId}`}`).join(' + ') : '—'
  }
  if (offer.kind === 'buy_other') return `${offer.productName ?? '—'} → ${offer.getProductName ?? '—'}`
  if (offer.productName) return offer.productName
  if (offer.categoryName) return `All in ${offer.categoryName}`
  if (offer.kind === 'near_expiry') return 'Everything near its expiry date'
  return '—'
}

/** Offers whose name, product or category contains the words typed. */
export function searchOffers<T extends Pick<Offer, 'name' | 'productName' | 'categoryName'>>(offers: T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return offers
  return offers.filter((offer) => {
    const text = `${offer.name} ${offer.productName ?? ''} ${offer.categoryName ?? ''}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export type OfferSort = 'ending' | 'discount' | 'newest'

const STATUS_ORDER: Record<OfferStatusKey, number> = { running: 0, later: 1, usedUp: 2, off: 3, ended: 4 }

/**
 * ending: running offers ending first (no end date last), then later, used up,
 * off and ended; discount: most discount given first; newest: last added first.
 */
export function sortOffers(offers: Offer[], sort: OfferSort, today: string): Offer[] {
  const list = [...offers]
  if (sort === 'discount') return list.sort((a, b) => (b.usedDiscount ?? 0) - (a.usedDiscount ?? 0) || b.id - a.id)
  if (sort === 'newest') return list.sort((a, b) => b.id - a.id)
  const rank = (offer: Offer) => {
    const state = offerStatus(offer, today)
    const when = state.key === 'later' ? offer.startDate ?? '' : offer.endDate ?? '9999-12-31'
    return { order: STATUS_ORDER[state.key], when }
  }
  return list.sort((a, b) => {
    const ra = rank(a)
    const rb = rank(b)
    return ra.order - rb.order || ra.when.localeCompare(rb.when) || b.id - a.id
  })
}

export interface OfferSummary {
  running: number
  /** Switched on and starting in the next 7 days. */
  startingSoon: number
  /** Running and ending within 3 days (today included). */
  endingSoon: number
  /** Discount given this month by all offers. */
  monthDiscount: number
}

export function offerSummary(offers: Offer[], today: string): OfferSummary {
  const summary: OfferSummary = { running: 0, startingSoon: 0, endingSoon: 0, monthDiscount: 0 }
  for (const offer of offers) {
    const state = offerStatus(offer, today)
    if (state.key === 'running') summary.running += 1
    if (state.key === 'running' && state.daysLeft !== undefined && state.daysLeft <= 3) summary.endingSoon += 1
    if (state.key === 'later' && offer.startDate && daysFrom(today, offer.startDate) <= 7) summary.startingSoon += 1
    summary.monthDiscount += Number(offer.monthDiscount) || 0
  }
  summary.monthDiscount = Math.round(summary.monthDiscount * 100) / 100
  return summary
}

/**
 * A name from the choices, e.g. "Rice 10% off", "Soap buy 2 get 1 free",
 * "Biscuits ₹5 off", "Soap 3 for ₹100", "₹50 off on ₹500".
 */
export function suggestOfferName(
  kind: OfferKind, target: string, value: number, buyQty: number, getQty: number,
  extra: { minSpend?: number; getName?: string; expiryDays?: number } = {},
): string {
  const what = target.trim()
  let deal = ''
  if (kind === 'percent' && value > 0) deal = `${value}% off`
  else if (kind === 'flat' && value > 0) deal = `₹${value} off`
  else if (kind === 'buy_get' && buyQty > 0 && getQty > 0) deal = `buy ${buyQty} get ${getQty} free`
  else if (kind === 'qty_price' && buyQty > 0 && value > 0) deal = `${buyQty} for ₹${value}`
  else if (kind === 'bill') return value > 0 && Number(extra.minSpend) > 0 ? `₹${value} off on ₹${Number(extra.minSpend)}` : ''
  else if (kind === 'combo') return (what ? `${what} combo ₹${value > 0 ? value : ''}` : value > 0 ? `Combo ₹${value}` : '').trim().slice(0, 80)
  else if (kind === 'buy_other') {
    if (!(buyQty > 0 && getQty > 0)) return ''
    const get = (extra.getName ?? '').trim()
    return `Buy ${buyQty} ${what} get ${getQty} ${get} ${value >= 100 || !(value > 0) ? 'free' : `${value}% off`}`.replace(/\s+/g, ' ').trim().slice(0, 80)
  } else if (kind === 'near_expiry') return value > 0 ? `${what || 'Near expiry'} ${value}% off`.slice(0, 80) : ''
  const name = [what, deal].filter(Boolean).join(' ')
  return name.slice(0, 80)
}

export type QuickRange = 'weekend' | 'week' | 'monthEnd'

/**
 * weekend: the coming Saturday and Sunday (today when it is one of them);
 * week: today and the next 6 days; monthEnd: today to the last day of the month.
 */
export function quickRange(range: QuickRange, today: string): { startDate: string; endDate: string } {
  if (range === 'week') return { startDate: today, endDate: addDay(today, 6) }
  if (range === 'monthEnd') {
    const date = parse(today)
    return { startDate: today, endDate: format(new Date(date.getFullYear(), date.getMonth() + 1, 0)) }
  }
  const weekday = parse(today).getDay() // 0 Sunday … 6 Saturday
  if (weekday === 0) return { startDate: today, endDate: today }
  const saturday = addDay(today, 6 - weekday)
  return { startDate: saturday, endDate: addDay(saturday, 1) }
}

export interface CalendarBar {
  offer: Offer
  /** First and last day of the month it covers (1-based). */
  from: number
  to: number
  /** It started before this month / goes on after it. */
  before: boolean
  after: boolean
}

/** Days in the month of `month` (YYYY-MM-01 or any day of it). */
export function daysInMonth(month: string): number {
  const date = parse(month)
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
}

/** Offers that fall in the month, as bars from their first to last day in it; offers without dates fill the month. */
export function calendarBars(offers: Offer[], month: string): CalendarBar[] {
  const first = `${month.slice(0, 7)}-01`
  const days = daysInMonth(first)
  const last = `${month.slice(0, 7)}-${pad(days)}`
  const bars: CalendarBar[] = []
  for (const offer of offers) {
    const start = offer.startDate || '0000-01-01'
    const end = offer.endDate || '9999-12-31'
    if (end < first || start > last) continue
    const from = start < first ? 1 : Number(start.slice(8, 10))
    const to = end > last ? days : Number(end.slice(8, 10))
    bars.push({ offer, from, to, before: start < first, after: end > last })
  }
  return bars.sort((a, b) => a.from - b.from || a.to - b.to || a.offer.id - b.offer.id)
}

export interface LimitBar {
  label: string
  used: number
  max: number
  /** 0–100 */
  percent: number
  money: boolean
}

/** Progress of the offer's total limit and budget. */
export function limitBars(offer: Offer): LimitBar[] {
  const bars: LimitBar[] = []
  const bar = (label: string, used: number, max: number, money: boolean) =>
    bars.push({ label, used, max, money, percent: Math.min(100, Math.max(0, Math.round((used / max) * 100))) })
  const unitLabel = offer.kind === 'buy_get' || offer.kind === 'buy_other' ? 'Free units' : offer.kind === 'combo' ? 'Combos' : offer.kind === 'bill' ? 'Bills' : 'Units'
  if (offer.maxTotal) bar(unitLabel, Number(offer.usedUnits) || 0, offer.maxTotal, false)
  if (offer.budget) bar('Budget', Number(offer.usedDiscount) || 0, offer.budget, true)
  return bars
}
