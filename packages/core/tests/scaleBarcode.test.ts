import { describe, expect, it } from 'vitest'
import { calculateBill } from '../src/billing'
import { isValidEan13, matchesScaleItemCode, parseScaleBarcode, scaleConfigError, scaleLabelLine, type ScaleBarcodeConfig } from '../src/scaleBarcode'

const weight: ScaleBarcodeConfig = { enabled: true, prefix: '21', codeLength: 5, valueKind: 'weight' }

/** Appends the EAN-13 check digit to 12 digits. */
function ean(twelve: string) {
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += Number(twelve[i]) * (i % 2 === 0 ? 1 : 3)
  return twelve + ((10 - (sum % 10)) % 10)
}

describe('weighing-scale barcodes', () => {
  it('checks the EAN-13 check digit', () => {
    expect(isValidEan13('8901030865275')).toBe(true) // 890103086527 + check digit 5
    expect(isValidEan13('8901030865278')).toBe(false)
    expect(isValidEan13('123')).toBe(false)
  })

  it('reads item code and weight in grams', () => {
    expect(parseScaleBarcode(ean('210012301250'), weight)).toEqual({ itemCode: '123', weightKg: 1.25 })
  })

  it('reads a price in paise when the scale prints price', () => {
    expect(parseScaleBarcode(ean('210012304599'), { ...weight, valueKind: 'price' })).toEqual({ itemCode: '123', price: 45.99 })
  })

  it('works with a one-digit prefix and a 6-digit item code', () => {
    expect(parseScaleBarcode(ean('200004200500'), { ...weight, prefix: '2', codeLength: 6 })).toEqual({ itemCode: '42', weightKg: 0.5 })
  })

  it('ignores other barcodes, and everything when turned off', () => {
    expect(parseScaleBarcode('8901030865275', weight)).toBeNull()
    expect(parseScaleBarcode('APL', weight)).toBeNull()
    expect(parseScaleBarcode(ean('210012301250'), { ...weight, enabled: false })).toBeNull()
  })

  it('refuses a misread label and a label with no weight', () => {
    const good = ean('210012301250')
    const bad = good.slice(0, 12) + ((Number(good[12]) + 1) % 10)
    expect(() => parseScaleBarcode(bad, weight)).toThrow(/Scan it again/)
    expect(() => parseScaleBarcode(ean('210012300000'), weight)).toThrow(/no weight or price/)
  })

  it('matches product item codes ignoring leading zeros', () => {
    expect(matchesScaleItemCode('00123', '123')).toBe(true)
    expect(matchesScaleItemCode('123', '123')).toBe(true)
    expect(matchesScaleItemCode('1230', '123')).toBe(false)
    expect(matchesScaleItemCode('APL', '123')).toBe(false)
  })

  it('validates the settings', () => {
    expect(scaleConfigError(weight)).toBeNull()
    expect(scaleConfigError({ ...weight, prefix: '213' })).toMatch(/1 or 2 digits/)
    expect(scaleConfigError({ ...weight, codeLength: 7 })).toMatch(/4, 5 or 6/)
  })
})

describe('scaleLabelLine: a price label is billed at the price printed on it', () => {
  const line = (label: number, rate: number) => {
    const result = scaleLabelLine(label, rate)!
    // The line as the bill works it out.
    const bill = calculateBill([{ quantity: result.quantity, unitPrice: rate, discount: result.discount, gstSlab: 0 }], 0)
    return { ...result, charged: bill.total }
  }

  it('needs no discount when the weight comes back exactly', () => {
    // 1.250 Kg at ₹48 = ₹60.00
    expect(scaleLabelLine(60, 48)).toEqual({ quantity: 1.25, discount: 0 })
    // 0.822 Kg at ₹45 = ₹36.99, which is what the scale printed
    expect(scaleLabelLine(36.99, 45)).toEqual({ quantity: 0.822, discount: 0 })
  })

  it('rounds the weight up and takes the extra paise off, never charging more than the label', () => {
    // ₹37.00 at ₹45: 0.822 Kg is ₹36.99 and 0.823 Kg is ₹37.04 on the bill, so 4 paise come off.
    expect(line(37, 45)).toEqual({ quantity: 0.823, discount: 0.04, charged: 37 })
    // ₹101 at ₹800: 0.127 Kg is ₹101.60.
    expect(line(101, 800)).toEqual({ quantity: 0.127, discount: 0.6, charged: 101 })
  })

  it('comes to the label price for every price and rate tried', () => {
    for (const rate of [7.5, 12, 33.33, 45, 120, 249.99, 800, 1450]) {
      for (let paise = 100; paise <= 60000; paise += 137) {
        const label = paise / 100
        const result = line(label, rate)
        expect(result.charged, `${label} at ${rate}`).toBe(label)
        expect(result.discount).toBeGreaterThanOrEqual(0)
        expect(result.discount).toBeLessThanOrEqual(Math.max(rate / 1000 + 0.01, 0.01))
      }
    }
  })

  it('gives nothing without a price or a rate', () => {
    expect(scaleLabelLine(0, 45)).toBeNull()
    expect(scaleLabelLine(20, 0)).toBeNull()
  })
})
