/*
 * New product form: suggest a category, HSN and GST from products with
 * similar names already in the shop, and warn about prices that look wrong
 * (cost above MRP, selling below cost, a price far below the MRP).
 */

/** Words that say nothing about what the product is. */
const NOISE = new Set(['the', 'and', 'with', 'pack', 'pouch', 'bottle', 'box', 'jar', 'tin', 'pkt', 'packet', 'new', 'big', 'small', 'free', 'combo', 'kg', 'gm', 'gms', 'g', 'ml', 'ltr', 'l', 'nos', 'pcs'])

/** Lower-case words of 3+ letters, without sizes ("500ml", "1kg") or noise words. */
export function nameWords(name: string): string[] {
  return Array.from(new Set(
    String(name ?? '').toLowerCase().split(/[^a-z\p{Script=Malayalam}]+/u)
      .filter((word) => word.length >= 3 && !NOISE.has(word)),
  ))
}

export interface SuggestSource {
  id: number
  name: string
  categoryId?: number | null
  hsn?: string | null
  gstSlab?: number | null
}

export interface ProductSuggestion {
  categoryId: number | null
  hsn: string | null
  gstSlab: number | null
  /** Up to 3 product names the suggestion is based on. */
  basedOn: string[]
}

function mostCommon<T>(values: T[]): T | null {
  const counts = new Map<T, number>()
  let best: T | null = null
  let bestCount = 0
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1
    counts.set(value, count)
    if (count > bestCount) { best = value; bestCount = count }
  }
  return best
}

/**
 * Products sharing the most words with the name decide: the category, HSN and
 * GST slab most of them use. Null when no product shares a word.
 */
export function suggestFromSimilar(name: string, products: SuggestSource[], excludeId?: number | null): ProductSuggestion | null {
  const words = nameWords(name)
  if (!words.length) return null
  let best = 0
  let matches: SuggestSource[] = []
  for (const product of products) {
    if (product.id === excludeId) continue
    const theirs = new Set(nameWords(product.name))
    const shared = words.filter((word) => theirs.has(word)).length
    if (!shared) continue
    if (shared > best) { best = shared; matches = [product] } else if (shared === best) matches.push(product)
  }
  if (!matches.length) return null
  const categoryId = mostCommon(matches.map((product) => product.categoryId ?? null).filter((id): id is number => id !== null))
  const withHsn = matches.filter((product) => product.hsn && String(product.hsn).trim())
  const hsn = mostCommon(withHsn.map((product) => String(product.hsn).trim()))
  const gstSlab = mostCommon((withHsn.length ? withHsn : matches).map((product) => product.gstSlab).filter((slab): slab is number => typeof slab === 'number'))
  return { categoryId, hsn, gstSlab, basedOn: matches.slice(0, 3).map((product) => product.name) }
}

/** Warnings for the prices typed in the form (not errors: the product can still be saved, except above the MRP). */
export function priceWarnings(costInput: unknown, mrpInput: unknown, sellingInput: unknown): string[] {
  const cost = Number(costInput) || 0
  const mrp = Number(mrpInput) || 0
  const selling = Number(sellingInput) || 0
  const out: string[] = []
  const rupees = (value: number) => `₹${value.toFixed(2)}`
  if (mrp > 0 && selling > mrp + 0.004) out.push(`Selling price is above the MRP ${rupees(mrp)}: it cannot be saved like this.`)
  if (mrp > 0 && cost > mrp + 0.004) out.push(`Cost ${rupees(cost)} is above the MRP ${rupees(mrp)}. Check the MRP or the cost.`)
  if (cost > 0 && selling > 0 && selling < cost - 0.004) out.push(`Selling below cost: a loss of ${rupees(cost - selling)} on each.`)
  if (mrp > 0 && selling > 0 && selling < mrp * 0.5) out.push(`Selling at less than half the MRP. Is the price or the MRP mistyped?`)
  if (cost > 0 && selling > cost * 3) out.push(`Selling price is more than three times the cost. Is the cost mistyped?`)
  return out
}
