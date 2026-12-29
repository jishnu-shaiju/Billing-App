import { gstinError, gstinState, normalizeGstin } from './gstin'

/*
 * B2B (business) bills: a customer with a valid GSTIN gets a "Tax Invoice"
 * with their GSTIN, address and place of supply, and HSN on each line.
 */

export interface BuyerTax {
  gstin: string
  /** "Kerala (32)", from the buyer's GSTIN. */
  placeOfSupply: string
  stateCode: string
  /** One line: address, city, state, PIN (as recorded on the customer). */
  address: string
  /** The buyer is in another state than the shop: GST law needs IGST there. */
  interState: boolean
}

interface CustomerLike {
  gstNumber?: string | null
  address?: string | null
  city?: string | null
  state?: string | null
  zipCode?: string | null
}

/** Tax details for a B2B bill, or null when the customer has no valid GSTIN. */
export function buyerTax(customer: CustomerLike | null | undefined, shopGstin?: string | null): BuyerTax | null {
  if (!customer) return null
  const gstin = normalizeGstin(customer.gstNumber)
  if (!gstin || gstinError(gstin)) return null
  const state = gstinState(gstin)
  if (!state) return null
  const shopState = shopGstin && !gstinError(shopGstin) ? gstinState(shopGstin) : null
  const address = [customer.address, customer.city, customer.state, customer.zipCode]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(', ')
    .slice(0, 160)
  return {
    gstin,
    placeOfSupply: `${state.name} (${state.code})`,
    stateCode: state.code,
    address,
    interState: Boolean(shopState && shopState.code !== state.code),
  }
}

/**
 * A customer's GSTIN as it will be saved: upper case without spaces, or null
 * when empty. Throws when it is not a valid GSTIN.
 */
export function customerGstinForSave(value: unknown): string | null {
  const gstin = normalizeGstin(value)
  if (!gstin) return null
  const problem = gstinError(gstin)
  if (problem) throw new Error(`Customer GST number: ${problem}`)
  return gstin
}
