import type { Offer, OfferKind } from './types'
import { roundMoney, roundQty, toPaise } from './billing'

/*
 * Automatic offers, worked out the same way by the till (for display) and by
 * the main process (the source of truth when a bill is saved).
 *
 * Line offers (one per line; when several apply the biggest discount wins):
 * - percent:     value% off the line.
 * - flat:        ₹value off each unit (never below zero).
 * - buy_get:     for every buyQty + getQty units, getQty are free (same product).
 * - qty_price:   every buyQty units cost ₹value together ("3 for ₹100").
 * - buy_other:   for every buyQty of the product, getQty of another product
 *                (getProductId) at value% off (100 = free). The discount is on
 *                the other product's line, and only when both are on the bill.
 * - near_expiry: value% off the stock of a product that expires within
 *                expiryDays (from the expiry dates on purchases).
 *
 * Combos (combo) are worked out first: the products in `items` bought
 * together cost ₹value per set. Their discount is spread over those lines,
 * and a line in a combo gets no other offer.
 *
 * A bill offer (bill) comes last: ₹value off when the bill, after the line
 * offers, comes to at least ₹minSpend. The best one is used.
 *
 * Any offer can run only on some days of the week (days), at some hours
 * (startTime–endTime), and only for named customers (membersOnly).
 *
 * Limits: an offer may cover at most `maxPerBill` units on one bill, `maxTotal`
 * units over all bills, and give at most `budget` rupees over all bills. The
 * units are the discounted units, the free units (buy X get Y), the sets
 * (combo) or the bills (bill offer). An offer that may not be combined
 * (`combinable` false) is not used on a line with its own typed-in discount,
 * and the bill may not also have a bill discount or loyalty points.
 */

export interface OfferLine {
  productId: number
  categoryId?: number | null
  quantity: number
  unitPrice: number
  /** Discount typed in on this line (not the offer); 0 when none. */
  manualDiscount?: number
}

export interface AppliedOffer {
  offerId: number
  name: string
  /** Discount in rupees for the whole line (or the bill, for a bill offer). */
  discount: number
  /** Units the offer covered: discounted units, free units, combo sets, or 1 for a bill offer. */
  units: number
  /** False when the offer may not be combined with other discounts. */
  combinable: boolean
}

/** When and for whom the bill is made, and the stock that expires soon. */
export interface OfferContext {
  /** Local day, YYYY-MM-DD. */
  day: string
  /** Minutes after local midnight. Unknown: offers that run only at some hours are left out. */
  minutes?: number
  /** 0 = Sunday … 6 = Saturday; worked out from `day` when missing. */
  weekday?: number
  /** A named customer (not walk-in) is on the bill. */
  member?: boolean
  /** Stock that expires soon, per product: days left (0 = today) and how much. */
  expiring?: Array<{ productId: number; daysLeft: number; quantity: number }>
}

export const LINE_OFFER_KINDS: readonly OfferKind[] = ['percent', 'flat', 'buy_get', 'qty_price', 'buy_other', 'near_expiry']
export const OFFER_KINDS: readonly OfferKind[] = [...LINE_OFFER_KINDS, 'combo', 'bill']

/** Local calendar day (YYYY-MM-DD) of a date or ISO time. */
export function localDay(value: Date | string = new Date()): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return localDay(new Date())
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The offer context for a moment (local day, weekday and time). */
export function offerContextAt(value: Date | string = new Date(), extra: Pick<OfferContext, 'member' | 'expiring'> = {}): OfferContext {
  const parsed = value instanceof Date ? value : new Date(value)
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed
  return { day: localDay(date), minutes: date.getHours() * 60 + date.getMinutes(), weekday: date.getDay(), ...extra }
}

function weekdayOf(day: string): number {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, (month || 1) - 1, date || 1).getDay()
}

const asContext = (when: string | OfferContext): OfferContext => (typeof when === 'string' ? { day: when } : when)

/** "HH:MM" → minutes after midnight, or null. */
export function timeMinutes(text: unknown): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text ?? ''))
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

/** Has the offer reached its total units or its budget? */
export function offerUsedUp(offer: Pick<Offer, 'maxTotal' | 'budget' | 'usedUnits' | 'usedDiscount'>): boolean {
  if (Number(offer.maxTotal) > 0 && roundQty(Number(offer.usedUnits) || 0) >= roundQty(Number(offer.maxTotal))) return true
  if (Number(offer.budget) > 0 && toPaise(Number(offer.usedDiscount) || 0) >= toPaise(Number(offer.budget))) return true
  return false
}

/** Does the offer run at this time of the week? (No days or hours set: always.) */
export function offerRunsAt(offer: Pick<Offer, 'days' | 'startTime' | 'endTime'>, when: string | OfferContext): boolean {
  const context = asContext(when)
  const days = Array.isArray(offer.days) ? offer.days : []
  if (days.length && !days.includes(context.weekday ?? weekdayOf(context.day))) return false
  const start = timeMinutes(offer.startTime)
  const end = timeMinutes(offer.endTime)
  if (start === null || end === null || start === end) return true
  if (context.minutes === undefined) return false
  const now = context.minutes
  return start < end ? now >= start && now < end : now >= start || now < end
}

/**
 * Is the offer on, on this day (and time)? Start and end days are included; a
 * used-up offer is not on. A members-only offer needs a member on the bill
 * (when a context is given).
 */
export function isOfferLive(offer: Offer, when: string | OfferContext): boolean {
  const context = asContext(when)
  if (!offer.active) return false
  if (offer.startDate && context.day < offer.startDate) return false
  if (offer.endDate && context.day > offer.endDate) return false
  if (offer.membersOnly && !context.member) return false
  if (!offerRunsAt(offer, context)) return false
  return !offerUsedUp(offer)
}

/** Is the line one the offer is about (product or category; for buy_other, the product given)? */
export function offerApplies(offer: Offer, line: OfferLine): boolean {
  if (!(line.productId > 0)) return false
  if (offer.kind === 'bill' || offer.kind === 'combo') return false
  if (offer.kind === 'buy_other') return !!offer.getProductId && offer.getProductId === line.productId
  if (offer.productId) return offer.productId === line.productId
  if (offer.categoryId) return !!line.categoryId && offer.categoryId === line.categoryId
  return offer.kind === 'near_expiry'
}

/** What the rest of the bill means for one line: units of the buy_other product, stock expiring soon. */
interface LineExtras {
  /** buy_other: free units still allowed on this bill (from the product bought). */
  bonusUnits?: number
  /** near_expiry: units of this product that expire soon and are not yet discounted. */
  expiringUnits?: number
}

const clampPercent = (value: unknown) => Math.min(Math.max(Number(value) || 0, 0), 100)

/**
 * The offer on one line, covering at most `unitCap` units and giving at most
 * `paiseCap` paise: the discount in paise and the units covered.
 */
function offerOnLine(offer: Offer, line: OfferLine, unitCap = Infinity, paiseCap = Infinity, extras: LineExtras = {}): { paise: number; units: number } {
  const quantity = roundQty(line.quantity)
  const unitPaise = toPaise(line.unitPrice)
  const grossPaise = Math.round(quantity * unitPaise)
  if (!(quantity > 0) || unitPaise <= 0 || !(unitCap > 0) || !(paiseCap > 0)) return { paise: 0, units: 0 }
  let paise = 0
  let units = 0
  if (offer.kind === 'percent') {
    units = roundQty(Math.min(quantity, unitCap))
    paise = Math.round((Math.round(units * unitPaise) * clampPercent(offer.value)) / 100)
  } else if (offer.kind === 'flat') {
    units = roundQty(Math.min(quantity, unitCap))
    paise = Math.round(units * Math.min(toPaise(offer.value), unitPaise))
  } else if (offer.kind === 'buy_get') {
    const buy = Number(offer.buyQty) || 0
    const get = Number(offer.getQty) || 0
    if (buy > 0 && get > 0) {
      const sets = Math.floor(roundQty(quantity / (buy + get)) + 1e-9)
      units = roundQty(Math.min(sets * get, unitCap))
      paise = Math.round(units * unitPaise)
    }
  } else if (offer.kind === 'qty_price') {
    const buy = Number(offer.buyQty) || 0
    const setPaise = toPaise(offer.value)
    if (buy > 0 && setPaise > 0) {
      const sets = Math.floor(roundQty(Math.min(quantity, unitCap) / buy) + 1e-9)
      const savePerSet = Math.round(buy * unitPaise) - setPaise
      if (sets > 0 && savePerSet > 0) {
        units = roundQty(sets * buy)
        paise = sets * savePerSet
      }
    }
  } else if (offer.kind === 'buy_other') {
    units = roundQty(Math.min(quantity, unitCap, Math.max(extras.bonusUnits ?? 0, 0)))
    paise = Math.round((Math.round(units * unitPaise) * clampPercent(offer.value || 100)) / 100)
  } else if (offer.kind === 'near_expiry') {
    units = roundQty(Math.min(quantity, unitCap, Math.max(extras.expiringUnits ?? 0, 0)))
    paise = Math.round((Math.round(units * unitPaise) * clampPercent(offer.value)) / 100)
  }
  paise = Math.min(Math.max(paise, 0), grossPaise, paiseCap)
  return paise > 0 && units > 0 ? { paise, units } : { paise: 0, units: 0 }
}

/** Discount the offer gives on the line, in paise (0 when it gives nothing), before any limits. */
export function offerDiscountPaise(offer: Offer, line: OfferLine): number {
  return offerOnLine(offer, line, Infinity, Infinity, { bonusUnits: Infinity, expiringUnits: Infinity }).paise
}

export interface BillOffers {
  /** The offer on each line, in line order (a combo shows on every line in it). */
  lines: Array<AppliedOffer | null>
  /** The bill offer (spend ₹X get ₹Y off), or null. */
  bill: AppliedOffer | null
}

type Room = { units: number; paise: number }

/**
 * Every offer on a bill: combos first, then one offer per line, then a bill
 * offer, keeping to each offer's limits (per bill, total units, budget). The
 * till and the main process both use this, so they always agree.
 */
export function applyBillOffers(lines: OfferLine[], offers: Offer[], when: string | OfferContext): BillOffers {
  const context = asContext(when)
  const live = offers.filter((offer) => isOfferLive(offer, context))
  const room = new Map<number, Room>()
  const roomFor = (offer: Offer): Room => {
    let left = room.get(offer.id)
    if (!left) {
      const perBill = Number(offer.maxPerBill) > 0 ? Number(offer.maxPerBill) : Infinity
      const total = Number(offer.maxTotal) > 0 ? Number(offer.maxTotal) - (Number(offer.usedUnits) || 0) : Infinity
      const budget = Number(offer.budget) > 0 ? toPaise(Number(offer.budget)) - toPaise(Number(offer.usedDiscount) || 0) : Infinity
      left = { units: roundQty(Math.min(perBill, total)), paise: budget }
      room.set(offer.id, left)
    }
    return left
  }
  const result: Array<AppliedOffer | null> = lines.map(() => null)
  const applied = (offer: Offer, paise: number, units: number): AppliedOffer => ({
    offerId: offer.id, name: offer.name, discount: paise / 100, units, combinable: offer.combinable !== false,
  })
  const canUse = (offer: Offer, line: OfferLine) => line.productId > 0 && !(offer.combinable === false && Number(line.manualDiscount) > 0)

  // 1. Combos, biggest saving per set first.
  const claimed = new Set<number>()
  const combos = live
    .filter((offer) => offer.kind === 'combo' && Array.isArray(offer.items) && offer.items.length >= 2 && toPaise(offer.value) > 0)
    .map((offer) => ({ offer, price: (productId: number) => lines.find((line) => line.productId === productId)?.unitPrice ?? 0 }))
    .map(({ offer, price }) => ({ offer, saving: offer.items!.reduce((sum, item) => sum + Math.round(Number(item.quantity) * toPaise(price(item.productId))), 0) - toPaise(offer.value) }))
    .sort((a, b) => b.saving - a.saving)
  for (const { offer } of combos) {
    const items = offer.items!
    const linesOf = (productId: number) => lines.map((line, index) => ({ line, index })).filter(({ line, index }) => line.productId === productId && !claimed.has(index) && canUse(offer, line))
    const groups = items.map((item) => ({ item, entries: linesOf(item.productId) }))
    if (groups.some((group) => !group.entries.length)) continue
    const left = roomFor(offer)
    let sets = Math.min(...groups.map(({ item, entries }) => Math.floor(roundQty(entries.reduce((sum, e) => sum + roundQty(e.line.quantity), 0) / Number(item.quantity)) + 1e-9)))
    sets = Math.min(sets, Math.floor(left.units + 1e-9))
    if (!(sets > 0)) continue
    const setGross = groups.reduce((sum, { item, entries }) => sum + Math.round(Number(item.quantity) * toPaise(entries[0].line.unitPrice)), 0)
    const perSet = setGross - toPaise(offer.value)
    if (perSet <= 0) continue
    const totalPaise = Math.min(sets * perSet, left.paise)
    if (!(totalPaise > 0)) continue
    // Spread the saving over the products by their share of a set, then over each product's lines by quantity.
    let given = 0
    const shares: Array<{ index: number; paise: number }> = []
    groups.forEach(({ item, entries }, groupIndex) => {
      const productPaise = groupIndex === groups.length - 1
        ? totalPaise - given
        : Math.floor((totalPaise * Math.round(Number(item.quantity) * toPaise(entries[0].line.unitPrice))) / setGross)
      given += productPaise
      const quantity = entries.reduce((sum, e) => sum + roundQty(e.line.quantity), 0)
      let spread = 0
      entries.forEach((entry, entryIndex) => {
        const paise = entryIndex === entries.length - 1 ? productPaise - spread : Math.floor((productPaise * roundQty(entry.line.quantity)) / quantity)
        spread += paise
        shares.push({ index: entry.index, paise })
      })
    })
    // Never more off a line than it costs (can only happen when a product's lines have different prices).
    if (shares.some(({ index, paise }) => paise > Math.round(roundQty(lines[index].quantity) * toPaise(lines[index].unitPrice)))) continue
    shares.forEach(({ index, paise }, shareIndex) => {
      claimed.add(index)
      result[index] = applied(offer, paise, shareIndex === 0 ? sets : 0)
    })
    left.units = roundQty(left.units - sets)
    left.paise -= totalPaise
  }

  // 2. One offer per line.
  const boughtQty = new Map<number, number>()
  for (const line of lines) if (line.productId > 0) boughtQty.set(line.productId, roundQty((boughtQty.get(line.productId) ?? 0) + roundQty(line.quantity)))
  const bonusLeft = new Map<number, number>()
  const bonusFor = (offer: Offer) => {
    if (!bonusLeft.has(offer.id)) {
      const buy = Number(offer.buyQty) || 0
      const get = Number(offer.getQty) || 0
      const bought = offer.productId ? boughtQty.get(offer.productId) ?? 0 : 0
      bonusLeft.set(offer.id, buy > 0 && get > 0 ? Math.floor(roundQty(bought / buy) + 1e-9) * get : 0)
    }
    return bonusLeft.get(offer.id) as number
  }
  const expiringLeft = new Map<string, number>()
  const expiringFor = (offer: Offer, productId: number) => {
    const key = `${offer.id}:${productId}`
    if (!expiringLeft.has(key)) {
      const within = Math.max(Number(offer.expiryDays) || 0, 0)
      const quantity = (context.expiring ?? [])
        .filter((batch) => batch.productId === productId && batch.daysLeft >= 0 && batch.daysLeft <= within)
        .reduce((sum, batch) => sum + Math.max(Number(batch.quantity) || 0, 0), 0)
      expiringLeft.set(key, roundQty(quantity))
    }
    return expiringLeft.get(key) as number
  }
  lines.forEach((line, index) => {
    if (claimed.has(index)) return
    let best: { offer: Offer; paise: number; units: number } | null = null
    for (const offer of live) {
      if (!LINE_OFFER_KINDS.includes(offer.kind) || !offerApplies(offer, line) || !canUse(offer, line)) continue
      const left = roomFor(offer)
      const extras: LineExtras = {
        bonusUnits: offer.kind === 'buy_other' ? bonusFor(offer) : undefined,
        expiringUnits: offer.kind === 'near_expiry' ? expiringFor(offer, line.productId) : undefined,
      }
      const { paise, units } = offerOnLine(offer, line, left.units, left.paise, extras)
      // Ties go to the product offer (more specific), then the older offer.
      if (paise > 0 && (!best || paise > best.paise || (paise === best.paise && offer.productId && !best.offer.productId))) {
        best = { offer, paise, units }
      }
    }
    if (!best) return
    const left = roomFor(best.offer)
    left.units = roundQty(left.units - best.units)
    left.paise -= best.paise
    if (best.offer.kind === 'buy_other') bonusLeft.set(best.offer.id, roundQty(bonusFor(best.offer) - best.units))
    if (best.offer.kind === 'near_expiry') expiringLeft.set(`${best.offer.id}:${line.productId}`, roundQty(expiringFor(best.offer, line.productId) - best.units))
    result[index] = applied(best.offer, best.paise, best.units)
  })

  // 3. The best bill offer the bill reaches.
  const netPaise = billNetPaise(lines, result)
  let bill: AppliedOffer | null = null
  const anyManual = lines.some((line) => Number(line.manualDiscount) > 0)
  for (const offer of live) {
    if (offer.kind !== 'bill') continue
    if (offer.combinable === false && anyManual) continue
    if (netPaise < toPaise(Number(offer.minSpend) || 0)) continue
    const left = roomFor(offer)
    if (!(left.units >= 1)) continue
    const paise = Math.min(toPaise(offer.value), netPaise, left.paise)
    if (paise > 0 && (!bill || paise > toPaise(bill.discount))) bill = applied(offer, paise, 1)
  }
  return { lines: result, bill }
}

/** What the lines come to after typed-in discounts and line offers, in paise. */
function billNetPaise(lines: OfferLine[], applied: Array<AppliedOffer | null>): number {
  return lines.reduce((sum, line, index) => {
    const gross = Math.round(roundQty(line.quantity) * toPaise(line.unitPrice))
    return sum + Math.max(gross - toPaise(Number(line.manualDiscount) || 0) - toPaise(applied[index]?.discount ?? 0), 0)
  }, 0)
}

/** The offer on every line of a bill (see applyBillOffers), without the bill offer. */
export function applyOffers(lines: OfferLine[], offers: Offer[], when: string | OfferContext): Array<AppliedOffer | null> {
  return applyBillOffers(lines, offers, when).lines
}

/** The best live offer for a line on its own, or null. */
export function bestOffer(line: OfferLine, offers: Offer[], when: string | OfferContext): AppliedOffer | null {
  return applyOffers([line], offers, when)[0]
}

/**
 * Why the bill cannot be saved as it is: an offer on it may not be combined
 * with a bill discount or loyalty points. Null when there is no clash.
 */
export function offerClash(applied: Array<AppliedOffer | null>, billDiscount: number, redeemPoints: number, billOffer: AppliedOffer | null = null): string | null {
  const strict = [...applied, billOffer].find((offer) => offer && !offer.combinable)
  if (!strict) return null
  if (toPaise(billDiscount) > 0) return `The offer "${strict.name}" cannot be combined with a bill discount. Remove the bill discount.`
  if (redeemPoints > 0) return `Loyalty points cannot be used on this bill: the offer "${strict.name}" cannot be combined with other discounts.`
  return null
}

type PriceFields = Pick<Offer, 'kind' | 'value' | 'buyQty' | 'getQty'>

/** Price of one unit after the offer, at its best (a full set). Offers on the bill or on other products leave it as it is. */
export function offerUnitPrice(offer: PriceFields, price: number): number {
  if (offer.kind === 'percent' || offer.kind === 'near_expiry') return roundMoney(price * (1 - clampPercent(offer.value) / 100))
  if (offer.kind === 'flat') return roundMoney(Math.max(price - (Number(offer.value) || 0), 0))
  const buy = Number(offer.buyQty) || 0
  const get = Number(offer.getQty) || 0
  if (offer.kind === 'buy_get') return buy > 0 && get > 0 ? roundMoney((price * buy) / (buy + get)) : price
  if (offer.kind === 'qty_price') return buy > 0 && Number(offer.value) > 0 ? roundMoney(Math.min(Number(offer.value) / buy, price)) : price
  return price
}

export interface OfferLoss {
  productId: number
  name: string
  price: number
  offerPrice: number
  cost: number
}

interface LossProduct { id: number; name: string; price: number; cost?: number | null; categoryId?: number | null }

/**
 * Products the offer would sell below their purchase price, and how many have
 * no purchase price to check against. A combo is checked as a whole (its
 * price against what its products cost); a buy_other offer checks the product
 * given. Bill offers are not checked.
 */
export function offerLosses(
  offer: Pick<Offer, 'kind' | 'value' | 'buyQty' | 'getQty' | 'productId' | 'categoryId'> & Partial<Pick<Offer, 'items' | 'getProductId' | 'name'>>,
  products: LossProduct[],
): { checked: number; noCost: number; losses: OfferLoss[] } {
  if (offer.kind === 'bill') return { checked: 0, noCost: 0, losses: [] }
  if (offer.kind === 'combo') {
    const items = (offer.items ?? []).map((item) => ({ item, product: products.find((p) => p.id === item.productId) })).filter((entry) => entry.product)
    if (!items.length) return { checked: 0, noCost: 0, losses: [] }
    const noCost = items.filter(({ product }) => !(Number(product!.cost) > 0)).length
    if (noCost) return { checked: items.length, noCost, losses: [] }
    const cost = roundMoney(items.reduce((sum, { item, product }) => sum + Number(item.quantity) * Number(product!.cost), 0))
    const price = roundMoney(items.reduce((sum, { item, product }) => sum + Number(item.quantity) * Number(product!.price), 0))
    const losses = toPaise(Number(offer.value)) < toPaise(cost)
      ? [{ productId: items[0].product!.id, name: offer.name || 'Combo', price, offerPrice: roundMoney(Number(offer.value)), cost }]
      : []
    return { checked: items.length, noCost: 0, losses }
  }
  const covered = products.filter((p) => {
    if (offer.kind === 'buy_other') return !!offer.getProductId && p.id === offer.getProductId
    if (offer.productId) return p.id === offer.productId
    if (offer.categoryId) return p.categoryId === offer.categoryId
    return offer.kind === 'near_expiry'
  })
  // Stock near its expiry is often sold below cost on purpose: only say so for one product or category.
  if (offer.kind === 'near_expiry' && !offer.productId && !offer.categoryId) return { checked: covered.length, noCost: 0, losses: [] }
  const losses: OfferLoss[] = []
  let noCost = 0
  for (const product of covered) {
    const cost = Number(product.cost) || 0
    if (!(cost > 0)) {
      noCost += 1
      continue
    }
    const offerPrice = offer.kind === 'buy_other'
      ? roundMoney(Number(product.price) * (1 - clampPercent(offer.value || 100) / 100))
      : offerUnitPrice(offer, Number(product.price) || 0)
    if (toPaise(offerPrice) < toPaise(cost)) losses.push({ productId: product.id, name: product.name, price: Number(product.price) || 0, offerPrice, cost })
  }
  return { checked: covered.length, noCost, losses }
}

const MAX_LIMIT = 10_000_000

/** Checks an offer before it is saved; returns an error message or null. */
export function offerError(offer: Partial<Offer>): string | null {
  if (!offer.name || !String(offer.name).trim()) return 'Give the offer a name.'
  if (String(offer.name).trim().length > 80) return 'The offer name must be at most 80 characters.'
  const kind = offer.kind as OfferKind
  if (!OFFER_KINDS.includes(kind)) return 'Choose the type of offer.'
  const value = Number(offer.value)
  const buy = Number(offer.buyQty)
  const get = Number(offer.getQty)
  const scoped = !!offer.productId || !!offer.categoryId
  if (kind === 'percent' || kind === 'flat' || kind === 'buy_get' || kind === 'qty_price') {
    if (!offer.productId === !offer.categoryId) return 'Choose either one product or one category.'
  }
  if (kind === 'buy_get' && !offer.productId) return 'Buy X get Y works on one product.'
  if (kind === 'percent' && !(value > 0 && value <= 100)) return 'The percentage must be more than 0 and at most 100.'
  if (kind === 'flat' && !(value > 0)) return 'Enter the rupees off each unit.'
  if (kind === 'buy_get' && (!(buy > 0) || !(get > 0))) return 'Enter how many to buy and how many are free.'
  if (kind === 'qty_price') {
    if (!(Number.isInteger(buy) && buy >= 2 && buy <= 1000)) return 'Enter how many make the set (2 or more), e.g. 3 for ₹100.'
    if (!(value > 0 && value <= MAX_LIMIT)) return 'Enter the price for the set.'
  }
  if (kind === 'bill') {
    if (scoped) return 'A bill offer is on the whole bill, not a product or category.'
    const minSpend = Number(offer.minSpend)
    if (!(minSpend > 0 && minSpend <= MAX_LIMIT)) return 'Enter how much the bill must come to.'
    if (!(value > 0)) return 'Enter the rupees off the bill.'
    if (value >= minSpend) return 'The rupees off must be less than the bill amount needed.'
  }
  if (kind === 'combo') {
    if (scoped) return 'Choose the combo products in the list, not one product or category.'
    const items = Array.isArray(offer.items) ? offer.items : []
    if (items.length < 2) return 'A combo needs at least 2 products.'
    if (items.length > 10) return 'A combo can have at most 10 products.'
    if (new Set(items.map((item) => Number(item.productId))).size !== items.length) return 'Each product can be in the combo only once.'
    if (items.some((item) => !(Number(item.productId) > 0))) return 'Choose every product in the combo.'
    if (items.some((item) => !(Number.isInteger(Number(item.quantity)) && Number(item.quantity) >= 1 && Number(item.quantity) <= 100))) return 'Each combo product needs a quantity from 1 to 100.'
    if (!(value > 0 && value <= MAX_LIMIT)) return 'Enter the combo price.'
  }
  if (kind === 'buy_other') {
    if (!offer.productId) return 'Choose the product the customer buys.'
    if (offer.categoryId) return 'Buy X get another item works on one product.'
    if (!offer.getProductId) return 'Choose the product they get.'
    if (Number(offer.getProductId) === Number(offer.productId)) return 'For the same product, use Buy X get Y free.'
    if (!(buy > 0) || !(get > 0)) return 'Enter how many to buy and how many they get.'
    if (!(value > 0 && value <= 100)) return 'The discount on the item they get must be from 1% to 100% (100% = free).'
  }
  if (kind === 'near_expiry') {
    if (offer.productId && offer.categoryId) return 'Choose one product, one category, or neither (everything).'
    if (!(value > 0 && value <= 100)) return 'The percentage must be more than 0 and at most 100.'
    const days = Number(offer.expiryDays)
    if (!(Number.isInteger(days) && days >= 0 && days <= 365)) return 'Enter the days before expiry, from 0 (expires today) to 365.'
  }
  const day = /^\d{4}-\d{2}-\d{2}$/
  if (offer.startDate && !day.test(offer.startDate)) return 'Invalid start date.'
  if (offer.endDate && !day.test(offer.endDate)) return 'Invalid end date.'
  if (offer.startDate && offer.endDate && offer.endDate < offer.startDate) return 'The end date is before the start date.'
  if (offer.days !== undefined && offer.days !== null) {
    if (!Array.isArray(offer.days) || offer.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6) || new Set(offer.days).size !== offer.days.length) return 'Invalid days of the week.'
  }
  const hasStart = !!offer.startTime
  const hasEnd = !!offer.endTime
  if (hasStart !== hasEnd) return 'Enter both the start and end time, or neither.'
  if (hasStart && (timeMinutes(offer.startTime) === null || timeMinutes(offer.endTime) === null)) return 'Enter times as HH:MM, e.g. 16:00.'
  if (hasStart && offer.startTime === offer.endTime) return 'The start and end time are the same.'
  const limit = (field: unknown) => field !== null && field !== undefined && field !== '' && !(Number(field) > 0 && Number(field) <= MAX_LIMIT)
  if (limit(offer.maxPerBill)) return 'The most per bill must be more than 0.'
  if (limit(offer.maxTotal)) return 'The total limit must be more than 0.'
  if (limit(offer.budget)) return 'The discount budget must be more than ₹0.'
  return null
}

const money = (value: number) => (Number.isInteger(Number(value)) ? `₹${Number(value)}` : `₹${Number(value).toFixed(2)}`)

/** A short description for lists and receipts, e.g. "Buy 2 get 1 free". */
export function describeOffer(offer: Pick<Offer, 'kind' | 'value' | 'buyQty' | 'getQty'> & Partial<Pick<Offer, 'minSpend' | 'expiryDays' | 'getProductName'>>): string {
  const value = Number(offer.value)
  if (offer.kind === 'percent') return `${value}% off`
  if (offer.kind === 'flat') return `₹${value.toFixed(2)} off each`
  if (offer.kind === 'qty_price') return `${Number(offer.buyQty)} for ${money(value)}`
  if (offer.kind === 'bill') return `${money(value)} off on ${money(Number(offer.minSpend) || 0)} or more`
  if (offer.kind === 'combo') return `Combo for ${money(value)}`
  if (offer.kind === 'buy_other') {
    const what = offer.getProductName ? ` ${offer.getProductName}` : ''
    return `Buy ${Number(offer.buyQty)} get ${Number(offer.getQty)}${what} ${value >= 100 ? 'free' : `at ${value}% off`}`
  }
  if (offer.kind === 'near_expiry') {
    const days = Number(offer.expiryDays) || 0
    return `${value}% off ${days === 0 ? 'stock expiring today' : `stock expiring within ${days} day${days === 1 ? '' : 's'}`}`
  }
  return `Buy ${Number(offer.buyQty)} get ${Number(offer.getQty)} free`
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "Mon–Fri, 4:00 pm–7:00 pm · members only", or '' when it runs every day, all day, for everyone. */
export function describeWhen(offer: Partial<Pick<Offer, 'days' | 'startTime' | 'endTime' | 'membersOnly'>>): string {
  const parts: string[] = []
  const days = Array.isArray(offer.days) ? [...offer.days].sort((a, b) => a - b) : []
  if (days.length && days.length < 7) {
    const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1] + 1)
    parts.push(run ? `${DAY_NAMES[days[0]]}–${DAY_NAMES[days[days.length - 1]]}` : days.map((d) => DAY_NAMES[d]).join(', '))
  }
  const start = timeMinutes(offer.startTime)
  const end = timeMinutes(offer.endTime)
  if (start !== null && end !== null && start !== end) {
    const clock = (m: number) => {
      const h = Math.floor(m / 60)
      return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
    }
    parts.push(`${clock(start)}–${clock(end)}`)
  }
  if (offer.membersOnly) parts.push('members only')
  return parts.join(' · ')
}

/**
 * A nudge for a line close to an offer (whole units only): "Add 1 more: it's
 * free" when the customer has paid for enough to take free units, "Add 1 more
 * to get 1 free" when they are short, or "Add 1 more: 3 for ₹100". Null when none.
 */
export function offerHint(line: OfferLine, offers: Offer[], when: string | OfferContext): string | null {
  const quantity = roundQty(line.quantity)
  if (!(quantity > 0) || !Number.isInteger(quantity)) return null
  for (const offer of offers) {
    if ((offer.kind !== 'buy_get' && offer.kind !== 'qty_price') || !isOfferLive(offer, when) || !offerApplies(offer, line)) continue
    const buy = Number(offer.buyQty) || 0
    const get = Number(offer.getQty) || 0
    if (offer.kind === 'qty_price') {
      const rest = buy > 0 ? quantity % buy : 0
      if (rest === 0 || toPaise(offer.value) >= Math.round(buy * toPaise(line.unitPrice))) continue
      const more = buy - rest
      return `Add ${more} more: ${describeOffer(offer)} (${offer.name})`
    }
    if (!(buy > 0 && get > 0)) continue
    const rest = quantity % (buy + get)
    if (rest === 0) continue
    if (rest >= buy) {
      const free = buy + get - rest
      return `Add ${free} more: ${free === 1 ? 'it’s' : 'they’re'} free (${offer.name})`
    }
    const more = buy - rest
    return `Add ${more} more to get ${get} free (${offer.name})`
  }
  return null
}

/** "Spend ₹40 more to get ₹50 off" for the nearest bill offer not yet reached; null when none. */
export function billOfferHint(lines: OfferLine[], applied: BillOffers, offers: Offer[], when: string | OfferContext): string | null {
  const netPaise = billNetPaise(lines, applied.lines)
  if (!(netPaise > 0)) return null
  let best: { offer: Offer; short: number } | null = null
  for (const offer of offers) {
    if (offer.kind !== 'bill' || !isOfferLive(offer, when)) continue
    if (applied.bill && toPaise(offer.value) <= toPaise(applied.bill.discount)) continue
    const short = toPaise(Number(offer.minSpend) || 0) - netPaise
    if (short > 0 && (!best || short < best.short)) best = { offer, short }
  }
  if (!best) return null
  return `Spend ${money(best.short / 100)} more to get ${money(Number(best.offer.value))} off (${best.offer.name})`
}
