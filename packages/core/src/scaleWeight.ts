/*
 * Turning a weight read from a scale into a product's own unit. Taken from
 * the old serial-scale rules; a Bluetooth scale driver will use it too.
 */

/** The scale reads kilograms; a product sold in grams gets the weight in grams. Null for units a scale does not weigh. */
export function weightForUnit(weightKg: number, productUnit: string | null | undefined): number | null {
  const unit = String(productUnit ?? '').trim().toLowerCase()
  if (['kg', 'kgs', 'kilogram', 'kilograms', 'kilo'].includes(unit)) return weightKg
  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(unit)) return Math.round(weightKg * 1000 * 1000) / 1000
  return null
}
