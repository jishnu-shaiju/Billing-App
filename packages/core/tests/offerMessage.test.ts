import { describe, expect, it } from 'vitest'
import { MESSAGE_ITEMS_PER_OFFER, offerBlock, offerMessage, shareableOffers } from '../src/offerMessage'
import type { TagProduct } from '../src/offerTags'
import type { Offer } from '../src/types'

const today = '2026-12-19'
const products: TagProduct[] = [
  { id: 1, name: 'Matta Rice 5 kg', sellingPrice: 300, categoryId: 10 },
  { id: 2, name: 'Basmati Rice', sellingPrice: 120, unit: 'Kg', categoryId: 10 },
  { id: 4, name: 'Soap', sellingPrice: 40, categoryId: 20 },
  { id: 5, name: 'Tea 250 g', sellingPrice: 110, categoryId: 30 },
]
const offer = (over: Partial<Offer>): Offer => ({ id: 1, name: 'Deal', kind: 'percent', value: 20, buyQty: 0, getQty: 0, active: true, ...over } as Offer)

describe('shareableOffers', () => {
  it('keeps offers that are on, not ended and not used up', () => {
    const list = [
      offer({ id: 1 }),
      offer({ id: 2, active: false }),
      offer({ id: 3, endDate: '2026-12-18' }),
      offer({ id: 4, startDate: '2026-12-25' }),
      offer({ id: 5, maxTotal: 10, usedUnits: 10 }),
    ]
    expect(shareableOffers(list, today).map((o) => o.id)).toEqual([1, 4])
  })
})

describe('offerBlock', () => {
  it('a category offer lists each product with the old price struck through', () => {
    const lines = offerBlock(offer({ name: 'Rice week', categoryId: 10, categoryName: 'Rice', endDate: '2026-12-31', days: [1, 2, 3, 4, 5] }), products, today)
    expect(lines[0]).toBe('*Rice week*')
    expect(lines[1]).toBe('20% off')
    expect(lines).toContain('• Basmati Rice — ~₹120~ *₹96*/Kg')
    expect(lines).toContain('• Matta Rice 5 kg — ~₹300~ *₹240*')
    expect(lines[lines.length - 1]).toMatch(/^_Until 31 Dec · Mon–Fri_$/)
  })

  it('cuts a long list with "and N more"', () => {
    const many: TagProduct[] = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, name: `Item ${String(i).padStart(2, '0')}`, sellingPrice: 10, categoryId: 50 }))
    const lines = offerBlock(offer({ categoryId: 50, categoryName: 'Snacks' }), many, today)
    expect(lines.filter((line) => line.startsWith('• Item'))).toHaveLength(MESSAGE_ITEMS_PER_OFFER)
    expect(lines).toContain('• and 4 more in Snacks')
  })

  it('combo, bill, near-expiry and members-only offers', () => {
    expect(offerBlock(offer({ kind: 'combo', name: 'Tea time', value: 400, items: [{ productId: 1, quantity: 1 }, { productId: 5, quantity: 2 }] }), products, today))
      .toEqual(['*Tea time*', 'Combo for ₹400', 'Matta Rice 5 kg + 2 × Tea 250 g', '~₹520~ *₹400* together'])
    expect(offerBlock(offer({ kind: 'bill', name: 'Big spend', value: 50, minSpend: 1000, startDate: '2026-12-22' }), products, today))
      .toEqual(['*Big spend*', '₹50 off on ₹1000 or more', '_From 22 Dec_'])
    expect(offerBlock(offer({ kind: 'near_expiry', name: 'Fresh deal', value: 30, expiryDays: 3, categoryName: 'Dairy' }), products, today))
      .toEqual(['*Fresh deal*', '30% off stock expiring within 3 days', 'On everything in Dairy'])
    const members = offerBlock(offer({ productId: 4, membersOnly: true, startTime: '16:00', endTime: '19:00' }), products, today)
    expect(members[members.length - 1]).toBe('_4:00 pm–7:00 pm · for our members_')
  })
})

describe('offerMessage', () => {
  it('has the shop name, each offer and how to reach the shop', () => {
    const text = offerMessage([offer({ name: 'Soap deal', productId: 4 }), offer({ id: 2, kind: 'bill', name: 'Big spend', value: 50, minSpend: 1000 })], products, { name: 'Krishna Store', phone: '98450 00000', address: 'Main Road' }, today)
    const lines = text.split('\n')
    expect(lines[0]).toBe('*Krishna Store — Offers*')
    expect(text).toContain('*Soap deal*\n20% off\n• Soap — ~₹40~ *₹32*')
    expect(text).toContain('\n\n*Big spend*\n')
    expect(lines.slice(-2)).toEqual(['Visit us: Main Road · Call 98450 00000', 'Offers while stocks last.'])
    expect(offerMessage([], products, { name: ' ' }, today)).toContain('*Our shop — Offers*')
  })
})
