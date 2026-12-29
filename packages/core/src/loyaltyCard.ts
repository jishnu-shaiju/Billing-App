/*
 * Loyalty cards: the code printed as a barcode on a customer's card. It holds
 * only the customer number (no phone or name), and scanning it on the till
 * picks the customer.
 */

const PREFIX = 'CUST-'

export function cardCode(customerId: number): string {
  return `${PREFIX}${String(Math.trunc(customerId)).padStart(6, '0')}`
}

/** The customer id in a scanned card code, or null when it is not a card. */
export function parseCardCode(text: unknown): number | null {
  const match = /^CUST-(\d{1,9})$/i.exec(String(text ?? '').trim())
  if (!match) return null
  const id = Number(match[1])
  return id > 0 ? id : null
}
