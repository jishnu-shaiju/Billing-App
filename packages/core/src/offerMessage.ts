import type { Offer } from './types'
import { offerTags, tagDates, type OfferTag, type TagProduct } from './offerTags'
import { describeOffer, describeWhen, offerUsedUp } from './offers'

/*
 * Offers page: the offer message to paste into a WhatsApp broadcast. It is
 * only text for the clipboard; nothing is sent from the app.
 */

/** Products listed under one offer before "and N more". */
export const MESSAGE_ITEMS_PER_OFFER = 8
/** Offers in one message. */
export const MESSAGE_MAX_OFFERS = 15

const amount = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2))

/** Offers worth sharing: switched on, not ended and not used up (running now or starting later). */
export function shareableOffers(offers: Offer[], today: string): Offer[] {
  return offers.filter((offer) => offer.active && !(offer.endDate && today > offer.endDate) && !offerUsedUp(offer))
}

/** "• Basmati Rice — ~₹120~ *₹96* per Kg" (WhatsApp: stars bold, tildes struck through). */
function productLine(tag: OfferTag): string {
  const unit = tag.unit ? `/${tag.unit.replace(/^per /, '')}` : ''
  if (tag.now === undefined) return `• ${tag.title}`
  if (tag.was !== undefined && tag.was > tag.now) return `• ${tag.title} — ~₹${amount(tag.was)}~ *₹${amount(tag.now)}*${unit}`
  return `• ${tag.title} — ₹${amount(tag.now)}${unit}`
}

/** The tags for the offer's products, or none (bill and near-expiry offers, or nothing switched on). */
function tagsFor(offer: Offer, products: TagProduct[], today: string): OfferTag[] {
  if (offer.kind === 'bill' || offer.kind === 'near_expiry') return []
  try {
    return offerTags(offer, products, today)
  } catch {
    return []
  }
}

/** One offer's lines: name, the deal, its products (a few, then "and N more"), dates and times. */
export function offerBlock(offer: Offer, products: TagProduct[], today: string): string[] {
  const tags = tagsFor(offer, products, today)
  const lines = [`*${offer.name}*`, describeOffer(offer)]
  if (offer.kind === 'combo') {
    const tag = tags[0]
    if (tag) {
      if (tag.note) lines.push(tag.note)
      lines.push(tag.was !== undefined ? `~₹${amount(tag.was)}~ *₹${amount(tag.now ?? 0)}* together` : `*₹${amount(tag.now ?? 0)}* together`)
    }
  } else if (offer.kind === 'near_expiry') {
    const on = offer.productName ?? (offer.categoryName ? `everything in ${offer.categoryName}` : '')
    if (on) lines.push(`On ${on}`)
  } else {
    lines.push(...tags.slice(0, MESSAGE_ITEMS_PER_OFFER).map(productLine))
    if (tags.length > MESSAGE_ITEMS_PER_OFFER) lines.push(`• and ${tags.length - MESSAGE_ITEMS_PER_OFFER} more${offer.categoryName ? ` in ${offer.categoryName}` : ''}`)
  }
  const when = describeWhen({ ...offer, membersOnly: false })
  const fine = [tagDates(offer, today), when, offer.membersOnly ? 'for our members' : ''].filter(Boolean)
  if (fine.length) lines.push(`_${fine.join(' · ')}_`)
  return lines
}

/**
 * The whole message: shop name, each offer's block, and how to reach the shop.
 * WhatsApp shows *text* bold, _text_ in italics and ~text~ struck through.
 */
export function offerMessage(offers: Offer[], products: TagProduct[], shop: { name: string; phone?: string | null; address?: string | null }, today: string): string {
  const out = [`*${shop.name.trim() || 'Our shop'} — Offers*`]
  for (const offer of offers.slice(0, MESSAGE_MAX_OFFERS)) out.push('', ...offerBlock(offer, products, today))
  const visit = [shop.address?.trim(), shop.phone?.trim() ? `Call ${shop.phone.trim()}` : ''].filter(Boolean).join(' · ')
  out.push('', visit ? `Visit us: ${visit}` : 'Visit us soon!', 'Offers while stocks last.')
  return out.join('\n')
}
