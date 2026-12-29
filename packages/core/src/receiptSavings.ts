import type { Offer } from './types'
import { fromPaise, roundQty, toPaise } from './billing'
import { offerUsedUp } from './offers'

/*
 * Receipt lines that tell the customer what they saved and what is coming:
 * "You saved ₹X" split into below MRP, each offer used, discount and points,
 * and (when switched on in Settings) offers starting in the next few days.
 */

export type SavingsKind = 'mrp' | 'offer' | 'discount' | 'points'

export interface SavingsPart {
  kind: SavingsKind
  /** The offer's name (kind 'offer'). */
  name?: string
  amount: number
}

export interface SavingsInput {
  lines: Array<{ quantity: number; unitPrice: number; mrp?: number | null; offerName?: string | null; offerDiscount?: number | null }>
  /** The bill's whole discount: item discounts and offers, bill discount, bill offer and points. */
  discount: number
  billOffer?: { name: string; discount: number } | null
  loyaltyDiscount?: number
}

/**
 * What the customer saved, in parts that add up to "You saved": below MRP,
 * each offer (grouped by name, biggest first), the rest of the discount, and
 * loyalty points. Parts worth nothing are left out.
 */
export function savingsBreakdown(input: SavingsInput): SavingsPart[] {
  const mrpPaise = input.lines.reduce((sum, line) => {
    const mrp = Number(line.mrp)
    if (!(mrp > 0)) return sum
    return sum + Math.max(Math.round(roundQty(line.quantity) * (toPaise(mrp) - toPaise(line.unitPrice))), 0)
  }, 0)
  const offers = new Map<string, number>()
  const addOffer = (name: string | null | undefined, amount: number | null | undefined) => {
    const paise = toPaise(Number(amount) || 0)
    if (!(paise > 0)) return
    const key = String(name ?? '').trim() || 'Offer'
    offers.set(key, (offers.get(key) ?? 0) + paise)
  }
  for (const line of input.lines) addOffer(line.offerName, line.offerDiscount)
  if (input.billOffer) addOffer(input.billOffer.name, input.billOffer.discount)
  const offerPaise = [...offers.values()].reduce((sum, paise) => sum + paise, 0)
  const pointsPaise = Math.max(toPaise(Number(input.loyaltyDiscount) || 0), 0)
  const discountPaise = Math.max(toPaise(Number(input.discount) || 0) - offerPaise - pointsPaise, 0)

  const parts: SavingsPart[] = []
  if (mrpPaise > 0) parts.push({ kind: 'mrp', amount: fromPaise(mrpPaise) })
  for (const [name, paise] of [...offers].sort((a, b) => b[1] - a[1])) parts.push({ kind: 'offer', name, amount: fromPaise(paise) })
  if (discountPaise > 0) parts.push({ kind: 'discount', amount: fromPaise(discountPaise) })
  if (pointsPaise > 0) parts.push({ kind: 'points', amount: fromPaise(pointsPaise) })
  return parts
}

/** Whether the parts are worth printing: more than one, or any offer (so its name is shown). */
export function showSavingsParts(parts: SavingsPart[]): boolean {
  return parts.length > 1 || parts.some((part) => part.kind === 'offer')
}

const addDays = (day: string, days: number) => {
  const [year, month, date] = day.split('-').map(Number)
  const next = new Date(year, month - 1, date + days)
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`
}

/** "22 Dec" from YYYY-MM-DD. */
export function shortDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

/**
 * Offers switched on that start after today and within `days` days, soonest
 * first, at most `max`: "Rice 10% off from 22 Dec". Members-only and used-up
 * offers are left out (the receipt may be for a walk-in customer).
 */
export function comingOffers(offers: Offer[], today: string, days = 7, max = 2): string[] {
  const last = addDays(today, days)
  return offers
    .filter((offer) => offer.active && !offer.membersOnly && offer.startDate && offer.startDate > today && offer.startDate <= last)
    .filter((offer) => !offerUsedUp(offer))
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || a.id - b.id)
    .slice(0, Math.max(max, 0))
    .map((offer) => `${offer.name} from ${shortDay(offer.startDate as string)}`)
}
