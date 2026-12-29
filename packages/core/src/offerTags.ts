import type { Offer } from './types'
import { describeOffer, describeWhen, offerUnitPrice } from './offers'
import { roundMoney } from './billing'
import { shortDay } from './receiptSavings'

/*
 * Shelf tags and posters for an offer: "Was ₹60, now ₹48, until 15 Dec".
 * One tag per product the offer covers (a combo or a bill offer gets one),
 * built here so the print page stays a plain layout of these values.
 */

export interface TagProduct {
  id: number
  name: string
  name_ml?: string | null
  sellingPrice: number
  unit?: string | null
  categoryId?: number | null
  active?: boolean
}

export interface OfferTag {
  /** The product (or combo / offer) name, big. */
  title: string
  titleMl?: string
  /** The deal in words: "20% off", "Buy 2 get 1 free", "3 for ₹100". */
  deal: string
  /** Price before and after (only when the offer lowers the price of one unit). */
  was?: number
  now?: number
  /** "per Kg" for a weighed product. */
  unit?: string
  /** Combo contents, near-expiry note and the like. */
  note?: string
  /** "Until 15 Dec", "From 22 Dec", "22 Dec – 31 Dec", or ''. */
  dates: string
  /** "Mon–Fri · 4:00 pm–7:00 pm · members only", or ''. */
  when: string
}

/** At most this many tags (before copies) for one offer. */
export const MAX_OFFER_TAGS = 300

/** "Until 31 Dec", "From 22 Dec", "22 Dec – 31 Dec" (start shown only when it is still ahead). */
export function tagDates(offer: Pick<Offer, 'startDate' | 'endDate'>, today: string): string {
  const start = offer.startDate && offer.startDate > today ? shortDay(offer.startDate) : ''
  const end = offer.endDate ? shortDay(offer.endDate) : ''
  if (start && end) return `${start} – ${end}`
  if (start) return `From ${start}`
  if (end) return `Until ${end}`
  return ''
}

const unitText = (unit?: string | null) => (unit && unit !== 'Nos' ? `per ${unit}` : undefined)

/**
 * The tags for one offer. `products` is the product list (only switched-on
 * products get tags); `expiringIds` the products with stock a near-expiry
 * offer covers. Throws a message for the user when there is nothing to print.
 */
export function offerTags(offer: Offer, products: TagProduct[], today: string, expiringIds: number[] = []): OfferTag[] {
  const dates = tagDates(offer, today)
  const when = describeWhen(offer)
  const deal = describeOffer(offer)
  const live = products.filter((product) => product.active !== false)
  const byId = new Map(products.map((product) => [product.id, product]))

  if (offer.kind === 'bill') {
    return [{ title: offer.name, deal, dates, when }]
  }
  if (offer.kind === 'combo') {
    const items = (offer.items ?? []).map((item) => ({ item, product: byId.get(item.productId) }))
    if (!items.length) throw new Error('This combo has no products.')
    const was = roundMoney(items.reduce((sum, { item, product }) => sum + (Number(product?.sellingPrice) || 0) * (Number(item.quantity) || 0), 0))
    const now = roundMoney(Number(offer.value) || 0)
    const note = items.map(({ item, product }) => `${Number(item.quantity) > 1 ? `${Number(item.quantity)} × ` : ''}${product?.name ?? item.productName ?? 'Product'}`).join(' + ')
    return [{ title: offer.name, deal, ...(was > now ? { was } : {}), now, note, dates, when }]
  }

  let covered: TagProduct[]
  if (offer.kind === 'near_expiry') {
    const ids = new Set(expiringIds)
    covered = live.filter((product) => ids.has(product.id) && (!offer.productId || product.id === offer.productId) && (!offer.categoryId || product.categoryId === offer.categoryId))
    if (!covered.length) throw new Error('No product has stock expiring within this offer\'s days right now.')
  } else if (offer.productId) {
    covered = live.filter((product) => product.id === offer.productId)
  } else if (offer.categoryId) {
    covered = live.filter((product) => product.categoryId === offer.categoryId)
  } else {
    covered = []
  }
  if (!covered.length) throw new Error('This offer\'s product or category has no products that are switched on.')
  if (covered.length > MAX_OFFER_TAGS) throw new Error(`This offer covers ${covered.length} products. Tags can be printed for at most ${MAX_OFFER_TAGS} at a time.`)

  const priceCut = offer.kind === 'percent' || offer.kind === 'flat' || offer.kind === 'near_expiry'
  return covered
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((product) => {
      const price = roundMoney(Number(product.sellingPrice) || 0)
      const offerPrice = offerUnitPrice(offer, price)
      const tag: OfferTag = {
        title: product.name,
        ...(product.name_ml ? { titleMl: product.name_ml } : {}),
        deal,
        ...(unitText(product.unit) ? { unit: unitText(product.unit) } : {}),
        dates,
        when,
      }
      if (priceCut && offerPrice < price) return { ...tag, was: price, now: offerPrice, ...(offer.kind === 'near_expiry' ? { note: 'On stock nearing its expiry date' } : {}) }
      // Multi-buy deals: the usual price, with what one costs in a full set.
      if ((offer.kind === 'buy_get' || offer.kind === 'qty_price') && offerPrice < price) return { ...tag, was: price, now: offerPrice, note: 'Each, when you take the full set' }
      return { ...tag, now: price }
    })
}
