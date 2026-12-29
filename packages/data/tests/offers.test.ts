import { describe, expect, it } from 'vitest'
import { applyBillOffers, offerContextAt } from '@shop/core/offers'
import type { Offer as CoreOffer } from '@shop/core/types'
import {
  activeOffers, cancelBill, createCategory, createCustomer, createOffer, createProduct, deleteOffer, getBill, getOffer, listOffers, localDay, noteShelfExpiry, offerResults, saleRules, saveBill, saveSettings,
  searchActivity, setOfferActive, shopContext, updateOffer, Users, workOutSale,
  type Actor, type Ctx, type OfferInput,
} from '../src/index'
import { freshDatabase } from './helpers'

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const cashier: Actor = { id: cashierId, name: 'Anu' }
  await saveSettings(ctx, admin, { roundOff: false })
  const grocery = await createCategory(ctx, admin, { name: 'Grocery' })
  const snacks = await createCategory(ctx, admin, { name: 'Snacks' })
  const soap = await createProduct(ctx, admin, { name: 'Soap', categoryId: grocery, sellingPrice: 40, purchasePrice: 25, gstRate: 18, openingStock: 100, barcode: 'SO' })
  const tea = await createProduct(ctx, admin, { name: 'Tea', categoryId: grocery, sellingPrice: 120, purchasePrice: 90, gstRate: 5, openingStock: 100, barcode: 'TE' })
  const biscuit = await createProduct(ctx, admin, { name: 'Biscuit', categoryId: snacks, sellingPrice: 10, purchasePrice: 8, openingStock: 100, barcode: 'BI' })
  const chips = await createProduct(ctx, admin, { name: 'Chips', categoryId: snacks, sellingPrice: 20, purchasePrice: 15, gstRate: 12, openingStock: 100, barcode: 'CH' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '98470 12345' })
  const today = () => localDay(ctx.now())
  const sell = (lines: Array<[string, number]>, extra: Partial<Parameters<typeof saveBill>[2]> = {}, by: Actor = cashier) =>
    saveBill(ctx, by, { lines: lines.map(([productId, quantity]) => ({ productId, quantity, unitPrice: price[productId] })), paymentMethod: 'cash', ...extra })
  const price: Record<string, number> = { [soap]: 40, [tea]: 120, [biscuit]: 10, [chips]: 20 }
  const stored = async (billId: string) => ({
    lines: await ctx.db.all<{ offer_id: string | null; offer_name: string | null; offer_discount_paise: number; offer_units_m: number; discount_paise: number }>(
      'SELECT offer_id, offer_name, offer_discount_paise, offer_units_m, discount_paise FROM invoice_items WHERE invoice_id = ? ORDER BY line_no', [billId]),
    bill: await ctx.db.get<{ bill_offer_id: string | null; bill_offer_name: string | null; bill_offer_discount_paise: number; discount_paise: number; total_paise: number }>(
      'SELECT bill_offer_id, bill_offer_name, bill_offer_discount_paise, discount_paise, total_paise FROM invoices WHERE id = ?', [billId]),
  })
  return { ctx, users, admin, cashier, cashierId, grocery, snacks, soap, tea, biscuit, chips, latha, today, sell, stored, price, wait: (ms: number) => { clock += ms } }
}

type Shop = Awaited<ReturnType<typeof shop>>
const day = (from: string, add: number) => {
  const [y, m, d] = from.split('-').map(Number)
  return localDay(new Date(y, m - 1, d + add))
}

describe('each kind of offer on a saved bill', () => {
  /** What the old rules give for the same bill, with products numbered by hand. */
  function core(s: Shop, offer: Partial<CoreOffer>, lines: Array<[string, number]>) {
    const number: Record<string, number> = { [s.soap]: 1, [s.tea]: 2, [s.biscuit]: 3, [s.chips]: 4 }
    const category: Record<string, number> = { [s.soap]: 11, [s.tea]: 11, [s.biscuit]: 12, [s.chips]: 12 }
    return applyBillOffers(
      lines.map(([id, quantity]) => ({ productId: number[id], categoryId: category[id], quantity, unitPrice: s.price[id], manualDiscount: 0 })),
      [{ id: 1, name: 'x', buyQty: 0, getQty: 0, value: 0, active: true, ...offer } as CoreOffer],
      offerContextAt(s.ctx.now(), { expiring: [{ productId: 1, daysLeft: 2, quantity: 3 }] }),
    )
  }

  const cases: Array<{
    name: string
    offer: (s: Shop) => OfferInput
    core: Partial<CoreOffer>
    lines: (s: Shop) => Array<[string, number]>
    /** Rupees off each line, units covered on each line, rupees off the bill by a bill offer, and the bill total. */
    off: number[]; units: number[]; billOff?: number; total: number
    before?: (s: Shop) => Promise<void>
  }> = [
    { name: '% off a product', offer: (s) => ({ name: 'Soap 10%', kind: 'percent', productId: s.soap, value: 10 }), core: { kind: 'percent', productId: 1, value: 10 }, lines: (s) => [[s.soap, 2], [s.tea, 1]], off: [8, 0], units: [2, 0], total: 192 },
    { name: '₹ off each, on a category', offer: (s) => ({ name: 'Snacks ₹5 off', kind: 'flat', categoryId: s.snacks, value: 5 }), core: { kind: 'flat', categoryId: 12, value: 5 }, lines: (s) => [[s.chips, 3], [s.biscuit, 2], [s.soap, 1]], off: [15, 10, 0], units: [3, 2, 0], total: 95 },
    { name: 'buy 2 get 1 free', offer: (s) => ({ name: 'Soap 2+1', kind: 'buy_get', productId: s.soap, buyQty: 2, getQty: 1 }), core: { kind: 'buy_get', productId: 1, buyQty: 2, getQty: 1 }, lines: (s) => [[s.soap, 7]], off: [80], units: [2], total: 200 },
    { name: 'quantity price: 3 for ₹100', offer: (s) => ({ name: 'Soap 3 for 100', kind: 'qty_price', productId: s.soap, buyQty: 3, value: 100 }), core: { kind: 'qty_price', productId: 1, buyQty: 3, value: 100 }, lines: (s) => [[s.soap, 4]], off: [20], units: [3], total: 140 },
    { name: 'spend and save', offer: () => ({ name: '₹50 off on ₹500', kind: 'bill', minSpend: 500, value: 50 }), core: { kind: 'bill', minSpend: 500, value: 50 }, lines: (s) => [[s.tea, 5]], off: [0], units: [0], billOff: 50, total: 550 },
    { name: 'combo', offer: (s) => ({ name: 'Tea time', kind: 'combo', value: 115, items: [{ productId: s.tea, quantity: 1 }, { productId: s.biscuit, quantity: 2 }] }), core: { kind: 'combo', value: 115, items: [{ productId: 2, quantity: 1 }, { productId: 3, quantity: 2 }] }, lines: (s) => [[s.tea, 1], [s.biscuit, 2], [s.soap, 1]], off: [21.42, 3.58, 0], units: [1, 0, 0], total: 155 },
    { name: 'buy X get another', offer: (s) => ({ name: 'Tea gets biscuit', kind: 'buy_other', productId: s.tea, getProductId: s.biscuit, buyQty: 2, getQty: 1, value: 100 }), core: { kind: 'buy_other', productId: 2, getProductId: 3, buyQty: 2, getQty: 1, value: 100 }, lines: (s) => [[s.tea, 2], [s.biscuit, 3]], off: [0, 10], units: [0, 1], total: 260 },
    {
      name: 'near expiry', offer: () => ({ name: 'Clearance', kind: 'near_expiry', value: 25, expiryDays: 5 }), core: { kind: 'near_expiry', value: 25, expiryDays: 5 }, lines: (s) => [[s.soap, 5], [s.tea, 1]], off: [30, 0], units: [3, 0], total: 290,
      // Three soaps on the shelf expire in two days; only those get the offer.
      before: async (s) => noteShelfExpiry(s.ctx, s.admin, s.soap, [{ expiryDate: day(s.today(), 2), quantity: 3 }]),
    },
  ]

  it.each(cases)('$name: the bill agrees with the old rules', async (c) => {
    const s = await shop()
    await c.before?.(s)
    const offerId = await createOffer(s.ctx, s.admin, c.offer(s))
    const lines = c.lines(s)
    // A Cashier saves it: an offer needs nobody's approval.
    const bill = await s.sell(lines)
    const rules = core(s, c.core, lines)
    expect(rules.lines.map((l) => l?.discount ?? 0)).toEqual(c.off)
    expect(rules.bill?.discount ?? 0).toBe(c.billOff ?? 0)

    expect(bill.total).toBe(c.total)
    expect(bill.lines.map((l) => l.offerDiscount)).toEqual(c.off)
    expect(bill.lines.map((l) => l.discount)).toEqual(c.off)
    expect(bill.discount).toBe(Math.round((c.off.reduce((a, b) => a + b, 0) + (c.billOff ?? 0)) * 100) / 100)
    const kept = await s.stored(bill.id)
    expect(kept.lines.map((l) => l.offer_discount_paise)).toEqual(c.off.map((off) => Math.round(off * 100)))
    expect(kept.lines.map((l) => l.offer_units_m)).toEqual(c.units.map((units) => units * 1000))
    expect(kept.lines.map((l) => l.offer_id)).toEqual(c.off.map((off) => (off > 0 ? offerId : null)))
    expect(kept.lines.map((l) => l.offer_name)).toEqual(c.off.map((off) => (off > 0 ? c.offer(s).name : null)))
    expect(kept.bill).toMatchObject(c.billOff ? { bill_offer_id: offerId, bill_offer_name: c.offer(s).name, bill_offer_discount_paise: c.billOff * 100 } : { bill_offer_id: null, bill_offer_name: null, bill_offer_discount_paise: 0 })
    expect(kept.bill!.total_paise).toBe(c.total * 100)
    expect(bill.billOffer).toEqual(c.billOff ? { name: c.offer(s).name, discount: c.billOff } : null)
    // Read back, the bill says the same.
    const read = await getBill(s.ctx, bill.id)
    expect(read!.lines).toEqual(bill.lines)
    expect(read!.billOffer).toEqual(bill.billOffer)
    // The screen's preview is the same function with the same rules, so it shows the same total.
    const preview = workOutSale({ lines: lines.map(([productId, quantity]) => ({ productId, categoryId: productId === s.soap || productId === s.tea ? s.grocery : s.snacks, quantity, unitPrice: s.price[productId] })), at: s.ctx.now(), member: false }, await saleRulesBefore(s, offerId))
    expect(preview.bill.total).toBe(c.total)
    expect(preview.saved).toBe(bill.discount)
  })

  /** The rules as they stood before the bill used the offer (use so far: nothing). */
  async function saleRulesBefore(s: Shop, offerId: string) {
    const rules = await saleRules(s.ctx)
    return { ...rules, offers: rules.offers.map((offer) => (offer.id === offerId ? { ...offer, usedUnits: 0, usedDiscount: 0, bills: 0 } : offer)) }
  }

  it('charges GST on what was paid after the offer', async () => {
    const s = await shop()
    await createOffer(s.ctx, s.admin, { name: 'Soap 10%', kind: 'percent', productId: s.soap, value: 10 })
    const bill = await s.sell([[s.soap, 2]])
    // 72 at 18% inside the price holds 10.98.
    expect(bill.lines[0]).toMatchObject({ total: 72, tax: 10.98, taxable: 61.02 })
    expect(bill.tax).toBe(10.98)
  })

  it('spreads a bill offer over the lines so each rate of GST is right', async () => {
    const s = await shop()
    await createOffer(s.ctx, s.admin, { name: '₹50 off on ₹500', kind: 'bill', minSpend: 500, value: 50 })
    const bill = await s.sell([[s.tea, 4], [s.soap, 3]])
    // 600 less 50: tea pays 440 (GST 5% inside: 20.95), soap pays 110 (18% inside: 16.78).
    expect(bill.total).toBe(550)
    expect(bill.lines.map((l) => l.tax)).toEqual([20.95, 16.78])
    expect(bill.lines.map((l) => l.offerDiscount)).toEqual([0, 0])
  })
})

describe('which offer a line gets', () => {
  it('gives the biggest discount when several offers fit', async () => {
    const s = await shop()
    const percent = await createOffer(s.ctx, s.admin, { name: 'Soap 10%', kind: 'percent', productId: s.soap, value: 10 })
    const flat = await createOffer(s.ctx, s.admin, { name: 'Grocery ₹6 off', kind: 'flat', categoryId: s.grocery, value: 6 })
    // Soap: 10% is ₹4 each, ₹6 off is more. Tea: only the category offer fits.
    const bill = await s.sell([[s.soap, 2], [s.tea, 1]])
    expect(bill.lines.map((l) => [l.offerName, l.offerDiscount])).toEqual([['Grocery ₹6 off', 12], ['Grocery ₹6 off', 6]])
    // With a bigger percentage the product offer wins on soap.
    await updateOffer(s.ctx, s.admin, percent, { name: 'Soap 25%', kind: 'percent', productId: s.soap, value: 25 })
    const second = await s.sell([[s.soap, 2], [s.tea, 1]])
    expect(second.lines.map((l) => [l.offerName, l.offerDiscount])).toEqual([['Soap 25%', 20], ['Grocery ₹6 off', 6]])
    expect((await s.stored(second.id)).lines.map((l) => l.offer_id)).toEqual([percent, flat])
  })

  it('leaves out an offer that is switched off, ended, not yet begun, on another weekday or outside its hours', async () => {
    const s = await shop()
    const today = s.today()
    const now = s.ctx.now()
    const clock = (minutes: number) => `${String(Math.floor(((minutes % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String((((minutes % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`
    const minutes = now.getHours() * 60 + now.getMinutes()
    const base = { kind: 'percent' as const, productId: s.soap, value: 10 }
    const off = await createOffer(s.ctx, s.admin, { ...base, name: 'Off' })
    await setOfferActive(s.ctx, s.admin, off, false)
    await createOffer(s.ctx, s.admin, { ...base, name: 'Ended', value: 50, startDate: day(today, -10), endDate: day(today, -1) })
    await createOffer(s.ctx, s.admin, { ...base, name: 'Later', value: 50, startDate: day(today, 1) })
    await createOffer(s.ctx, s.admin, { ...base, name: 'Other day', value: 50, days: [(now.getDay() + 1) % 7] })
    await createOffer(s.ctx, s.admin, { ...base, name: 'Other hours', value: 50, startTime: clock(minutes + 120), endTime: clock(minutes + 180) })
    expect((await s.sell([[s.soap, 1]])).discount).toBe(0)

    await createOffer(s.ctx, s.admin, { ...base, name: 'Today only', value: 20, startDate: today, endDate: today, days: [now.getDay()], startTime: clock(minutes - 60), endTime: clock(minutes + 60) })
    const bill = await s.sell([[s.soap, 1]])
    expect(bill.lines[0]).toMatchObject({ offerName: 'Today only', offerDiscount: 8, total: 32 })
    await setOfferActive(s.ctx, s.admin, off, true)
    expect((await activeOffers(s.ctx)).map((o) => o.name)).toContain('Off')
  })

  it('keeps a members-only offer for bills with a customer', async () => {
    const s = await shop()
    await createOffer(s.ctx, s.admin, { name: 'Members 10%', kind: 'percent', productId: s.soap, value: 10, membersOnly: true })
    expect((await s.sell([[s.soap, 1]])).total).toBe(40)
    expect((await s.sell([[s.soap, 1]], { customerId: s.latha })).total).toBe(36)
  })

  it('keeps to the most per bill and the total limit, counted from the bills', async () => {
    const s = await shop()
    const id = await createOffer(s.ctx, s.admin, { name: 'Soap 50%', kind: 'percent', productId: s.soap, value: 50, maxPerBill: 2, maxTotal: 3 })
    const first = await s.sell([[s.soap, 5]])
    expect(first.lines[0].offerDiscount).toBe(40)
    expect((await getOffer(s.ctx, id))!).toMatchObject({ usedUnits: 2, usedDiscount: 40, bills: 1 })
    // One unit is left of the three.
    const second = await s.sell([[s.soap, 5]])
    expect(second.lines[0].offerDiscount).toBe(20)
    expect((await s.sell([[s.soap, 5]])).discount).toBe(0)
    // A cancelled bill gives its units back to the offer.
    await cancelBill(s.ctx, s.admin, first.id, 'Wrong bill')
    expect((await getOffer(s.ctx, id))!).toMatchObject({ usedUnits: 1, usedDiscount: 20, bills: 1 })
    expect((await s.sell([[s.soap, 5]])).lines[0].offerDiscount).toBe(40)
  })

  it('never trusts an offer or a total sent by a screen', async () => {
    const s = await shop()
    // No offer is set up: a line cannot carry one in.
    const sneaky = { lines: [{ productId: s.soap, quantity: 1, unitPrice: 40, offerId: 'made-up', offerDiscount: 39 }], paymentMethod: 'cash' as const, total: 1 }
    const bill = await saveBill(s.ctx, s.cashier, sneaky)
    expect(bill).toMatchObject({ total: 40, discount: 0 })
  })
})

describe('offers and typed-in discounts', () => {
  it('lets a Cashier save a bill with a large offer, but a typed-in discount on top still needs a Manager', async () => {
    const s = await shop()
    await createOffer(s.ctx, s.admin, { name: 'Half price', kind: 'percent', categoryId: s.grocery, value: 50 })
    // The offer takes 50% off: far above the 10% a Cashier may give, and still no approval is needed.
    expect((await s.sell([[s.tea, 2]])).total).toBe(120)
    // A typed-in bill discount is measured on its own against the limit.
    expect((await s.sell([[s.tea, 2]], { discount: 20 })).total).toBe(100)
    await expect(s.sell([[s.tea, 2]], { discount: 30 })).rejects.toThrow("A discount above 10% needs a Manager's approval.")
    await expect(saveBill(s.ctx, s.cashier, { lines: [{ productId: s.tea, quantity: 2, unitPrice: 120, discount: 5 }], paymentMethod: 'cash' })).rejects.toThrow("A discount on Tea needs a Manager's approval.")
    // A Manager's bill has both: the offer on what is left after the line discount is not changed, both come off.
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.tea, quantity: 2, unitPrice: 120, discount: 5 }], discount: 30, paymentMethod: 'cash' })
    expect(bill.lines[0]).toMatchObject({ offerDiscount: 120, discount: 125, total: 115 })
    expect(bill).toMatchObject({ total: 85, discount: 155 })
    // Only a typed-in discount makes a bill one to look at in the activity log.
    const log = await searchActivity(s.ctx, { area: 'bill' })
    expect(log.filter((entry) => entry.important).length).toBe(2)
  })

  it('refuses a bill discount or points next to an offer that may not be combined', async () => {
    const s = await shop()
    await createOffer(s.ctx, s.admin, { name: 'Soap deal', kind: 'percent', productId: s.soap, value: 10, combinable: false })
    await expect(s.sell([[s.soap, 2]], { discount: 5 }, s.admin)).rejects.toThrow('The offer "Soap deal" cannot be combined with a bill discount. Remove the bill discount.')
    await saveSettings(s.ctx, s.admin, { loyaltyEnabled: true })
    await s.sell([[s.tea, 10]], { customerId: s.latha })
    await expect(s.sell([[s.soap, 2]], { customerId: s.latha, redeemPoints: 5 })).rejects.toThrow('Loyalty points cannot be used on this bill: the offer "Soap deal" cannot be combined with other discounts.')
    // A line with its own typed-in discount simply does not get that offer.
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.soap, quantity: 2, unitPrice: 40, discount: 1 }], paymentMethod: 'cash' })
    expect(bill.lines[0]).toMatchObject({ offerDiscount: 0, discount: 1 })
  })
})

describe('hints at the till', () => {
  it('says what one more item would bring', async () => {
    const s = await shop()
    await createOffer(s.ctx, s.admin, { name: 'Soap 2+1', kind: 'buy_get', productId: s.soap, buyQty: 2, getQty: 1 })
    await createOffer(s.ctx, s.admin, { name: 'Chips 3 for 50', kind: 'qty_price', productId: s.chips, buyQty: 3, value: 50 })
    await createOffer(s.ctx, s.admin, { name: 'Big bill', kind: 'bill', minSpend: 500, value: 50 })
    const rules = await saleRules(s.ctx)
    const work = (lines: Array<[string, number]>) => workOutSale({ lines: lines.map(([productId, quantity]) => ({ productId, quantity, unitPrice: s.price[productId] })), at: s.ctx.now(), member: false }, rules)
    const math = work([[s.soap, 2], [s.chips, 2], [s.soap, 1], [s.tea, 1]])
    expect(math.lineHints).toEqual([
      { template: 'Add {more} more: it’s free ({name})', vars: { more: '1', name: 'Soap 2+1' } },
      { template: 'Add {more} more: {count} for {price} ({name})', vars: { more: '1', count: '3', price: '₹50', name: 'Chips 3 for 50' } },
      { template: 'Add {more} more to get {free} free ({name})', vars: { more: '1', free: '1', name: 'Soap 2+1' } },
      null,
    ])
    expect(math.billHint).toEqual({ template: 'Spend {more} more to get {off} off ({name})', vars: { more: '₹220', off: '₹50', name: 'Big bill' } })
    // Once the bill is there, the hint goes and the offer is on.
    const big = work([[s.tea, 5]])
    expect(big.billHint).toBeNull()
    expect(big.billOffer).toMatchObject({ name: 'Big bill', discount: 50 })
    expect(big.saved).toBe(50)
  })
})

describe('setting offers up', () => {
  it('checks an offer before saving it, with the old rules', async () => {
    const s = await shop()
    const bad = (input: Partial<OfferInput>, sentence: string) => expect(createOffer(s.ctx, s.admin, { name: 'X', kind: 'percent', productId: s.soap, value: 10, ...input } as OfferInput)).rejects.toThrow(sentence)
    await bad({ name: ' ' }, 'Give the offer a name.')
    await bad({ kind: 'nothing' as never }, 'Choose the type of offer.')
    await bad({ productId: null }, 'Choose either one product or one category.')
    await bad({ categoryId: s.grocery }, 'Choose either one product or one category.')
    await bad({ value: 120 }, 'The percentage must be more than 0 and at most 100.')
    await bad({ kind: 'bill', productId: null, minSpend: 100, value: 100 }, 'The rupees off must be less than the bill amount needed.')
    await bad({ kind: 'combo', productId: null, value: 10, items: [{ productId: s.soap, quantity: 1 }] }, 'A combo needs at least 2 products.')
    await bad({ kind: 'combo', productId: null, value: 10, items: [{ productId: s.soap, quantity: 1 }, { productId: 'gone', quantity: 1 }] }, 'A product in the combo no longer exists.')
    await bad({ kind: 'buy_other', getProductId: s.soap, buyQty: 1, getQty: 1, value: 100 }, 'For the same product, use Buy X get Y free.')
    await bad({ startDate: '2026-12-31', endDate: '2026-12-01' }, 'The end date is before the start date.')
    await bad({ startTime: '16:00' }, 'Enter both the start and end time, or neither.')
    await bad({ productId: 'gone' }, 'This product no longer exists.')
    expect(await listOffers(s.ctx)).toEqual([])
  })

  it('lets only a Manager, an Admin or a Cashier given "Offers" change offers', async () => {
    const s = await shop()
    const input: OfferInput = { name: 'Soap 10%', kind: 'percent', productId: s.soap, value: 10 }
    await expect(createOffer(s.ctx, s.cashier, input)).rejects.toThrow('Only a Manager or someone given "Offers" can do this.')
    const id = await createOffer(s.ctx, s.admin, input)
    await expect(setOfferActive(s.ctx, s.cashier, id, false)).rejects.toThrow('Only a Manager')
    await expect(deleteOffer(s.ctx, s.cashier, id)).rejects.toThrow('Only a Manager')
    await s.users.setPermissions(s.admin, s.cashierId, ['offers'])
    await updateOffer(s.ctx, s.cashier, id, { ...input, name: 'Soap 15%', value: 15 })
    expect(await getOffer(s.ctx, id)).toMatchObject({ name: 'Soap 15%', value: 15, productName: 'Soap', active: true, combinable: true, membersOnly: false, days: null })
    expect((await searchActivity(s.ctx, { area: 'offers' })).map((entry) => entry.action).sort()).toEqual(['offers:create', 'offers:update'])
  })

  it('keeps a combo with its products, and old bills as they were after the offer is removed', async () => {
    const s = await shop()
    const id = await createOffer(s.ctx, s.admin, { name: 'Tea time', kind: 'combo', value: 115, items: [{ productId: s.tea, quantity: 1 }, { productId: s.biscuit, quantity: 2 }], days: [0, 1, 2, 3, 4, 5, 6], startDate: '2026-12-01' })
    expect(await getOffer(s.ctx, id)).toMatchObject({ kind: 'combo', value: 115, days: null, startDate: '2026-12-01', items: [{ productId: s.tea, quantity: 1, productName: 'Tea' }, { productId: s.biscuit, quantity: 2, productName: 'Biscuit' }] })
    await updateOffer(s.ctx, s.admin, id, { name: 'Tea time', kind: 'combo', value: 110, items: [{ productId: s.tea, quantity: 1 }, { productId: s.chips, quantity: 1 }] })
    expect((await getOffer(s.ctx, id))!.items.map((item) => item.productName)).toEqual(['Tea', 'Chips'])
    const bill = await s.sell([[s.tea, 1], [s.chips, 1]])
    expect(bill.total).toBe(110)
    await deleteOffer(s.ctx, s.admin, id)
    expect(await listOffers(s.ctx)).toEqual([])
    expect(await getOffer(s.ctx, id)).toBeNull()
    expect((await getBill(s.ctx, bill.id))!.lines.map((l) => l.offerName)).toEqual(['Tea time', 'Tea time'])
    expect((await s.sell([[s.tea, 1], [s.chips, 1]])).total).toBe(140)
    // Nothing was really removed.
    expect((await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM offers'))!.n).toBe(1)
  })
})

describe('how an offer did', () => {
  it('adds up its bills, units, sales and discount, and compares with the days before', async () => {
    const s = await shop()
    // Two soaps sold before there was an offer.
    await s.sell([[s.soap, 2]])
    const id = await createOffer(s.ctx, s.admin, { name: 'Soap 10%', kind: 'percent', productId: s.soap, value: 10, startDate: day(s.today(), 1) })
    s.wait(86_400_000)
    await s.sell([[s.soap, 3], [s.tea, 1]])
    const cancelled = await s.sell([[s.soap, 1]])
    await cancelBill(s.ctx, s.admin, cancelled.id, 'Mistake')
    const results = await offerResults(s.ctx, id)
    // 3 soaps: 120 less 12. Cost 25 each: profit 108 − 75.
    expect(results).toMatchObject({ bills: 1, unitsSold: 3, offerUnits: 3, sales: 108, discount: 12, profit: 33, firstDay: s.today(), lastDay: s.today() })
    expect(results.during).toEqual({ from: s.today(), to: s.today(), days: 1, quantity: 3, sales: 108 })
    expect(results.before).toEqual({ from: day(s.today(), -1), to: day(s.today(), -1), days: 1, quantity: 2, sales: 80 })
    const listed = (await listOffers(s.ctx))[0]
    expect(listed).toMatchObject({ id, usedUnits: 3, usedDiscount: 12, bills: 1, monthDiscount: 12 })

    const billOffer = await createOffer(s.ctx, s.admin, { name: 'Big bill', kind: 'bill', minSpend: 500, value: 50 })
    await s.sell([[s.tea, 5]])
    expect(await offerResults(s.ctx, billOffer)).toMatchObject({ bills: 1, offerUnits: 1, sales: 550, discount: 50, profit: null })
    await expect(offerResults(s.ctx, 'gone')).rejects.toThrow('This offer no longer exists.')
  })
})

describe('telling customers about offers', () => {
  it('writes the message, the shelf tags and the receipt’s "coming soon" lines from the offers as they stand', async () => {
    const s = await shop()
    const { comingOfferLines, offersMessage, offerTagsOf } = await import('../src/index')
    await saveSettings(s.ctx, s.admin, { storeName: 'Sneha Stores' })
    // Nothing to say yet.
    expect(await offersMessage(s.ctx)).toBeNull()
    expect(await comingOfferLines(s.ctx)).toEqual([])

    const onTea = await createOffer(s.ctx, s.admin, { name: 'Tea ten', kind: 'percent', productId: s.tea, value: 10 })
    const onSnacks = await createOffer(s.ctx, s.admin, { name: 'Snacks two off', kind: 'flat', categoryId: s.snacks, value: 2 })
    const later = await createOffer(s.ctx, s.admin, { name: 'New year soap', kind: 'percent', productId: s.soap, value: 25, startDate: day(s.today(), 3), endDate: day(s.today(), 10) })

    const message = await offersMessage(s.ctx)
    expect(message).toContain('Sneha Stores')
    expect(message).toContain('Tea')
    expect(message).toContain('10%')

    // One tag for a product, one for each product of a category, with the price before and after.
    expect(await offerTagsOf(s.ctx, onTea)).toMatchObject([{ title: 'Tea', was: 120, now: 108 }])
    const snackTags = await offerTagsOf(s.ctx, onSnacks)
    expect(snackTags.map((tag) => tag.title).sort()).toEqual(['Biscuit', 'Chips'])
    expect(snackTags.find((tag) => tag.title === 'Chips')).toMatchObject({ was: 20, now: 18 })
    await expect(offerTagsOf(s.ctx, 'gone')).rejects.toThrow('This offer no longer exists.')

    // An offer that has not started is what the receipt can announce; a switched-off one is not.
    const coming = await comingOfferLines(s.ctx)
    expect(coming).toHaveLength(1)
    expect(coming[0]).toContain('New year soap')
    await setOfferActive(s.ctx, s.admin, later, false)
    expect(await comingOfferLines(s.ctx)).toEqual([])
  })
})
