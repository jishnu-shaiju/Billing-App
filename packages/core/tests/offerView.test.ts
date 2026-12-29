import { describe, expect, it } from 'vitest'
import type { Offer } from '../src/types'
import {
  addDay, calendarBars, daysFrom, limitBars, offerBadge, offerStatus, offerSummary, offerTarget, quickRange, searchOffers, sortOffers, suggestOfferName,
} from '../src/offerView'

let nextId = 1
function offer(over: Partial<Offer> = {}): Offer {
  return {
    id: nextId++, name: 'Offer', kind: 'percent', productId: 1, categoryId: null, value: 10, buyQty: 0, getQty: 0,
    startDate: null, endDate: null, active: true, maxPerBill: null, maxTotal: null, budget: null, combinable: true,
    usedUnits: 0, usedDiscount: 0, bills: 0, productName: 'Rice', categoryName: null, createdAt: '2026-12-01', ...over,
  } as Offer
}

const today = '2026-12-11' // a Friday

describe('offer status', () => {
  it('off, ended, later, used up, running with and without an end', () => {
    expect(offerStatus(offer({ active: false }), today).key).toBe('off')
    expect(offerStatus(offer({ endDate: '2026-12-10' }), today).key).toBe('ended')
    expect(offerStatus(offer({ startDate: '2026-12-12' }), today)).toMatchObject({ key: 'later', note: 'Starts tomorrow' })
    expect(offerStatus(offer({ maxTotal: 5, usedUnits: 5 }), today).key).toBe('usedUp')
    expect(offerStatus(offer({ endDate: '2026-12-13' }), today)).toMatchObject({ key: 'running', tone: 'warn', daysLeft: 2, note: 'Ends in 2 days' })
    expect(offerStatus(offer({ endDate: '2026-12-11' }), today).note).toBe('Ends today')
    expect(offerStatus(offer({ endDate: '2026-12-31' }), today).tone).toBe('ok')
    expect(offerStatus(offer(), today).note).toBe('No end date')
  })
})

describe('labels, search and sort', () => {
  it('badge and target', () => {
    expect(offerBadge({ kind: 'percent', value: 10, buyQty: 0, getQty: 0 })).toBe('10% OFF')
    expect(offerBadge({ kind: 'flat', value: 5, buyQty: 0, getQty: 0 })).toBe('₹5 OFF')
    expect(offerBadge({ kind: 'buy_get', value: 0, buyQty: 2, getQty: 1 })).toBe('BUY 2 GET 1')
    expect(offerTarget({ productName: null, categoryName: 'Biscuits' })).toBe('All in Biscuits')
  })

  it('search matches every word in name, product or category', () => {
    const list = [offer({ name: 'Diwali', productName: 'Basmati rice' }), offer({ name: 'Soap deal', productName: 'Soap' })]
    expect(searchOffers(list, 'rice diwali').map((o) => o.name)).toEqual(['Diwali'])
    expect(searchOffers(list, '  ')).toHaveLength(2)
  })

  it('sorts by ending soon, discount and newest', () => {
    const noEnd = offer({ name: 'no end' })
    const soon = offer({ name: 'soon', endDate: '2026-12-12' })
    const later = offer({ name: 'later', startDate: '2026-12-20' })
    const ended = offer({ name: 'ended', endDate: '2026-12-01', usedDiscount: 500 })
    const list = [ended, later, noEnd, soon]
    expect(sortOffers(list, 'ending', today).map((o) => o.name)).toEqual(['soon', 'no end', 'later', 'ended'])
    expect(sortOffers(list, 'discount', today)[0].name).toBe('ended')
    expect(sortOffers(list, 'newest', today).map((o) => o.name)).toEqual(['ended', 'later', 'soon', 'no end'])
  })
})

describe('summary', () => {
  it('counts running, starting in 7 days, ending in 3 days, and the month discount', () => {
    const summary = offerSummary([
      offer({ endDate: '2026-12-13', monthDiscount: 40.5 }),
      offer({ monthDiscount: 10 }),
      offer({ startDate: '2026-12-18' }),
      offer({ startDate: '2026-12-25' }),
      offer({ active: false, monthDiscount: 5 }),
    ], today)
    expect(summary).toEqual({ running: 2, startingSoon: 1, endingSoon: 1, monthDiscount: 55.5 })
  })
})

describe('form helpers', () => {
  it('suggests a name', () => {
    expect(suggestOfferName('percent', 'Rice', 10, 0, 0)).toBe('Rice 10% off')
    expect(suggestOfferName('flat', 'Biscuits', 5, 0, 0)).toBe('Biscuits ₹5 off')
    expect(suggestOfferName('buy_get', 'Soap', 0, 2, 1)).toBe('Soap buy 2 get 1 free')
    expect(suggestOfferName('percent', '', 0, 0, 0)).toBe('')
  })

  it('quick date ranges', () => {
    expect(quickRange('weekend', today)).toEqual({ startDate: '2026-12-12', endDate: '2026-12-13' })
    expect(quickRange('weekend', '2026-12-12')).toEqual({ startDate: '2026-12-12', endDate: '2026-12-13' })
    expect(quickRange('weekend', '2026-12-13')).toEqual({ startDate: '2026-12-13', endDate: '2026-12-13' })
    expect(quickRange('week', today)).toEqual({ startDate: today, endDate: '2026-12-17' })
    expect(quickRange('monthEnd', '2027-02-10')).toEqual({ startDate: '2027-02-10', endDate: '2027-02-28' })
    expect(addDay('2026-12-31', 1)).toBe('2027-01-01')
    expect(daysFrom('2026-12-30', '2027-01-02')).toBe(3)
  })
})

describe('calendar and limits', () => {
  it('places offers on the month, clipped at its edges', () => {
    const bars = calendarBars([
      offer({ name: 'spans', startDate: '2026-11-20', endDate: '2027-01-05' }),
      offer({ name: 'inside', startDate: '2026-12-05', endDate: '2026-12-08' }),
      offer({ name: 'other month', startDate: '2027-01-02', endDate: '2027-01-03' }),
      offer({ name: 'always' }),
    ], '2026-12-01')
    expect(bars.map((b) => [b.offer.name, b.from, b.to, b.before, b.after])).toEqual([
      ['spans', 1, 31, true, true],
      ['always', 1, 31, true, true],
      ['inside', 5, 8, false, false],
    ])
  })

  it('limit bars', () => {
    expect(limitBars(offer({ maxTotal: 10, usedUnits: 4, budget: 100, usedDiscount: 150 }))).toEqual([
      { label: 'Units', used: 4, max: 10, percent: 40, money: false },
      { label: 'Budget', used: 150, max: 100, percent: 100, money: true },
    ])
    expect(limitBars(offer())).toEqual([])
  })
})
