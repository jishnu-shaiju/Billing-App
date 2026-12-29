import { offerStatus, type OfferStatusKey } from '@shop/core/offerView'
import { toCoreOffers, type OfferKind, type ShopOffer } from '@shop/data'
import { qty, rupees } from '../../ui'

/* How an offer is said on the screen, in the screen language. (The old rules say these in English only.) */

type Translate = (text: string, vars?: Record<string, string | number | null | undefined>) => string

export const KINDS: Array<{ id: OfferKind; label: string }> = [
  { id: 'percent', label: '% off' },
  { id: 'flat', label: '₹ off each' },
  { id: 'buy_get', label: 'Buy X get Y free' },
  { id: 'qty_price', label: 'Quantity price' },
  { id: 'bill', label: 'Spend & save' },
  { id: 'combo', label: 'Combo' },
  { id: 'buy_other', label: 'Buy X get another' },
  { id: 'near_expiry', label: 'Near expiry' },
]

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "29 Dec" from YYYY-MM-DD. */
export function shortDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

/** The deal in a few words: "10% off", "Buy 2 get 1 free", "3 for ₹100". */
export function dealText(t: Translate, offer: Pick<ShopOffer, 'kind' | 'value' | 'buyQty' | 'getQty' | 'minSpend' | 'expiryDays' | 'getProductName'>): string {
  const value = Number(offer.value) || 0
  switch (offer.kind) {
    case 'percent': return t('{percent}% off', { percent: qty(value) })
    case 'flat': return t('{amount} off each', { amount: rupees(value) })
    case 'buy_get': return t('Buy {buy} get {get} free', { buy: qty(offer.buyQty), get: qty(offer.getQty) })
    case 'qty_price': return t('{count} for {amount}', { count: qty(offer.buyQty), amount: rupees(value) })
    case 'bill': return t('{amount} off on {spend} or more', { amount: rupees(value), spend: rupees(offer.minSpend ?? 0) })
    case 'combo': return t('Together for {amount}', { amount: rupees(value) })
    case 'buy_other': return value >= 100
      ? t('Buy {buy}, get {get} {name} free', { buy: qty(offer.buyQty), get: qty(offer.getQty), name: offer.getProductName ?? '' })
      : t('Buy {buy}, get {get} {name} at {percent}% off', { buy: qty(offer.buyQty), get: qty(offer.getQty), name: offer.getProductName ?? '', percent: qty(value) })
    case 'near_expiry': return t('{percent}% off stock that expires within {days} days', { percent: qty(value), days: offer.expiryDays ?? 0 })
    default: return ''
  }
}

/** What it is on: the product, the category, the combo's products or the whole bill. */
export function targetText(t: Translate, offer: ShopOffer): string {
  if (offer.kind === 'bill') return t('Whole bill')
  if (offer.kind === 'combo') return offer.items.map((item) => `${item.quantity > 1 ? `${qty(item.quantity)} × ` : ''}${item.productName ?? ''}`).join(' + ')
  if (offer.kind === 'buy_other') return `${offer.productName ?? ''} → ${offer.getProductName ?? ''}`
  if (offer.productName) return offer.productName
  if (offer.categoryName) return t('Everything in {category}', { category: offer.categoryName })
  return t('Everything near its expiry date')
}

/** When it runs: dates, weekdays, hours, members. */
export function whenText(t: Translate, offer: ShopOffer): string {
  const parts: string[] = []
  if (offer.startDate && offer.endDate) parts.push(`${shortDay(offer.startDate)} – ${shortDay(offer.endDate)}`)
  else if (offer.startDate) parts.push(t('from {day}', { day: shortDay(offer.startDate) }))
  else if (offer.endDate) parts.push(t('till {day}', { day: shortDay(offer.endDate) }))
  if (offer.days?.length) parts.push(offer.days.map((d) => t(DAY_NAMES[d])).join(', '))
  if (offer.startTime && offer.endTime) parts.push(`${offer.startTime}–${offer.endTime}`)
  if (offer.membersOnly) parts.push(t('Members only'))
  return parts.join(' · ')
}

const STATUS_NAMES: Record<OfferStatusKey, string> = { running: 'Running', later: 'Starts later', usedUp: 'Used up', ended: 'Ended', off: 'Switched off' }

/** Running, starts later, used up, ended or switched off — with the days left when it ends soon. */
export function statusOf(t: Translate, offer: ShopOffer, today: string): { key: OfferStatusKey; text: string; endsSoon: boolean } {
  const status = offerStatus(toCoreOffers([offer]).offers[0], today)
  const endsSoon = status.key === 'running' && status.daysLeft !== undefined && status.daysLeft <= 3
  const text = endsSoon ? (status.daysLeft === 0 ? t('Ends today') : t('Ends in {days} days', { days: status.daysLeft ?? 0 })) : t(STATUS_NAMES[status.key])
  return { key: status.key, text, endsSoon }
}
