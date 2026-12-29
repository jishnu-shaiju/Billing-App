/**
 * Loose items sold by weight or volume. A product keeps one unit (Kg, Litre, Gram
 * or ml) and its price is per that unit; the cashier can type the amount in the
 * small unit (g, ml) or the big one (kg, litre), and bills show it readably
 * ("500 g", "10 kg").
 */

/** small: g / ml. big: kg / litre. */
export type MeasureScale = 'small' | 'big'

interface Measure {
  small: string
  big: string
  /** How many small units one product unit is: Kg 1000 (g), Gram 1. */
  perUnit: number
}

const MEASURES: Record<string, Measure> = {}
for (const name of ['kg', 'kgs', 'kilo', 'kilogram', 'kilograms']) MEASURES[name] = { small: 'g', big: 'kg', perUnit: 1000 }
for (const name of ['g', 'gm', 'gms', 'gram', 'grams']) MEASURES[name] = { small: 'g', big: 'kg', perUnit: 1 }
for (const name of ['l', 'ltr', 'litre', 'liter', 'litres', 'liters']) MEASURES[name] = { small: 'ml', big: 'L', perUnit: 1000 }
for (const name of ['ml']) MEASURES[name] = { small: 'ml', big: 'L', perUnit: 1 }

const SMALL_WORDS = ['g', 'gm', 'gms', 'gram', 'grams', 'ml']
const BIG_WORDS = ['kg', 'kgs', 'kilo', 'kilogram', 'kilograms', 'l', 'ltr', 'litre', 'liter', 'litres', 'liters']

/** The weight/volume family of a product unit, or null for Nos, Packet and the like. */
export function measureOf(unit: string | null | undefined): Measure | null {
  return MEASURES[String(unit ?? '').trim().toLowerCase()] ?? null
}

/** The unit's own scale: Gram and ml are small, Kg and Litre big. */
export function isSmallUnit(unit: string) {
  const measure = measureOf(unit)
  return Boolean(measure && measure.perUnit === 1)
}

/** Largest amount on one line, in small units: 1000 kg / 1000 L. */
const MAX_SMALL = 1_000_000

/** The label for a scale: "g" or "kg" (or "ml" / "L"). */
export function scaleLabel(unit: string, scale: MeasureScale): string {
  const measure = measureOf(unit)
  if (!measure) return unit
  return scale === 'small' ? measure.small : measure.big
}

/** The scale that reads best for a quantity: under 1 kg in grams, else kg. */
export function autoScale(quantity: number, unit: string): MeasureScale {
  const measure = measureOf(unit)
  if (!measure) return 'big'
  return Math.abs(quantity * measure.perUnit) < 1000 ? 'small' : 'big'
}

/** A quantity (in the product unit) as a number in the given scale, e.g. 0.5 Kg in g -> 500. */
export function quantityInScale(quantity: number, unit: string, scale: MeasureScale): number {
  const measure = measureOf(unit)
  if (!measure) return quantity
  const small = quantity * measure.perUnit
  return round3(scale === 'small' ? small : small / 1000)
}

const round3 = (value: number) => Math.round(value * 1000) / 1000

/** "500 g", "1.25 kg", "750 ml", "2 L"; other units: "3 Nos". */
export function formatMeasure(quantity: number, unit: string | null | undefined): string {
  const name = String(unit ?? '').trim() || 'Nos'
  const measure = measureOf(name)
  if (!measure) return `${trimNumber(quantity)} ${name}`
  const scale = autoScale(quantity, name)
  return `${trimNumber(quantityInScale(quantity, name, scale))} ${scaleLabel(name, scale)}`
}

function trimNumber(value: number): string {
  return String(round3(value))
}

/**
 * The amount typed, in the product unit. "500g", "500 g", "1.5kg", "750ml" carry
 * their own unit; a plain number follows `scale` (the g | kg switch).
 */
export function parseMeasure(text: string, unit: string, scale: MeasureScale): { value: number } | { error: string } {
  const measure = measureOf(unit)
  const match = /^(\d*\.?\d+|\d+\.)\s*([a-z]*)$/i.exec(text.trim())
  if (!match) return { error: measure ? 'Enter the weight, for example 500g or 1.5kg.' : 'Enter the quantity.' }
  const number = Number(match[1])
  const word = match[2].toLowerCase()
  if (!measure) {
    if (word) return { error: `${unit} is counted: enter a number.` }
    return number > 0 ? { value: number } : { error: 'Enter more than 0.' }
  }
  let typedScale = scale
  if (word) {
    if (SMALL_WORDS.includes(word)) typedScale = 'small'
    else if (BIG_WORDS.includes(word)) typedScale = 'big'
    else return { error: `Use ${measure.small} or ${measure.big}.` }
    if (measureOf(word)?.small !== measure.small) return { error: `${unit} is not measured in ${word}. Use ${measure.small} or ${measure.big}.` }
  }
  const small = typedScale === 'small' ? number : number * 1000
  if (!(small > 0)) return { error: 'Enter more than 0.' }
  if (small > MAX_SMALL) return { error: 'That is too much for one line.' }
  // Whole grams / millilitres at most for Kg and Litre; 3 decimals for Gram and ml.
  const value = small / measure.perUnit
  if (Math.abs(Math.round(value * 1000) - value * 1000) > 1e-6) {
    return { error: measure.perUnit === 1 ? 'Use at most 3 decimals.' : `Use whole ${measure.small}.` }
  }
  return { value: round3(value) }
}

/** Ready-made amounts for the weight box, in the product unit: 100 g … 10 kg. */
export function weightPresets(unit: string): number[] {
  const measure = measureOf(unit)
  if (!measure) return []
  return [100, 250, 500, 1000, 5000, 10000].map((small) => round3(small / measure.perUnit))
}
