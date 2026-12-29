import { describe, expect, it } from 'vitest'
import { isValidUpiId, upiPayLink } from '../src/upi'

describe('UPI pay link', () => {
  it('builds a UPI pay link with the amount and a short note', () => {
    expect(upiPayLink('shop@okaxis', 'Krishna & Sons', 540, 'ORD-00012 INV-0007'))
      .toBe('upi://pay?pa=shop%40okaxis&pn=Krishna%20%26%20Sons&am=540.00&cu=INR&tn=ORD-00012%20INV-0007')
    expect(upiPayLink('shop@okaxis', '', 12.345, 'x')).toContain('pn=shop%40okaxis&am=12.35')
  })

  it('accepts only UPI IDs of the form name@bank', () => {
    expect(isValidUpiId('krishna.stores@okaxis')).toBe(true)
    expect(isValidUpiId('9847012345@ybl')).toBe(true)
    expect(isValidUpiId('no-at-sign')).toBe(false)
    expect(isValidUpiId('a b@okaxis')).toBe(false)
    expect(isValidUpiId('shop@ok&axis')).toBe(false)
  })
})
