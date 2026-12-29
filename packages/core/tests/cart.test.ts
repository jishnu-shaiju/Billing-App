import { describe, expect, it } from 'vitest'
import { cartToInvoiceLines, isCustomCartLine } from '../src/cart'

const apple = { id: 1, name: 'Apple', price: 30, gstSlab: 5 }
const custom = { id: -1700000000000, name: 'Gift wrap', price: 15, gstSlab: 0 }

describe('cartToInvoiceLines (M1, M3)', () => {
  it('sends custom items as productId 0 with their name', () => {
    expect(cartToInvoiceLines([{ product: custom, quantity: 2 }])).toEqual([
      { productId: 0, customName: 'Gift wrap', gstSlab: 0, quantity: 2, unitPrice: 15, discount: 0, total: 30 },
    ])
  })

  it('sends catalogue items by ID only', () => {
    expect(cartToInvoiceLines([{ product: apple, quantity: 1, priceOverride: 28, itemDiscount: 3 }])).toEqual([
      { productId: 1, quantity: 1, unitPrice: 28, discount: 3, total: 25 },
    ])
  })

  it('totals are whole paise (no 0.30000000000000004)', () => {
    const [line] = cartToInvoiceLines([{ product: { ...apple, price: 0.1 }, quantity: 3 }])
    expect(line.total).toBe(0.3)
  })

  it('weighed quantities round to 3 decimals and price to paise', () => {
    const [line] = cartToInvoiceLines([{ product: apple, quantity: 1.2345 }])
    expect(line.quantity).toBe(1.235)
    expect(line.total).toBe(37.05)
  })

  it('does not change the cart it is given', () => {
    const cart = [{ product: { ...custom }, quantity: 1 }]
    const snapshot = JSON.stringify(cart)
    cartToInvoiceLines(cart)
    expect(JSON.stringify(cart)).toBe(snapshot)
  })

  it('identifies custom lines by a non-positive product ID', () => {
    expect(isCustomCartLine({ product: custom, quantity: 1 })).toBe(true)
    expect(isCustomCartLine({ product: apple, quantity: 1 })).toBe(false)
  })
})
