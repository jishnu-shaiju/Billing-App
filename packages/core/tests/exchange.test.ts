import { describe, expect, it } from 'vitest'
import { exchangeQtyError, exchangeSplit } from '../src/exchange'

describe('exchangeSplit', () => {
  it('credit pays the bill first and the customer pays the rest', () => {
    expect(exchangeSplit(120, 45.5)).toEqual({ applied: 45.5, toPay: 74.5, refund: 0 })
  })
  it('credit worth more than the bill pays all of it and the rest is given back', () => {
    expect(exchangeSplit(40, 55.25)).toEqual({ applied: 40, toPay: 0, refund: 15.25 })
  })
  it('no credit or an empty bill', () => {
    expect(exchangeSplit(99.99, 0)).toEqual({ applied: 0, toPay: 99.99, refund: 0 })
    expect(exchangeSplit(0, 30)).toEqual({ applied: 0, toPay: 0, refund: 30 })
    expect(exchangeSplit(50, -5)).toEqual({ applied: 0, toPay: 50, refund: 0 })
  })
  it('works in paise (no floating point drift)', () => {
    expect(exchangeSplit(0.3, 0.1)).toEqual({ applied: 0.1, toPay: 0.2, refund: 0 })
  })
})

describe('exchangeQtyError', () => {
  it('accepts blank, zero and up to what can be returned', () => {
    expect(exchangeQtyError('', 2)).toBeNull()
    expect(exchangeQtyError('0', 2)).toBeNull()
    expect(exchangeQtyError('1.25', 2)).toBeNull()
    expect(exchangeQtyError('2', 2)).toBeNull()
  })
  it('refuses more than returnable, negatives and junk', () => {
    expect(exchangeQtyError('3', 2)).toMatch(/Only 2/)
    expect(exchangeQtyError('-1', 2)).toMatch(/Enter a quantity/)
    expect(exchangeQtyError('1.2345', 2)).toMatch(/Enter a quantity/)
    expect(exchangeQtyError('abc', 2)).toMatch(/Enter a quantity/)
  })
})
