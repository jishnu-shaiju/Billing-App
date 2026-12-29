/*
 * Supplier score from what the app records (last 90 days): price stability,
 * fresh stock (shelf life left on delivery), availability (shelf-empty flags
 * on their products) and the credit they give. Late deliveries and returns to
 * the supplier are not recorded, so they are not part of it.
 */

export const SCORE_MIN_LINES = 3
export const SHORT_DATED_DAYS = 30

export interface SupplierScoreInput {
  /** Purchase lines in the period that had an earlier purchase to compare with. */
  comparedLines: number
  /** Of those, how many cost more than the previous purchase. */
  priceRises: number
  /** Purchase lines in the period. */
  lines: number
  /** Lines with an expiry date, and those with under SHORT_DATED_DAYS left on arrival. */
  datedLines: number
  shortDated: number
  /** Shelf-empty flags on products bought from them, and how many such products. */
  shelfFlags: number
  products: number
  paymentDays: number
}

export interface ScorePart {
  label: string
  detail: string
  points: number
  max: number
}

export interface SupplierScore {
  score: number
  grade: 'A' | 'B' | 'C' | 'D'
  parts: ScorePart[]
}

const clamp = (value: number) => Math.max(0, Math.min(1, value))

export function supplierScore(input: SupplierScoreInput): SupplierScore | null {
  if ((Number(input.lines) || 0) < SCORE_MIN_LINES) return null
  const riseShare = input.comparedLines > 0 ? input.priceRises / input.comparedLines : 0
  const shortShare = input.datedLines > 0 ? input.shortDated / input.datedLines : 0
  const flagsPerProduct = input.products > 0 ? input.shelfFlags / input.products : 0
  const days = Math.max(0, Number(input.paymentDays) || 0)
  const parts: ScorePart[] = [
    {
      label: 'Price stability',
      detail: input.comparedLines ? `${input.priceRises} of ${input.comparedLines} purchase lines cost more than last time` : 'no earlier prices to compare',
      points: Math.round(40 * clamp(1 - riseShare * 2)),
      max: 40,
    },
    {
      label: 'Fresh stock',
      detail: input.datedLines ? `${input.shortDated} of ${input.datedLines} dated lines had under ${SHORT_DATED_DAYS} days left` : 'no expiry dates entered',
      points: Math.round(30 * clamp(1 - shortShare * 2)),
      max: 30,
    },
    {
      label: 'Availability',
      detail: input.shelfFlags ? `${input.shelfFlags} shelf-empty flag${input.shelfFlags === 1 ? '' : 's'} on their products` : 'no shelf-empty flags',
      points: Math.round(20 * clamp(1 - flagsPerProduct)),
      max: 20,
    },
    {
      label: 'Credit terms',
      detail: days ? `${days} days to pay` : 'no payment terms set',
      points: Math.round(10 * clamp(days / 30)),
      max: 10,
    },
  ]
  const score = parts.reduce((sum, part) => sum + part.points, 0)
  return { score, grade: score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D', parts }
}
