/*
 * Weighing-scale barcodes (EAN-13 printed by the shop's label scale):
 *
 *   prefix | item code | value | check digit
 *   21     | 00123     | 01250 | 7            -> item 123, 1.250 Kg
 *
 * The prefix (1 or 2 digits, usually 20-29) marks a scale label. The item code
 * is matched against the product's item code (leading zeros ignored). The value
 * is either the weight in grams or the price in paise, as the scale is set up.
 */

export interface ScaleBarcodeConfig {
  enabled: boolean
  /** 1–2 digits, e.g. "21" or "2". */
  prefix: string
  /** Digits of the item code, 4–6. */
  codeLength: number
  /** The barcode's value is the weight (grams) or the price (paise). */
  valueKind: 'weight' | 'price'
}

export interface ScaleBarcode {
  /** Item code without leading zeros ("00123" -> "123"). */
  itemCode: string
  /** Weight in Kg (3 decimals) when the value is a weight. */
  weightKg?: number
  /** Price in rupees when the value is a price. */
  price?: number
}

export const DEFAULT_SCALE_CONFIG: ScaleBarcodeConfig = { enabled: false, prefix: '21', codeLength: 5, valueKind: 'weight' }

/** True when the last digit of a 13-digit code is a correct EAN-13 check digit. */
export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10 === Number(code[12])
}

/** Checks a config; returns an error message, or null when it is usable. */
export function scaleConfigError(config: ScaleBarcodeConfig): string | null {
  if (!/^\d{1,2}$/.test(config.prefix)) return 'The scale prefix must be 1 or 2 digits.'
  if (!Number.isInteger(config.codeLength) || config.codeLength < 4 || config.codeLength > 6) return 'The item code length must be 4, 5 or 6 digits.'
  if (config.valueKind !== 'weight' && config.valueKind !== 'price') return 'Choose whether the barcode carries the weight or the price.'
  return null
}

/**
 * Reads a scale label barcode. Returns null when it is not a scale barcode
 * (scale barcodes off, other prefix, not 13 digits); throws when it looks like
 * one but its check digit is wrong (a bad scan: scan it again).
 */
export function parseScaleBarcode(raw: string, config: ScaleBarcodeConfig): ScaleBarcode | null {
  if (!config.enabled || scaleConfigError(config)) return null
  const code = String(raw ?? '').trim()
  if (!/^\d{13}$/.test(code) || !code.startsWith(config.prefix)) return null
  if (!isValidEan13(code)) throw new Error('This scale barcode did not read correctly (check digit). Scan it again.')

  const itemStart = config.prefix.length
  const valueStart = itemStart + config.codeLength
  const itemCode = code.slice(itemStart, valueStart).replace(/^0+(?=\d)/, '')
  const value = Number(code.slice(valueStart, 12))
  if (!(value > 0)) throw new Error('This scale label has no weight or price.')
  return config.valueKind === 'weight' ? { itemCode, weightKg: value / 1000 } : { itemCode, price: value / 100 }
}

/**
 * A label that carries the price: the quantity to bill and a line discount, so
 * that the line comes to exactly the price printed on the label.
 *
 * Quantities are kept to 3 decimals, so price ÷ rate rounded can be a few paise
 * off the label (more when the rate in the app is not the one the scale used).
 * Then the quantity is rounded up and the paise above the label are taken off
 * as a discount on the line: the customer is never charged more than the label.
 * Returns null when there is no rate to divide by.
 */
export function scaleLabelLine(labelPrice: number, unitPrice: number): { quantity: number; discount: number } | null {
  const pricePaise = Math.round(Number(labelPrice) * 100)
  const ratePaise = Math.round(Number(unitPrice) * 100)
  if (!(pricePaise > 0) || !(ratePaise > 0)) return null
  // Worked out as the bill does it (quantity × rate in paise, rounded), so the two always agree.
  const linePaise = (grams: number) => Math.round((grams / 1000) * ratePaise)
  const nearest = Math.round((pricePaise * 1000) / ratePaise)
  if (nearest > 0 && linePaise(nearest) === pricePaise) return { quantity: nearest / 1000, discount: 0 }
  let grams = Math.max(Math.ceil((pricePaise * 1000) / ratePaise), 1)
  while (linePaise(grams) < pricePaise) grams += 1
  return { quantity: grams / 1000, discount: (linePaise(grams) - pricePaise) / 100 }
}

/** Does a product's item code (or barcode) match the scale item code? Leading zeros are ignored. */
export function matchesScaleItemCode(productCode: string | null | undefined, itemCode: string): boolean {
  const code = String(productCode ?? '').trim()
  if (!/^\d+$/.test(code)) return false
  return code.replace(/^0+(?=\d)/, '') === itemCode
}

/** The settings' scale barcode fields as a config. */
export function scaleConfigFromSettings(settings: { scaleBarcode?: boolean; scalePrefix?: string; scaleCodeLength?: number; scaleValueKind?: 'weight' | 'price' } | null | undefined): ScaleBarcodeConfig {
  return {
    enabled: settings?.scaleBarcode === true,
    prefix: settings?.scalePrefix || DEFAULT_SCALE_CONFIG.prefix,
    codeLength: Number(settings?.scaleCodeLength) || DEFAULT_SCALE_CONFIG.codeLength,
    valueKind: settings?.scaleValueKind === 'price' ? 'price' : 'weight',
  }
}

/** The EAN-13 check digit for 12 digits. */
function ean13CheckDigit(twelve: string): number {
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += Number(twelve[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10
}

/** How many digits the value (grams or paise) has: what is left of the 12. */
export const scaleValueDigits = (config: ScaleBarcodeConfig) => 12 - config.prefix.length - config.codeLength

/**
 * A scale label barcode for a fixed amount, as the till reads it back:
 * prefix + item code + grams (or paise) + check digit. Throws a message when it
 * does not fit.
 */
export function buildScaleBarcode(itemCode: string, value: number, config: ScaleBarcodeConfig): string {
  const configProblem = scaleConfigError(config)
  if (configProblem) throw new Error(configProblem)
  if (!/^\d+$/.test(itemCode) || itemCode.length > config.codeLength) {
    throw new Error(`The scale item code must be a number of at most ${config.codeLength} digits.`)
  }
  const digits = scaleValueDigits(config)
  const whole = Math.round(value)
  if (!(whole > 0) || String(whole).length > digits) {
    throw new Error(config.valueKind === 'weight'
      ? `A scale barcode holds at most ${10 ** digits - 1} g.`
      : `A scale barcode holds at most ₹${((10 ** digits - 1) / 100).toFixed(2)}.`)
  }
  const twelve = `${config.prefix}${itemCode.padStart(config.codeLength, '0')}${String(whole).padStart(digits, '0')}`
  return `${twelve}${ean13CheckDigit(twelve)}`
}

interface ScaleCodedProduct {
  id: number
  itemcode?: string | null
  barcode?: string | null
}

const fitsCode = (code: string | null | undefined, config: ScaleBarcodeConfig) => {
  const text = String(code ?? '').trim().replace(/^0+(?=\d)/, '')
  return /^\d+$/.test(text) && text.length <= config.codeLength ? text : null
}

/**
 * The code a product's scale labels carry: its item code when that is a number
 * that fits, otherwise its product number (id), unless another product already
 * uses that number as its item code or barcode. null when neither works.
 */
export function scaleCodeFor(product: ScaleCodedProduct, all: ScaleCodedProduct[], config: ScaleBarcodeConfig): string | null {
  const own = fitsCode(product.itemcode, config)
  if (own) return own
  const id = fitsCode(String(product.id), config)
  if (!id) return null
  const taken = all.some((other) => other.id !== product.id && (matchesScaleItemCode(other.itemcode, id) || matchesScaleItemCode(other.barcode, id)))
  return taken ? null : id
}

/** The product a scale label belongs to: by item code or barcode first, then by product number. */
export function findScaleProduct<T extends ScaleCodedProduct>(products: T[], itemCode: string): T | undefined {
  return products.find((product) => matchesScaleItemCode(product.itemcode, itemCode) || matchesScaleItemCode(product.barcode, itemCode))
    ?? products.find((product) => String(product.id) === itemCode)
}
