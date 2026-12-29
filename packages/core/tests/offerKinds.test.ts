import { describe, expect, it } from 'vitest'
import { applyBillOffers, billOfferHint, describeOffer, describeWhen, isOfferLive, offerClash, offerContextAt, offerError, offerHint, offerLosses, offerRunsAt, offerUnitPrice } from '../src/offers'
import type { Offer } from '../src/types'

const offer = (fields: Partial<Offer>): Offer => ({ id: 1, name: 'Offer', kind: 'percent', productId: null, categoryId: null, value: 10, buyQty: 0, getQty: 0, active: true, ...fields })
// 2026-12-05 is a Saturday.
const day = '2026-12-05'
const at = (minutes: number, extra: { member?: boolean } = {}) => ({ day, minutes, weekday: 6, ...extra })

describe('quantity price (3 for ₹100)', () => {
  const three = offer({ kind: 'qty_price', productId: 1, buyQty: 3, value: 100 })

  it('prices every full set, the rest at the normal price', () => {
    const { lines } = applyBillOffers([{ productId: 1, quantity: 7, unitPrice: 40 }], [three], day)
    // 2 sets of 3: each ₹120 → ₹100.
    expect(lines[0]).toMatchObject({ discount: 40, units: 6 })
  })

  it('gives nothing when the set price is not cheaper', () => {
    expect(applyBillOffers([{ productId: 1, quantity: 3, unitPrice: 30 }], [three], day).lines[0]).toBeNull()
  })

  it('the per-bill limit counts whole sets only', () => {
    const limited = offer({ ...three, maxPerBill: 4 })
    expect(applyBillOffers([{ productId: 1, quantity: 9, unitPrice: 40 }], [limited], day).lines[0]).toMatchObject({ units: 3, discount: 20 })
  })

  it('hints how many more make a set', () => {
    expect(offerHint({ productId: 1, quantity: 2, unitPrice: 40 }, [three], day)).toBe('Add 1 more: 3 for ₹100 (Offer)')
  })
})

describe('spend ₹X get ₹Y off', () => {
  const bill = offer({ id: 9, name: 'Big shop', kind: 'bill', value: 50, minSpend: 500 })

  it('applies when the bill after line offers reaches the amount', () => {
    const tenOff = offer({ id: 2, kind: 'percent', productId: 1, value: 10 })
    const reached = applyBillOffers([{ productId: 1, quantity: 6, unitPrice: 100 }], [tenOff, bill], day)
    expect(reached.lines[0]?.discount).toBe(60)
    expect(reached.bill).toMatchObject({ offerId: 9, discount: 50, units: 1 })
    // 4 × ₹100 less 10% = ₹360: not enough.
    const short = applyBillOffers([{ productId: 1, quantity: 4, unitPrice: 100 }], [tenOff, bill], day)
    expect(short.bill).toBeNull()
    expect(billOfferHint([{ productId: 1, quantity: 4, unitPrice: 100 }], short, [tenOff, bill], day)).toBe('Spend ₹140 more to get ₹50 off (Big shop)')
  })

  it('picks the biggest bill offer reached', () => {
    const bigger = offer({ id: 10, kind: 'bill', value: 120, minSpend: 1000 })
    expect(applyBillOffers([{ productId: 3, quantity: 1, unitPrice: 1200 }], [bill, bigger], day).bill?.offerId).toBe(10)
  })

  it('may not be combined: no bill offer with a typed-in discount, and it blocks a bill discount', () => {
    const strict = offer({ ...bill, combinable: false })
    expect(applyBillOffers([{ productId: 3, quantity: 1, unitPrice: 600, manualDiscount: 5 }], [strict], day).bill).toBeNull()
    const result = applyBillOffers([{ productId: 3, quantity: 1, unitPrice: 600 }], [strict], day)
    expect(offerClash(result.lines, 10, 0, result.bill)).toMatch(/cannot be combined/)
  })

  it('stops when its total number of bills is used', () => {
    const used = offer({ ...bill, maxTotal: 3, usedUnits: 3 })
    expect(applyBillOffers([{ productId: 3, quantity: 1, unitPrice: 600 }], [used], day).bill).toBeNull()
  })
})

describe('combos', () => {
  const combo = offer({ id: 5, name: 'Breakfast', kind: 'combo', value: 90, items: [{ productId: 1, quantity: 1 }, { productId: 2, quantity: 2 }] })

  it('spreads the saving over the lines of each full set', () => {
    // A set is 1 × ₹60 + 2 × ₹30 = ₹120 → ₹90: ₹30 off per set.
    const { lines } = applyBillOffers(
      [{ productId: 1, quantity: 2, unitPrice: 60 }, { productId: 2, quantity: 5, unitPrice: 30 }, { productId: 3, quantity: 1, unitPrice: 10 }],
      [combo],
      day,
    )
    expect(lines[0]).toMatchObject({ offerId: 5, discount: 30, units: 2 })
    expect(lines[1]).toMatchObject({ offerId: 5, discount: 30, units: 0 })
    expect(lines[2]).toBeNull()
  })

  it('needs every product, and a line in a combo gets no other offer', () => {
    const percent = offer({ id: 6, kind: 'percent', productId: 2, value: 50 })
    expect(applyBillOffers([{ productId: 2, quantity: 2, unitPrice: 30 }], [combo, percent], day).lines[0]?.offerId).toBe(6)
    const both = applyBillOffers([{ productId: 1, quantity: 1, unitPrice: 60 }, { productId: 2, quantity: 2, unitPrice: 30 }], [combo, percent], day)
    expect(both.lines.map((l) => l?.offerId)).toEqual([5, 5])
  })

  it('splits one product over several lines by quantity', () => {
    const { lines } = applyBillOffers(
      [{ productId: 1, quantity: 1, unitPrice: 60 }, { productId: 2, quantity: 1, unitPrice: 30 }, { productId: 2, quantity: 1, unitPrice: 30 }],
      [combo],
      day,
    )
    const total = lines.reduce((sum, l) => sum + (l?.discount ?? 0), 0)
    expect(Math.round(total * 100)).toBe(3000)
    expect(lines[1]?.discount).toBe(lines[2]?.discount)
  })
})

describe('buy one item, get another', () => {
  const tea = offer({ id: 7, name: 'Tea + biscuit', kind: 'buy_other', productId: 1, getProductId: 2, buyQty: 2, getQty: 1, value: 100 })

  it('the other item is free for each set bought, at most what is on the bill', () => {
    const { lines } = applyBillOffers([{ productId: 1, quantity: 5, unitPrice: 100 }, { productId: 2, quantity: 3, unitPrice: 20 }], [tea], day)
    expect(lines[0]).toBeNull()
    // 5 bought → 2 sets → 2 free biscuits.
    expect(lines[1]).toMatchObject({ offerId: 7, discount: 40, units: 2 })
  })

  it('nothing without the product bought, and half price when set to 50%', () => {
    expect(applyBillOffers([{ productId: 2, quantity: 3, unitPrice: 20 }], [tea], day).lines[0]).toBeNull()
    const half = offer({ ...tea, value: 50 })
    expect(applyBillOffers([{ productId: 1, quantity: 2, unitPrice: 100 }, { productId: 2, quantity: 1, unitPrice: 20 }], [half], day).lines[1]?.discount).toBe(10)
  })
})

describe('near-expiry stock', () => {
  const clearance = offer({ id: 8, kind: 'near_expiry', value: 30, expiryDays: 3 })

  it('discounts only the units that expire soon, not expired ones', () => {
    const context = { day, expiring: [{ productId: 1, daysLeft: 2, quantity: 2 }, { productId: 1, daysLeft: 10, quantity: 5 }, { productId: 4, daysLeft: -1, quantity: 3 }] }
    const { lines } = applyBillOffers([{ productId: 1, quantity: 4, unitPrice: 50 }, { productId: 4, quantity: 1, unitPrice: 50 }], [clearance], context)
    expect(lines[0]).toMatchObject({ units: 2, discount: 30 })
    expect(lines[1]).toBeNull()
  })

  it('shares the expiring units between two lines of the same product', () => {
    const context = { day, expiring: [{ productId: 1, daysLeft: 0, quantity: 3 }] }
    const { lines } = applyBillOffers([{ productId: 1, quantity: 2, unitPrice: 10 }, { productId: 1, quantity: 2, unitPrice: 10 }], [clearance], context)
    expect(lines.map((l) => l?.units)).toEqual([2, 1])
  })

  it('a category limits it', () => {
    const dairy = offer({ ...clearance, categoryId: 3 })
    const context = { day, expiring: [{ productId: 1, daysLeft: 1, quantity: 9 }] }
    expect(applyBillOffers([{ productId: 1, categoryId: 4, quantity: 1, unitPrice: 10 }], [dairy], context).lines[0]).toBeNull()
    expect(applyBillOffers([{ productId: 1, categoryId: 3, quantity: 1, unitPrice: 10 }], [dairy], context).lines[0]?.discount).toBe(3)
  })
})

describe('happy hours, days and members', () => {
  const happy = offer({ productId: 1, value: 20, days: [5, 6], startTime: '16:00', endTime: '19:00' })

  it('runs only on its days and hours', () => {
    expect(isOfferLive(happy, at(17 * 60))).toBe(true)
    expect(isOfferLive(happy, at(19 * 60))).toBe(false)
    expect(isOfferLive(happy, { ...at(17 * 60), weekday: 1 })).toBe(false)
    // Without the time, an offer limited to some hours is left out.
    expect(isOfferLive(happy, day)).toBe(false)
  })

  it('hours past midnight', () => {
    const late = { startTime: '22:00', endTime: '02:00' }
    expect(offerRunsAt(late, at(23 * 60))).toBe(true)
    expect(offerRunsAt(late, at(60))).toBe(true)
    expect(offerRunsAt(late, at(12 * 60))).toBe(false)
  })

  it('members only needs a named customer', () => {
    const members = offer({ productId: 1, membersOnly: true })
    expect(isOfferLive(members, at(600))).toBe(false)
    expect(isOfferLive(members, at(600, { member: true }))).toBe(true)
  })

  it('works out the context from a time', () => {
    const context = offerContextAt(new Date(2026, 11, 5, 16, 30), { member: true })
    expect(context).toMatchObject({ day: '2026-12-05', minutes: 990, weekday: 6, member: true })
  })

  it('describes when it runs', () => {
    expect(describeWhen({ days: [1, 2, 3, 4, 5], startTime: '16:00', endTime: '19:00', membersOnly: true })).toBe('Mon–Fri · 4:00 pm–7:00 pm · members only')
    expect(describeWhen({ days: [0, 6] })).toBe('Sun, Sat')
    expect(describeWhen({})).toBe('')
  })
})

describe('checks and wording for the new kinds', () => {
  it('validates', () => {
    expect(offerError(offer({ kind: 'qty_price', productId: 1, buyQty: 1, value: 100 }))).toMatch(/2 or more/)
    expect(offerError(offer({ kind: 'bill', value: 600, minSpend: 500 }))).toMatch(/less than/)
    expect(offerError(offer({ kind: 'bill', value: 50, minSpend: 500 }))).toBeNull()
    expect(offerError(offer({ kind: 'combo', value: 90, items: [{ productId: 1, quantity: 1 }] }))).toMatch(/at least 2/)
    expect(offerError(offer({ kind: 'combo', value: 90, items: [{ productId: 1, quantity: 1 }, { productId: 1, quantity: 2 }] }))).toMatch(/only once/)
    expect(offerError(offer({ kind: 'buy_other', productId: 1, getProductId: 1, buyQty: 1, getQty: 1, value: 100 }))).toMatch(/same product/)
    expect(offerError(offer({ kind: 'near_expiry', value: 30, expiryDays: 3 }))).toBeNull()
    expect(offerError(offer({ productId: 1, startTime: '16:00' }))).toMatch(/both/)
    expect(offerError(offer({ productId: 1, days: [7] }))).toMatch(/days/)
  })

  it('describes and prices', () => {
    expect(describeOffer({ kind: 'qty_price', value: 100, buyQty: 3, getQty: 0 })).toBe('3 for ₹100')
    expect(describeOffer({ kind: 'bill', value: 50, buyQty: 0, getQty: 0, minSpend: 500 })).toBe('₹50 off on ₹500 or more')
    expect(describeOffer({ kind: 'buy_other', value: 100, buyQty: 2, getQty: 1, getProductName: 'Biscuit' })).toBe('Buy 2 get 1 Biscuit free')
    expect(describeOffer({ kind: 'near_expiry', value: 30, buyQty: 0, getQty: 0, expiryDays: 1 })).toBe('30% off stock expiring within 1 day')
    expect(offerUnitPrice({ kind: 'qty_price', value: 100, buyQty: 3, getQty: 0 }, 40)).toBe(33.33)
  })

  it('a combo sold below what its products cost is a loss', () => {
    const combo = offer({ kind: 'combo', name: 'Cheap combo', value: 50, items: [{ productId: 1, quantity: 1 }, { productId: 2, quantity: 1 }] })
    const products = [{ id: 1, name: 'A', price: 40, cost: 30 }, { id: 2, name: 'B', price: 40, cost: 30 }]
    expect(offerLosses(combo, products).losses).toHaveLength(1)
    expect(offerLosses({ ...combo, value: 70 }, products).losses).toHaveLength(0)
  })
})
