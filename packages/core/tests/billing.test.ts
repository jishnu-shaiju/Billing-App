import { describe, expect, it } from 'vitest'
import { billDiscountFromTotal, calculateBill, calculateMrpSavings, isValidQuantity, normalizeHsn, splitCgstSgst, summarizeGstByRate, roundMoney, roundQty, settleSplitPayment, toPaise } from '../src/billing'

describe('calculateBill – GST-inclusive pricing (C6)', () => {
  it('extracts GST from the price instead of adding it on top', () => {
    const bill = calculateBill([{ quantity: 1, unitPrice: 105, gstSlab: 5 }])
    expect(bill.total).toBe(105)
    expect(bill.tax).toBe(5)
  })

  it.each([
    [0, 100, 0],
    [5, 105, 5],
    [12, 112, 12],
    [18, 118, 18],
    [28, 128, 28],
  ])('slab %i%%: price %i contains GST %i', (slab, price, expectedTax) => {
    const bill = calculateBill([{ quantity: 1, unitPrice: price, gstSlab: slab }])
    expect(bill.total).toBe(price)
    expect(bill.tax).toBe(expectedTax)
  })

  it('sums GST per line across mixed slabs', () => {
    const bill = calculateBill([
      { quantity: 1, unitPrice: 105, gstSlab: 5 },
      { quantity: 1, unitPrice: 118, gstSlab: 18 },
      { quantity: 1, unitPrice: 50, gstSlab: 0 },
    ])
    expect(bill.total).toBe(273)
    expect(bill.tax).toBe(23)
  })

  it('treats a missing slab as 0% GST', () => {
    expect(calculateBill([{ quantity: 2, unitPrice: 10 }]).tax).toBe(0)
  })
})

describe('calculateBill – decimal quantities (C5)', () => {
  it('prices half a kilo correctly', () => {
    const bill = calculateBill([{ quantity: 0.5, unitPrice: 30, gstSlab: 5 }])
    expect(bill.total).toBe(15)
    expect(bill.tax).toBe(0.71)
  })

  it('handles 3-decimal weights (1.255 kg @ 80)', () => {
    const bill = calculateBill([{ quantity: 1.255, unitPrice: 80 }])
    expect(bill.total).toBe(100.4)
  })

  it('rounds quantities beyond 3 decimals', () => {
    const bill = calculateBill([{ quantity: 0.33333, unitPrice: 300 }])
    expect(bill.lines[0].quantity).toBe(0.333)
    expect(bill.total).toBe(99.9)
  })
})

describe('calculateBill – money precision', () => {
  it('has no floating-point drift (3 x 0.10 = 0.30)', () => {
    expect(calculateBill([{ quantity: 3, unitPrice: 0.1 }]).total).toBe(0.3)
  })

  it('line totals always add up to the bill total', () => {
    const bill = calculateBill(
      [
        { quantity: 0.333, unitPrice: 19.99, gstSlab: 5 },
        { quantity: 7, unitPrice: 0.07, gstSlab: 12 },
        { quantity: 1.5, unitPrice: 33.33, gstSlab: 18 },
      ],
      1.11,
    )
    const linesSum = bill.lines.reduce((sum, line) => sum + toPaise(line.total), 0)
    expect(toPaise(bill.total)).toBe(linesSum - toPaise(bill.billDiscount))
    expect(Number.isInteger(toPaise(bill.tax))).toBe(true)
  })
})

describe('calculateBill – discounts', () => {
  it('applies item discounts per line', () => {
    const bill = calculateBill([{ quantity: 2, unitPrice: 40, discount: 5, gstSlab: 12 }])
    expect(bill.lines[0].total).toBe(75)
    expect(bill.itemDiscount).toBe(5)
    expect(bill.total).toBe(75)
  })

  it('clamps an item discount larger than the line', () => {
    const bill = calculateBill([{ quantity: 1, unitPrice: 10, discount: 50 }])
    expect(bill.lines[0].discount).toBe(10)
    expect(bill.total).toBe(0)
  })

  it('ignores negative discounts', () => {
    const bill = calculateBill([{ quantity: 1, unitPrice: 10, discount: -5 }], -5)
    expect(bill.discount).toBe(0)
    expect(bill.total).toBe(10)
  })

  it('spreads a bill discount across lines before extracting GST', () => {
    // 100 @18% + 50 @0%, ₹30 off -> 20 off the first line, 10 off the second
    const bill = calculateBill(
      [
        { quantity: 1, unitPrice: 100, gstSlab: 18 },
        { quantity: 1, unitPrice: 50, gstSlab: 0 },
      ],
      30,
    )
    expect(bill.total).toBe(120)
    expect(bill.billDiscount).toBe(30)
    expect(bill.discount).toBe(30)
    expect(bill.tax).toBe(12.2) // 80 x 18/118
  })

  it('clamps a bill discount larger than the bill', () => {
    const bill = calculateBill([{ quantity: 1, unitPrice: 10 }], 50)
    expect(bill.billDiscount).toBe(10)
    expect(bill.total).toBe(0)
  })

  it('places the odd paisa of a split discount exactly', () => {
    const bill = calculateBill(
      [
        { quantity: 1, unitPrice: 1 },
        { quantity: 1, unitPrice: 1 },
        { quantity: 1, unitPrice: 1 },
      ],
      0.01,
    )
    expect(bill.billDiscount).toBe(0.01)
    expect(bill.total).toBe(2.99)
  })

  it('returns zeros for an empty cart', () => {
    expect(calculateBill([], 10)).toMatchObject({ total: 0, tax: 0, discount: 0, subtotal: 0 })
  })
})

describe('helpers', () => {
  it('roundQty rounds to 3 decimals', () => {
    expect(roundQty(0.1 + 0.2)).toBe(0.3)
    expect(roundQty(1.23456)).toBe(1.235)
  })

  it('roundMoney rounds to paise', () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3)
    expect(roundMoney(10.006)).toBe(10.01)
    expect(roundMoney(10.004)).toBe(10)
  })

  it('isValidQuantity accepts only positive finite numbers', () => {
    expect(isValidQuantity(0.5)).toBe(true)
    expect(isValidQuantity(3)).toBe(true)
    expect(isValidQuantity(0)).toBe(false)
    expect(isValidQuantity(0.0001)).toBe(false) // rounds to 0
    expect(isValidQuantity(-1)).toBe(false)
    expect(isValidQuantity(Number.NaN)).toBe(false)
    expect(isValidQuantity(Number.POSITIVE_INFINITY)).toBe(false)
    expect(isValidQuantity('2')).toBe(false)
  })
})

describe('billDiscountFromTotal (H6: resuming held bills and invoices)', () => {
  it('separates the bill discount from item discounts', () => {
    expect(billDiscountFromTotal(80, [{ discount: 10 }, { discount: 20 }])).toBe(50)
  })

  it('a bill with only a bill discount keeps all of it', () => {
    expect(billDiscountFromTotal(50, [{ discount: 0 }, {}])).toBe(50)
  })

  it('never goes negative', () => {
    expect(billDiscountFromTotal(5, [{ discount: 10 }])).toBe(0)
  })

  it('has no float error', () => {
    expect(billDiscountFromTotal(0.3, [{ discount: 0.1 }, { discount: 0.1 }])).toBe(0.1)
  })

  it('treats bad numbers as zero', () => {
    expect(billDiscountFromTotal(Number.NaN, [{ discount: Number.NaN }])).toBe(0)
  })
})

describe('round-off to the nearest rupee', () => {
  const line = (unitPrice: number, gstSlab = 0) => ({ quantity: 1, unitPrice, gstSlab })

  it('is off unless asked for', () => {
    const bill = calculateBill([line(99.6)])
    expect(bill.total).toBe(99.6)
    expect(bill.roundOff).toBe(0)
  })

  it('rounds up from 50 paise and down below it', () => {
    expect(calculateBill([line(99.5)], 0, { roundOff: true })).toMatchObject({ total: 100, roundOff: 0.5 })
    expect(calculateBill([line(99.49)], 0, { roundOff: true })).toMatchObject({ total: 99, roundOff: -0.49 })
    expect(calculateBill([line(100)], 0, { roundOff: true })).toMatchObject({ total: 100, roundOff: 0 })
  })

  it('rounds after the bill discount, and does not change the GST', () => {
    const plain = calculateBill([line(118.4, 18)], 0.2)
    const rounded = calculateBill([line(118.4, 18)], 0.2, { roundOff: true })
    expect(rounded.total).toBe(118)
    expect(rounded.roundOff).toBe(-0.2)
    expect(rounded.tax).toBe(plain.tax)
  })
})

describe('split payment', () => {
  it('keeps each method, and gives change only from cash', () => {
    expect(settleSplitPayment([{ method: 'cash', amount: 500 }, { method: 'upi', amount: 200 }], 650)).toEqual({
      payments: [{ method: 'cash', amount: 450 }, { method: 'upi', amount: 200 }],
      change: 50,
    })
  })

  it('must cover the whole bill', () => {
    expect(() => settleSplitPayment([{ method: 'cash', amount: 100 }, { method: 'upi', amount: 200 }], 350)).toThrow(/short by ₹50\.00/)
  })

  it('refuses card/UPI/cheque above the total (no change from card)', () => {
    expect(() => settleSplitPayment([{ method: 'cash', amount: 10 }, { method: 'card', amount: 400 }], 350)).toThrow(/Only cash can give change/)
  })

  it('needs at least two methods with an amount', () => {
    expect(() => settleSplitPayment([{ method: 'cash', amount: 350 }, { method: 'upi', amount: 0 }], 350)).toThrow(/at least two methods/)
  })

  it('refuses unknown methods and bad amounts', () => {
    expect(() => settleSplitPayment([{ method: 'bitcoin', amount: 1 }, { method: 'cash', amount: 1 }], 2)).toThrow(/Unknown payment method/)
    expect(() => settleSplitPayment([{ method: 'cash', amount: -1 }, { method: 'upi', amount: 3 }], 2)).toThrow(/Invalid CASH amount/)
    expect(() => settleSplitPayment('cash', 2)).toThrow(/needs the amount/)
  })
})

describe('"You saved" (MRP savings plus discounts)', () => {
  it('adds the MRP difference per quantity and the discount', () => {
    expect(calculateMrpSavings([{ quantity: 2, unitPrice: 55, mrp: 60 }, { quantity: 0.5, unitPrice: 80, mrp: null }], 5)).toBe(15)
  })

  it('never counts a price above MRP as a negative saving', () => {
    expect(calculateMrpSavings([{ quantity: 1, unitPrice: 70, mrp: 60 }], 0)).toBe(0)
  })
})

describe('GST helpers', () => {
  it('each line\'s taxable value plus GST is what the customer pays for it', () => {
    const bill = calculateBill([{ quantity: 2, unitPrice: 55, gstSlab: 18 }, { quantity: 1, unitPrice: 20, gstSlab: 0 }], 13)
    const paid = bill.lines.reduce((sum, line) => sum + line.taxable + line.tax, 0)
    expect(paid).toBeCloseTo(bill.total, 2)
  })

  it('splits GST into CGST and SGST that add up', () => {
    expect(splitCgstSgst(5)).toEqual({ cgst: 2.5, sgst: 2.5 })
    expect(splitCgstSgst(0.47)).toEqual({ cgst: 0.24, sgst: 0.23 })
  })

  it('summarises GST by rate, lowest rate first', () => {
    expect(summarizeGstByRate([
      { gstRate: 18, taxable: 84.75, tax: 15.25 },
      { gstRate: 5, taxable: 22.86, tax: 1.14 },
      { gstRate: 18, taxable: 10, tax: 1.8 },
    ])).toEqual([
      { rate: 5, taxable: 22.86, tax: 1.14, cgst: 0.57, sgst: 0.57 },
      { rate: 18, taxable: 94.75, tax: 17.05, cgst: 8.53, sgst: 8.52 },
    ])
  })

  it('accepts 4, 6 or 8 digit HSN codes', () => {
    expect(normalizeHsn(' 1905 ')).toBe('1905')
    expect(normalizeHsn('1006 30')).toBe('100630')
    expect(normalizeHsn('')).toBeNull()
    expect(() => normalizeHsn('123')).toThrow(/4, 6 or 8 digits/)
    expect(() => normalizeHsn('19A5')).toThrow()
  })
})
