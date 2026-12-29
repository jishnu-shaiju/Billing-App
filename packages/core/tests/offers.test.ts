import { describe, expect, it } from 'vitest'
import { applyOffers, bestOffer, describeOffer, isOfferLive, offerClash, offerDiscountPaise, offerError, offerHint, offerLosses, offerUnitPrice, offerUsedUp } from '../src/offers'
import type { Offer } from '../src/types'

const offer = (fields: Partial<Offer>): Offer => ({ id: 1, name: 'Offer', kind: 'percent', productId: 1, categoryId: null, value: 10, buyQty: 0, getQty: 0, active: true, ...fields })
const line = { productId: 1, categoryId: 7, quantity: 3, unitPrice: 30 }

describe('offers', () => {
  it('percent off the line', () => {
    expect(offerDiscountPaise(offer({ value: 10 }), line)).toBe(900)
  })

  it('rupees off each unit, never below zero', () => {
    expect(offerDiscountPaise(offer({ kind: 'flat', value: 5 }), line)).toBe(1500)
    expect(offerDiscountPaise(offer({ kind: 'flat', value: 50 }), line)).toBe(9000)
  })

  it('buy X get Y counts only complete sets', () => {
    const b2g1 = offer({ kind: 'buy_get', buyQty: 2, getQty: 1, value: 0 })
    expect(offerDiscountPaise(b2g1, { ...line, quantity: 2 })).toBe(0)
    expect(offerDiscountPaise(b2g1, { ...line, quantity: 3 })).toBe(3000)
    expect(offerDiscountPaise(b2g1, { ...line, quantity: 7 })).toBe(6000)
  })

  it('checks dates (start and end days included) and the on/off switch', () => {
    const dated = offer({ startDate: '2026-12-01', endDate: '2026-12-31' })
    expect(isOfferLive(dated, '2026-11-30')).toBe(false)
    expect(isOfferLive(dated, '2026-12-01')).toBe(true)
    expect(isOfferLive(dated, '2026-12-31')).toBe(true)
    expect(isOfferLive(dated, '2027-01-01')).toBe(false)
    expect(isOfferLive(offer({ active: false }), '2026-12-05')).toBe(false)
  })

  it('picks the biggest discount among product and category offers', () => {
    const offers = [
      offer({ id: 1, name: 'Apple 10%', value: 10 }),
      offer({ id: 2, name: 'Fruit 20%', productId: null, categoryId: 7, value: 20 }),
      offer({ id: 3, name: 'Other category', productId: null, categoryId: 8, value: 50 }),
    ]
    expect(bestOffer(line, offers, '2026-12-05')).toEqual({ offerId: 2, name: 'Fruit 20%', discount: 18, units: 3, combinable: true })
    expect(bestOffer({ ...line, productId: 2, categoryId: 9 }, offers, '2026-12-05')).toBeNull()
  })

  it('validates offers before saving', () => {
    expect(offerError({ name: 'x', kind: 'percent', productId: 1, value: 10 })).toBeNull()
    expect(offerError({ name: '', kind: 'percent', productId: 1, value: 10 })).toMatch(/name/)
    expect(offerError({ name: 'x', kind: 'percent', productId: 1, categoryId: 2, value: 10 })).toMatch(/either one product or one category/)
    expect(offerError({ name: 'x', kind: 'percent', productId: 1, value: 120 })).toMatch(/at most 100/)
    expect(offerError({ name: 'x', kind: 'buy_get', categoryId: 2, buyQty: 2, getQty: 1 })).toMatch(/one product/)
    expect(offerError({ name: 'x', kind: 'flat', productId: 1, value: 5, startDate: '2026-12-10', endDate: '2026-12-01' })).toMatch(/before the start/)
  })

  it('describes offers', () => {
    expect(describeOffer({ kind: 'buy_get', value: 0, buyQty: 2, getQty: 1 })).toBe('Buy 2 get 1 free')
    expect(describeOffer({ kind: 'percent', value: 5, buyQty: 0, getQty: 0 })).toBe('5% off')
  })
})

describe('offer hint', () => {
  const b2g1 = offer({ kind: 'buy_get', buyQty: 2, getQty: 1, name: 'Buy 2 get 1' })
  const at = (quantity: number) => offerHint({ ...line, quantity }, [b2g1], '2026-12-06')
  it('says how many to add', () => {
    expect(at(1)).toBe('Add 1 more to get 1 free (Buy 2 get 1)')
    expect(at(2)).toBe('Add 1 more: it’s free (Buy 2 get 1)')
    expect(at(4)).toBe('Add 1 more to get 1 free (Buy 2 get 1)')
  })
  it('stays quiet when the offer is used fully, for weighed items and other offers', () => {
    expect(at(3)).toBeNull()
    expect(at(1.5)).toBeNull()
    expect(offerHint(line, [offer({ value: 10 })], '2026-12-06')).toBeNull()
    expect(offerHint(line, [{ ...b2g1, active: false }], '2026-12-06')).toBeNull()
  })
})

describe('offer limits', () => {
  const day = '2026-12-05'

  it('per bill: only that many units get the offer, across every line of the bill', () => {
    const fruit = offer({ productId: null, categoryId: 7, value: 10, maxPerBill: 4 })
    const [first, second] = applyOffers([{ ...line, quantity: 3 }, { productId: 2, categoryId: 7, quantity: 3, unitPrice: 50 }], [fruit], day)
    expect(first).toMatchObject({ units: 3, discount: 9 })
    expect(second).toMatchObject({ units: 1, discount: 5 })
  })

  it('buy X get Y: the per-bill limit counts free units', () => {
    const b2g1 = offer({ kind: 'buy_get', buyQty: 2, getQty: 1, value: 0, maxPerBill: 1 })
    expect(bestOffer({ ...line, quantity: 9 }, [b2g1], day)).toMatchObject({ units: 1, discount: 30 })
  })

  it('total units and budget: what is left is used, then the offer stops', () => {
    const limited = offer({ value: 10, maxTotal: 10, usedUnits: 8 })
    expect(bestOffer({ ...line, quantity: 5 }, [limited], day)).toMatchObject({ units: 2, discount: 6 })
    const budget = offer({ kind: 'flat', value: 5, budget: 100, usedDiscount: 92 })
    expect(bestOffer({ ...line, quantity: 5 }, [budget], day)).toMatchObject({ discount: 8 })
    const spent = offer({ value: 10, budget: 100, usedDiscount: 100 })
    expect(offerUsedUp(spent)).toBe(true)
    expect(isOfferLive(spent, day)).toBe(false)
    expect(bestOffer(line, [spent], day)).toBeNull()
  })

  it('a limited offer gives way to a better one with room left', () => {
    const offers = [
      offer({ id: 1, name: 'Apple 30%', value: 30, maxPerBill: 1 }),
      offer({ id: 2, name: 'Fruit 20%', productId: null, categoryId: 7, value: 20 }),
    ]
    expect(applyOffers([{ ...line, quantity: 3 }], offers, day)[0]).toMatchObject({ offerId: 2, discount: 18 })
  })
})

describe('offers that may not be combined', () => {
  const day = '2026-12-05'
  const strict = offer({ name: 'Apple only', value: 10, combinable: false })

  it('are not used on a line with its own discount', () => {
    expect(bestOffer({ ...line, manualDiscount: 5 }, [strict], day)).toBeNull()
    expect(bestOffer({ ...line, manualDiscount: 5 }, [offer({ value: 10 })], day)).not.toBeNull()
  })

  it('block a bill discount or loyalty points on the same bill', () => {
    const applied = applyOffers([line], [strict], day)
    expect(offerClash(applied, 0, 0)).toBeNull()
    expect(offerClash(applied, 10, 0)).toMatch(/bill discount/)
    expect(offerClash(applied, 0, 50)).toMatch(/Loyalty points/)
    expect(offerClash(applyOffers([line], [offer({ value: 10 })], day), 10, 50)).toBeNull()
  })
})

describe('below the purchase price', () => {
  it('works out the price after the offer', () => {
    expect(offerUnitPrice(offer({ value: 20 }), 50)).toBe(40)
    expect(offerUnitPrice(offer({ kind: 'flat', value: 60 }), 50)).toBe(0)
    expect(offerUnitPrice(offer({ kind: 'buy_get', buyQty: 1, getQty: 1, value: 0 }), 50)).toBe(25)
  })

  it('lists products sold below cost and counts those with no cost', () => {
    const products = [
      { id: 1, name: 'Apple', price: 50, cost: 42, categoryId: 7 },
      { id: 2, name: 'Pear', price: 50, cost: 30, categoryId: 7 },
      { id: 3, name: 'Plum', price: 50, cost: 0, categoryId: 7 },
      { id: 4, name: 'Soap', price: 50, cost: 49, categoryId: 8 },
    ]
    const result = offerLosses(offer({ productId: null, categoryId: 7, value: 20 }), products)
    expect(result).toEqual({ checked: 3, noCost: 1, losses: [{ productId: 1, name: 'Apple', price: 50, offerPrice: 40, cost: 42 }] })
    expect(offerLosses(offer({ productId: 2, value: 20 }), products).losses).toEqual([])
  })

  it('limits must be more than 0 when given', () => {
    expect(offerError({ name: 'x', kind: 'percent', productId: 1, value: 10, maxPerBill: 2, maxTotal: null, budget: 500 })).toBeNull()
    expect(offerError({ name: 'x', kind: 'percent', productId: 1, value: 10, maxPerBill: -1 })).toMatch(/per bill/)
    expect(offerError({ name: 'x', kind: 'percent', productId: 1, value: 10, budget: -5 })).toMatch(/budget/)
  })
})

