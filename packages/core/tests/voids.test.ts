import { describe, expect, it } from 'vitest'
import { parseVoidInput, reductionsOf, voidNeedsApproval, voidReasonText, voidValue } from '../src/voids'

describe('voidValue and approval', () => {
  it('values removed items at their selling price, in paise', () => {
    expect(voidValue([{ quantity: 2, unitPrice: 45.5 }, { quantity: 0.25, unitPrice: 120 }])).toBe(121)
    expect(voidValue([{ quantity: 3, unitPrice: 0.1 }])).toBe(0.3)
  })
  it('a Manager is needed from the limit up; never for reductions or when the limit is 0', () => {
    expect(voidNeedsApproval('line', 199.99, 200)).toBe(false)
    expect(voidNeedsApproval('line', 200, 200)).toBe(true)
    expect(voidNeedsApproval('bill', 5000, 200)).toBe(true)
    expect(voidNeedsApproval('reduced', 5000, 200)).toBe(false)
    expect(voidNeedsApproval('bill', 5000, 0)).toBe(false)
  })
})

describe('voidReasonText', () => {
  it('takes a listed reason, or Other with some text', () => {
    expect(voidReasonText('Damaged item', '')).toBe('Damaged item')
    expect(voidReasonText('Other', '  wrong   brand ')).toBe('Other: wrong brand')
    expect(voidReasonText('Other', '  ')).toBeNull()
    expect(voidReasonText('Made up', 'x')).toBeNull()
  })
})

describe('parseVoidInput', () => {
  const item = { productId: 3, name: ' Milk ', quantity: 2, unitPrice: 28 }
  it('accepts a removal with a reason', () => {
    expect(parseVoidInput({ kind: 'line', items: [item], reason: 'Damaged item' })).toEqual({ kind: 'line', items: [{ productId: 3, name: 'Milk', quantity: 2, unitPrice: 28 }], reason: 'Damaged item' })
    expect(parseVoidInput({ kind: 'bill', items: [item], reason: 'Other: customer left' }).reason).toBe('Other: customer left')
  })
  it('a reduction needs no reason and may name its bill', () => {
    expect(parseVoidInput({ kind: 'reduced', items: [item], invoiceId: 9 })).toMatchObject({ reason: 'Quantity lowered before saving', invoiceId: 9 })
  })
  it('refuses a missing reason, bad items and unknown kinds', () => {
    expect(() => parseVoidInput({ kind: 'line', items: [item], reason: '' })).toThrow(/Choose why/)
    expect(() => parseVoidInput({ kind: 'line', items: [item], reason: 'Other' })).toThrow(/Choose why/)
    expect(() => parseVoidInput({ kind: 'line', items: [], reason: 'Damaged item' })).toThrow(/nothing to remove/)
    expect(() => parseVoidInput({ kind: 'line', items: [{ ...item, quantity: 0 }], reason: 'Damaged item' })).toThrow(/Invalid quantity/)
    expect(() => parseVoidInput({ kind: 'line', items: [{ ...item, unitPrice: -1 }], reason: 'Damaged item' })).toThrow(/Invalid price/)
    expect(() => parseVoidInput({ kind: 'delete', items: [item], reason: 'Damaged item' })).toThrow(/Unknown kind/)
    expect(() => parseVoidInput(null)).toThrow()
  })
})

describe('reductionsOf', () => {
  it('records only lines lowered from their highest quantity', () => {
    const highest = new Map([[1, 5], [2, 1.5], [3, 2]])
    const cart = [
      { productId: 1, name: 'Soap', quantity: 2, unitPrice: 30 },
      { productId: 2, name: 'Rice', quantity: 1.25, unitPrice: 60 },
      { productId: 3, name: 'Milk', quantity: 2, unitPrice: 28 },
      { productId: 4, name: 'New', quantity: 1, unitPrice: 10 },
    ]
    expect(reductionsOf(highest, cart)).toEqual([
      { productId: 1, name: 'Soap', quantity: 3, unitPrice: 30 },
      { productId: 2, name: 'Rice', quantity: 0.25, unitPrice: 60 },
    ])
  })
})
