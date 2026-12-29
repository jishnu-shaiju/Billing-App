/**
 * Sales terminal cash buttons: the amounts a customer is likely to hand over
 * for a bill, so the cashier taps one instead of typing it. "Exact" comes
 * first, then the bill rounded up to the next ₹10, ₹50, ₹100, ₹500 and ₹2000.
 */
const ROUND_UPS = [10, 50, 100, 500, 2000]

export function cashSuggestions(total: number, max = 4): number[] {
  if (!Number.isFinite(total) || total <= 0) return []
  const paise = Math.round(total * 100)
  const out: number[] = []
  for (const step of ROUND_UPS) {
    const next = Math.ceil(paise / (step * 100)) * step
    // Only amounts above the bill (the bill itself is the Exact button).
    if (next * 100 > paise && !out.includes(next)) out.push(next)
    if (out.length >= max) break
  }
  return out
}
