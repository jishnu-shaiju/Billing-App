import { describe, expect, it } from 'vitest'
import { lineStockNote } from '../src/stockLevel'
import { lastVisitText } from '../src/customerVisit'

describe('stock note on a bill line', () => {
  it('says when the bill wants more than the stock on record', () => {
    expect(lineStockNote(0, 1, 'Nos', 0, 5)).toEqual({ tone: 'short', text: expect.stringMatching(/Out of stock on record/) })
    expect(lineStockNote(2, 3, 'Kg', 0, 5)).toEqual({ tone: 'short', text: expect.stringMatching(/Only 2 Kg in stock/) })
  })
  it('warns without refusing when Sell when stock is short is on', () => {
    expect(lineStockNote(0, 1, 'Nos', 0, 5, true)).toEqual({ tone: 'low', text: expect.stringMatching(/Out of stock on record\. Selling anyway/) })
    expect(lineStockNote(2, 3, 'Kg', 0, 5, true)).toEqual({ tone: 'low', text: expect.stringMatching(/Only 2 Kg on record\. Selling anyway/) })
    expect(lineStockNote(20, 2, 'Nos', 0, 5, true)).toBeNull()
  })
  it('says when little is left after the sale', () => {
    expect(lineStockNote(6, 2, 'Nos', 0, 5)).toEqual({ tone: 'low', text: '4 Nos left after this sale.' })
    expect(lineStockNote(1, 1, 'Nos', 0, 5)).toEqual({ tone: 'low', text: 'Last one: none left after this sale.' })
    expect(lineStockNote(1.5, 0.25, 'Kg', 0, 5)).toEqual({ tone: 'low', text: '1.25 Kg left after this sale.' })
  })
  it('stays quiet with enough stock, using the product level first', () => {
    expect(lineStockNote(20, 2, 'Nos', 0, 5)).toBeNull()
    expect(lineStockNote(20, 2, 'Nos', 20, 5)?.tone).toBe('low')
  })
})

describe('last visit in words', () => {
  const now = new Date(2026, 11, 6, 18, 0)
  it('counts days', () => {
    expect(lastVisitText(null, now)).toBe('First visit')
    expect(lastVisitText(new Date(2026, 11, 6, 9, 0).toISOString(), now)).toBe('Last visit today')
    expect(lastVisitText(new Date(2026, 11, 5, 20, 0).toISOString(), now)).toBe('Last visit yesterday')
    expect(lastVisitText(new Date(2026, 11, 1, 10, 0).toISOString(), now)).toBe('Last visit 5 days ago')
    expect(lastVisitText(new Date(2026, 1, 3).toISOString(), now)).toMatch(/^Last visit on /)
    expect(lastVisitText('junk', now)).toBe('First visit')
  })
})
