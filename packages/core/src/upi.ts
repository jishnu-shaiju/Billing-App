/*
 * The shop's own UPI QR. Taken from the old delivery rules, where these two
 * lived; the pay link is used for the QR at the till and on receipts.
 */

/** A UPI ID (VPA) such as shopname@okhdfcbank. */
export const isValidUpiId = (value: string): boolean => /^[a-zA-Z0-9.\-_]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(value)

/** The UPI payment link that a pay QR holds (any UPI app opens it with the amount filled in). */
export function upiPayLink(upiId: string, payeeName: string, amount: number, note: string): string {
  const params = [
    `pa=${encodeURIComponent(upiId)}`,
    `pn=${encodeURIComponent(payeeName || upiId)}`,
    `am=${(Math.round(Number(amount) * 100) / 100).toFixed(2)}`,
    'cu=INR',
    `tn=${encodeURIComponent(note.slice(0, 50))}`,
  ]
  return `upi://pay?${params.join('&')}`
}
