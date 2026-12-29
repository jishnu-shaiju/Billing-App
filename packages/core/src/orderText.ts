/**
 * Reads an order pasted from WhatsApp ("2 kg sugar, 1 Milma milk, atta 5kg")
 * into lines of quantity + product, matched against the shop's products. The
 * cashier checks the matches before they go on the order: nothing is guessed
 * silently.
 */
import { measureOf } from './quickWeight'
import { looseKey, productMatchScore, type SearchableProduct } from './productSearch'
import { roundQty } from './billing'

/** One line of the pasted text, read. */
export interface OrderTextLine {
  /** The line as pasted (trimmed). */
  raw: string
  /** The product words, without the quantity. */
  name: string
  /** The amount asked for, or null when none was written (taken as 1). */
  amount: number | null
  /** The unit written with the amount ("kg", "g", "l", "ml", "pcs", "packet", "dozen"…), '' when none. */
  unit: string
}

// Malayalam unit words, written as English ones before reading.
const MALAYALAM_UNITS: Array<[RegExp, string]> = [
  [/കിലോ(?:ഗ്രാം)?|കി\.?ഗ്രാം/g, ' kg '],
  [/ഗ്രാം/g, ' g '],
  [/ലിറ്റർ|ലിറ്റര്‍/g, ' l '],
  [/പാക്കറ്റ്|പാക്കറ്റ്‌/g, ' packet '],
  [/എണ്ണം/g, ' nos '],
  [/അര/g, ' half '],
]

const UNIT_WORDS: Record<string, string> = {
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g', gr: 'g',
  l: 'l', lt: 'l', ltr: 'l', ltrs: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l',
  ml: 'ml',
  nos: 'nos', no: 'nos', pcs: 'nos', pc: 'nos', piece: 'nos', pieces: 'nos', number: 'nos', numbers: 'nos',
  packet: 'packet', packets: 'packet', pkt: 'packet', pkts: 'packet', pack: 'packet', packs: 'packet', pouch: 'packet',
  bottle: 'bottle', bottles: 'bottle', btl: 'bottle', box: 'box', boxes: 'box', can: 'can', cans: 'can', bag: 'bag', bags: 'bag',
  dozen: 'dozen', doz: 'dozen',
}
const UNIT_PATTERN = Object.keys(UNIT_WORDS).sort((a, b) => b.length - a.length).join('|')
const NUMBER = String.raw`(\d+(?:\.\d+)?|\d+\/\d+|½|¼|¾|half|quarter|one|two|three|four|five|six|seven|eight|nine|ten)`
const WORD_NUMBERS: Record<string, number> = {
  '½': 0.5, '¼': 0.25, '¾': 0.75, half: 0.5, quarter: 0.25,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
}

function toNumber(text: string): number {
  const word = WORD_NUMBERS[text.toLowerCase()]
  if (word !== undefined) return word
  if (text.includes('/')) {
    const [top, bottom] = text.split('/').map(Number)
    return bottom ? top / bottom : NaN
  }
  return Number(text)
}

// "2 kg", "2kg", "half kg", "x2", "2x", "2 nos" at the start or the end of a line.
const LEADING = new RegExp(String.raw`^(?:x\s*)?${NUMBER}\s*(${UNIT_PATTERN})?\b\.?\s*(?:x\s+|of\s+)?`, 'i')
const TRAILING = new RegExp(String.raw`(?:^|\s|-|:|=)(?:x\s*)?${NUMBER}\s*(${UNIT_PATTERN})?\.?\s*(?:x)?$`, 'i')
const TIMES = /(?:^|\s)[x×*]\s*(\d+)\s*$|(?:^|\s)(\d+)\s*[x×*](?:\s|$)/i

/** Splits the pasted text into lines and reads each one's quantity. Greetings and empty lines are left out. */
export function parseOrderText(text: string): OrderTextLine[] {
  let source = String(text ?? '')
  for (const [pattern, word] of MALAYALAM_UNITS) source = source.replace(pattern, word)
  const pieces = source
    .split(/\r?\n|,|;|•|\s+\+\s+/)
    .map((piece) => piece.replace(/^\s*(?:[-*•>]+|\d{1,2}[.)](?=\s))\s*/, '').trim())
    .filter(Boolean)
  const lines: OrderTextLine[] = []
  for (const raw of pieces) {
    if (raw.length > 120) continue
    // Greetings and sign-offs ("Hi chetta", "Thank you") with no amount in them.
    if (/^(hi+|hello|hai|hey|good\s*(morning|evening|afternoon)|thanks?|thank\s*you|ok(ay)?|please|pls|sir|chetta|chechi|bro)\b/i.test(raw) && !/\d/.test(raw) && raw.split(/\s+/).length <= 4) continue
    const line = readLine(raw)
    if (line && line.name) lines.push(line)
  }
  return lines.slice(0, 100)
}

function readLine(raw: string): OrderTextLine | null {
  const text = raw.replace(/\s+/g, ' ').trim()
  // "Sugar x2" / "2x Sugar"
  const times = text.match(TIMES)
  if (times) {
    const amount = Number(times[1] ?? times[2])
    const name = text.replace(times[0], ' ').trim()
    if (amount > 0 && name) return { raw, name: cleanName(name), amount, unit: '' }
  }
  const lead = text.match(LEADING)
  // A leading number only counts when words follow it ("2 kg sugar"), not "7up".
  if (lead && lead[0].length < text.length && /\s|[a-z]$/i.test(lead[0]) && (lead[2] || /\s$/.test(lead[0]))) {
    const amount = toNumber(lead[1])
    if (amount > 0) return { raw, name: cleanName(text.slice(lead[0].length)), amount, unit: lead[2] ? UNIT_WORDS[lead[2].toLowerCase()] : '' }
  }
  const trail = text.match(TRAILING)
  if (trail && trail.index !== undefined && trail.index > 0) {
    const amount = toNumber(trail[1])
    if (amount > 0) return { raw, name: cleanName(text.slice(0, trail.index)), amount, unit: trail[2] ? UNIT_WORDS[trail[2].toLowerCase()] : '' }
  }
  return { raw, name: cleanName(text), amount: null, unit: '' }
}

const cleanName = (text: string) => text.replace(/[-:=.!]+$/g, '').replace(/^[-:=]+/g, '').replace(/\s+/g, ' ').trim()

export interface MatchableProduct extends SearchableProduct {
  id: number
  unit?: string | null
}

/** How well a product matches the words: the search score, else how many words match (loosely), 0 = no match. */
function wordScore(product: MatchableProduct, name: string): number {
  const full = productMatchScore(product, name)
  if (full > 0) return full
  // Plurals as written in messages: "eggs" finds Egg, "tomatoes" finds Tomato.
  const words = name.toLowerCase().split(/\s+/).filter((word) => word.length >= 3)
    .map((word) => (word.length > 4 && word.endsWith('oes') ? word.slice(0, -2) : word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word))
  if (!words.length) return 0
  const texts = [product.name, product.short_name, product.name_ml].filter(Boolean).map((text) => String(text).toLowerCase())
  const keys = texts.map(looseKey)
  const hits = words.filter((word) => texts.some((text) => text.includes(word)) || keys.some((key) => key.includes(looseKey(word)))).length
  // At least half the words must match, so "fresh" alone does not pick any "fresh" product.
  return hits > 0 && hits * 2 >= words.length ? 5 + hits : 0
}

/** The best matching products for a name, best first (at most `limit`). */
export function matchProductsByName<T extends MatchableProduct>(products: T[], name: string, limit = 5): T[] {
  if (!name.trim()) return []
  return products
    .map((product, index) => ({ product, index, score: wordScore(product, name) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((row) => row.product)
}

/**
 * The quantity in the product's own unit: "500 g" of a Kg product is 0.5,
 * "2 kg" of a Gram product 2000, a dozen 12. A bare number of 50 or more for a
 * Kg / Litre product is read as grams / ml ("sugar 500" = 500 g).
 * null when the amount cannot be in that unit (e.g. "2 kg" of a Nos product).
 */
export function quantityForProduct(line: Pick<OrderTextLine, 'amount' | 'unit'>, productUnit: string | null | undefined): number | null {
  const amount = line.amount ?? 1
  const product = measureOf(productUnit)
  const written = line.unit && ['kg', 'g', 'l', 'ml'].includes(line.unit) ? measureOf(line.unit) : null
  if (line.unit === 'dozen') return roundQty(amount * 12)
  if (product) {
    if (written) {
      if (written.small !== product.small) return null // litres of a Kg product
      return roundQty((amount * written.perUnit) / product.perUnit)
    }
    if (product.perUnit > 1 && line.amount !== null && amount >= 50) return roundQty(amount / product.perUnit)
    return roundQty(amount)
  }
  // Counted products (Nos, Packet…): a weight or volume is part of the product's size, not the count.
  if (written) return null
  return roundQty(amount)
}

export interface OrderTextMatch<T extends MatchableProduct> {
  line: OrderTextLine
  /** Candidate products, best first; empty when nothing matched. */
  options: T[]
  /** The chosen product (the best match) and its quantity, or null. */
  product: T | null
  quantity: number | null
}

/**
 * Reads the text and matches each line. When "500ml" or "1kg" is part of a
 * counted product's name ("Milma milk 500ml"), the line is matched again with
 * it as part of the name and a quantity of 1.
 */
export function matchOrderText<T extends MatchableProduct>(text: string, products: T[]): Array<OrderTextMatch<T>> {
  return parseOrderText(text).map((line) => {
    let options = matchProductsByName(products, line.name)
    let product = options[0] ?? null
    let quantity = product ? quantityForProduct(line, product.unit) : null
    if (line.unit && (!product || quantity === null)) {
      // The size belongs to the name: "milk 500ml" → "milk 500ml" × 1.
      const sized = `${line.name} ${line.amount ?? ''}${line.unit}`.trim()
      const again = matchProductsByName(products, sized)
      if (again.length) {
        options = again
        product = again[0]
        const asWritten = quantityForProduct(line, product.unit)
        quantity = asWritten ?? 1
      }
    }
    return { line, options, product, quantity }
  })
}

/** A line of a pasted order on the Sales screens (computer and phone), to check before it goes on the bill. */
export interface PastedRow<T extends MatchableProduct> {
  key: string
  /** The line as the customer wrote it. */
  raw: string
  /** The product words, without the quantity. */
  name: string
  options: T[]
  /** The chosen product, 0 = none. */
  productId: number
  /** The quantity in the product's own unit, as typed. */
  quantity: string
  include: boolean
}

/** Reads a pasted order into rows to check: the best match is chosen and ticked, a line with no match is left unticked. */
export function pastedRows<T extends MatchableProduct>(text: string, products: T[]): Array<PastedRow<T>> {
  return matchOrderText(text, products).map((match, index) => ({
    key: `${index}-${match.line.raw}`,
    raw: match.line.raw,
    name: match.line.name,
    options: match.options,
    productId: match.product?.id ?? 0,
    quantity: match.quantity !== null ? String(match.quantity) : String(match.line.amount ?? 1),
    include: Boolean(match.product),
  }))
}

/** The quantity typed on a row, or null when it cannot go on a bill: goods sold by count take whole numbers only. */
export function pastedQuantity(quantity: string, productUnit: string | null | undefined): number | null {
  const amount = Number(String(quantity).trim())
  if (!String(quantity).trim() || !Number.isFinite(amount) || amount <= 0 || amount > 100000) return null
  if (!measureOf(productUnit) && !Number.isInteger(amount)) return null
  return roundQty(amount)
}

export interface PastedResult<T extends MatchableProduct> {
  /** Ticked rows with a product and a good quantity, in the order written. */
  lines: Array<{ product: T; quantity: number }>
  /** Names of lines no product was found for: to search by hand. */
  missing: string[]
  /** Keys of ticked rows whose quantity must be corrected first. */
  wrong: string[]
}

/** What the checked rows put on the bill. Nothing is added while `wrong` has rows. */
export function pastedResult<T extends MatchableProduct>(rows: Array<PastedRow<T>>): PastedResult<T> {
  const result: PastedResult<T> = { lines: [], missing: [], wrong: [] }
  for (const row of rows) {
    const product = row.productId > 0 ? row.options.find((option) => option.id === row.productId) : undefined
    if (!product) {
      // A line with no product at all is reported; one the cashier set to "None of these" or unticked is not wanted.
      if (!row.options.length) result.missing.push(row.name)
      continue
    }
    if (!row.include) continue
    const quantity = pastedQuantity(row.quantity, product.unit)
    if (quantity === null) result.wrong.push(row.key)
    else result.lines.push({ product, quantity })
  }
  return result
}
