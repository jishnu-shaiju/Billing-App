import { calculateBill, roundMoney, toPaise, type BillResult } from '@shop/core/billing'
import { maxRedeemable, pointsEarned, redeemValue, type LoyaltyConfig } from '@shop/core/loyalty'
import { applyBillOffers, billOfferHint, offerContextAt, offerHint, type OfferLine } from '@shop/core/offers'
import type { Offer as CoreOffer, OfferKind } from '@shop/core/types'

/*
 * What a bill comes to once the offers and the loyalty points are in. It
 * touches no database: the sale screen calls it to show the bill as it is
 * being made and saveBill calls it when the bill is saved, so the two always
 * agree. The rules themselves are the old app's, in @shop/core (offers,
 * loyalty, billing).
 *
 * Order, as in the old app: combos, then the best offer on each line, then
 * the best "spend and save" offer, then points. A typed-in bill discount
 * comes before the bill offer, so the offer never takes a bill below zero.
 */

export type { OfferKind }

/** One product of a combo and how many of it make one set. */
export interface ShopOfferItem {
  productId: string
  quantity: number
  productName?: string | null
}

export interface ShopOffer {
  id: string
  name: string
  kind: OfferKind
  productId: string | null
  categoryId: string | null
  /** A percentage (percent, buy_other, near_expiry) or rupees (flat, qty_price, bill, combo). */
  value: number
  buyQty: number
  getQty: number
  getProductId: string | null
  minSpend: number | null
  items: ShopOfferItem[]
  expiryDays: number | null
  startDate: string | null
  endDate: string | null
  /** 0 = Sunday … 6 = Saturday; null = every day. */
  days: number[] | null
  startTime: string | null
  endTime: string | null
  membersOnly: boolean
  maxPerBill: number | null
  maxTotal: number | null
  budget: number | null
  combinable: boolean
  active: boolean
  productName?: string | null
  categoryName?: string | null
  getProductName?: string | null
  /** Use so far on bills that are not cancelled. */
  usedUnits: number
  usedDiscount: number
  bills: number
  /** Discount given this month (only from listOffers). */
  monthDiscount?: number
  createdAt: string
}

/** Text ids as the whole numbers the old rules work with, and back. */
export function idNumbers() {
  const numbers = new Map<string, number>()
  const texts: string[] = ['']
  return {
    /** 0 for nothing. */
    number(id: string | null | undefined): number {
      if (!id) return 0
      let n = numbers.get(id)
      if (!n) {
        n = texts.length
        numbers.set(id, n)
        texts.push(id)
      }
      return n
    },
    text: (n: number): string => texts[n] ?? '',
  }
}

/** The offers as the old rules take them. Numbers follow the order made, so "newest first" still sorts. */
export function toCoreOffers(offers: ShopOffer[], ids = idNumbers()): { offers: CoreOffer[]; ids: ReturnType<typeof idNumbers>; byNumber: Map<number, ShopOffer> } {
  const byNumber = new Map<number, ShopOffer>()
  for (const offer of [...offers].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) byNumber.set(ids.number(offer.id), offer)
  const core = offers.map((o): CoreOffer => ({
    id: ids.number(o.id), name: o.name, kind: o.kind, productId: o.productId ? ids.number(o.productId) : null, categoryId: o.categoryId ? ids.number(o.categoryId) : null,
    value: o.value, buyQty: o.buyQty, getQty: o.getQty, startDate: o.startDate, endDate: o.endDate, active: o.active, maxPerBill: o.maxPerBill, maxTotal: o.maxTotal, budget: o.budget, combinable: o.combinable,
    getProductId: o.getProductId ? ids.number(o.getProductId) : null, getProductName: o.getProductName ?? null, minSpend: o.minSpend,
    items: o.kind === 'combo' ? o.items.map((item) => ({ productId: ids.number(item.productId), quantity: item.quantity, productName: item.productName ?? null })) : undefined,
    expiryDays: o.expiryDays, days: o.days, startTime: o.startTime, endTime: o.endTime, membersOnly: o.membersOnly, usedUnits: o.usedUnits, usedDiscount: o.usedDiscount,
    productName: o.productName ?? null, categoryName: o.categoryName ?? null, monthDiscount: o.monthDiscount,
  } as CoreOffer))
  return { offers: core, ids, byNumber }
}

export interface SaleLine {
  /** Null for a one-off item: no offer covers it. */
  productId: string | null
  categoryId?: string | null
  quantity: number
  unitPrice: number
  /** Discount typed in on this line, in rupees. */
  discount?: number
  gstRate?: number
}

/** What the shop has set up, read once for a bill (saleRules). */
export interface SaleRules {
  offers: ShopOffer[]
  /** Stock that expires soon, for near-expiry offers. */
  expiring: Array<{ productId: string; daysLeft: number; quantity: number }>
  loyalty: LoyaltyConfig
  roundOff: boolean
}

export interface SaleInput {
  lines: SaleLine[]
  /** Discount typed in on the whole bill, in rupees. */
  billDiscount?: number
  /** When the bill is made (the shop's clock). */
  at: Date
  /** A named customer is on the bill. */
  member: boolean
  /** The customer's points now. */
  pointsAvailable?: number
  /** Points the customer wants to use. */
  redeemPoints?: number
}

/** A sentence for the person, as a ShopError takes it. */
export interface Saying {
  template: string
  vars?: Record<string, string | number>
}

export interface AppliedShopOffer {
  offerId: string
  name: string
  /** Rupees off the line (or the bill). */
  discount: number
  /** Units the offer covered. */
  units: number
}

export interface SaleMath {
  /** The bill with every discount in: each line's `discount` is its typed-in discount plus its offer. */
  bill: BillResult
  lineOffers: Array<AppliedShopOffer | null>
  billOffer: AppliedShopOffer | null
  /** Everything the offers took off: line offers and the bill offer. */
  offerSavings: number
  /** Discounts typed in: on lines and on the bill. Only these count towards "a discount needs a Manager". */
  typedDiscount: number
  loyaltyRedeemed: number
  loyaltyDiscount: number
  loyaltyEarned: number
  /** Most points that can be used on this bill (0 when points cannot be used). */
  maxRedeem: number
  /** "Customer saves": offers, typed-in discounts and points together. */
  saved: number
  /** A nudge per line ("Add 1 more: it's free") and one for the bill ("Spend ₹40 more…"). */
  lineHints: Array<Saying | null>
  billHint: Saying | null
  /** Why the bill cannot be saved as it is. The figures are then worked out without the part that is wrong. */
  problem: Saying | null
}

/** The old rules write a hint as one English sentence; this takes it apart so it can be shown in Malayalam too. */
export function hintSaying(hint: string | null): Saying | null {
  if (!hint) return null
  let m = /^Add (\S+) more: (it’s|they’re) free \((.*)\)$/.exec(hint)
  if (m) return { template: m[2] === 'it’s' ? 'Add {more} more: it’s free ({name})' : 'Add {more} more: they’re free ({name})', vars: { more: m[1], name: m[3] } }
  m = /^Add (\S+) more to get (\S+) free \((.*)\)$/.exec(hint)
  if (m) return { template: 'Add {more} more to get {free} free ({name})', vars: { more: m[1], free: m[2], name: m[3] } }
  m = /^Add (\S+) more: (\S+) for (₹\S+) \((.*)\)$/.exec(hint)
  if (m) return { template: 'Add {more} more: {count} for {price} ({name})', vars: { more: m[1], count: m[2], price: m[3], name: m[4] } }
  m = /^Spend (₹\S+) more to get (₹\S+) off \((.*)\)$/.exec(hint)
  if (m) return { template: 'Spend {more} more to get {off} off ({name})', vars: { more: m[1], off: m[2], name: m[3] } }
  return { template: hint }
}

export function workOutSale(input: SaleInput, rules: SaleRules): SaleMath {
  const { offers, ids } = toCoreOffers(rules.offers)
  const context = offerContextAt(input.at, {
    member: input.member,
    expiring: rules.expiring.map((batch) => ({ productId: ids.number(batch.productId), daysLeft: batch.daysLeft, quantity: batch.quantity })),
  })
  const typed = input.lines.map((line) => Math.max(Number(line.discount) || 0, 0))
  const offerLines: OfferLine[] = input.lines.map((line, index) => ({
    productId: ids.number(line.productId), categoryId: line.categoryId ? ids.number(line.categoryId) : null, quantity: line.quantity, unitPrice: line.unitPrice, manualDiscount: typed[index],
  }))
  const applied = offers.length ? applyBillOffers(offerLines, offers, context) : { lines: offerLines.map(() => null), bill: null }
  const billDiscount = Math.max(Number(input.billDiscount) || 0, 0)
  const redeemAsked = Math.max(Math.floor(Number(input.redeemPoints) || 0), 0)
  let problem: Saying | null = null

  // An offer that may not be combined stands alone: no bill discount, no points.
  const strict = [...applied.lines, applied.bill].find((offer) => offer && !offer.combinable)
  if (strict && toPaise(billDiscount) > 0) problem = { template: 'The offer "{name}" cannot be combined with a bill discount. Remove the bill discount.', vars: { name: strict.name } }
  else if (strict && redeemAsked > 0) problem = { template: 'Loyalty points cannot be used on this bill: the offer "{name}" cannot be combined with other discounts.', vars: { name: strict.name } }

  const billLines = input.lines.map((line, index) => ({
    quantity: line.quantity, unitPrice: line.unitPrice, gstSlab: line.gstRate ?? 0, discount: roundMoney(typed[index] + (applied.lines[index]?.discount ?? 0)),
  }))
  let billOfferDiscount = 0
  if (applied.bill) billOfferDiscount = roundMoney(Math.min(applied.bill.discount, calculateBill(billLines, billDiscount).total))

  // Points are spent as more bill discount; they may not be worth more than the bill.
  const config = rules.loyalty
  const available = Math.max(Math.floor(Number(input.pointsAvailable) || 0), 0)
  const beforePoints = calculateBill(billLines, billDiscount + billOfferDiscount).total
  const maxRedeem = input.member && !strict ? maxRedeemable(available, beforePoints, config) : 0
  let redeemed = 0
  if (redeemAsked > 0 && !problem) {
    if (!config.enabled) problem = { template: 'Loyalty points are switched off.' }
    else if (!input.member) problem = { template: 'Choose the customer to use loyalty points.' }
    else if (redeemAsked > available) problem = { template: 'The customer has only {points} points.', vars: { points: available } }
    else if (config.minRedeem > 0 && redeemAsked < config.minRedeem) problem = { template: 'At least {points} points must be used at a time.', vars: { points: config.minRedeem } }
    else if (toPaise(redeemValue(redeemAsked, config)) > toPaise(beforePoints)) problem = { template: 'The points are worth more than the bill. Use fewer points.' }
    else redeemed = redeemAsked
  }
  const loyaltyDiscount = redeemed > 0 ? redeemValue(redeemed, config) : 0

  // The bill offer and the points are spread over the lines like a bill discount, so each line's GST is on what was paid.
  const bill = calculateBill(billLines, billDiscount + billOfferDiscount + loyaltyDiscount, { roundOff: rules.roundOff })
  const loyaltyEarned = input.member ? pointsEarned(bill.total, config) : 0

  const lineOffers = applied.lines.map((offer): AppliedShopOffer | null => (offer ? { offerId: ids.text(offer.offerId), name: offer.name, discount: offer.discount, units: offer.units } : null))
  const billOffer: AppliedShopOffer | null = applied.bill && billOfferDiscount > 0 ? { offerId: ids.text(applied.bill.offerId), name: applied.bill.name, discount: billOfferDiscount, units: 1 } : null
  const offerSavings = roundMoney(lineOffers.reduce((sum, offer) => sum + (offer?.discount ?? 0), 0) + billOfferDiscount)
  const typedDiscount = roundMoney(typed.reduce((sum, discount) => sum + discount, 0) + billDiscount)

  return {
    bill, lineOffers, billOffer, offerSavings, typedDiscount, loyaltyRedeemed: redeemed, loyaltyDiscount, loyaltyEarned, maxRedeem,
    saved: bill.discount,
    lineHints: offerLines.map((line) => (offers.length && line.productId > 0 ? hintSaying(offerHint(line, offers, context)) : null)),
    billHint: offers.length ? hintSaying(billOfferHint(offerLines, applied, offers, context)) : null,
    problem,
  }
}
