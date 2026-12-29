import { describe, expect, it } from 'vitest'
import { gstinCheckChar, gstinError, gstinState, normalizeGstin } from '../src/gstin'

describe('gstin', () => {
  it('accepts a valid GSTIN and an empty one', () => {
    expect(gstinError('27AAPFU0939F1ZV')).toBeNull()
    expect(gstinError('')).toBeNull()
    expect(gstinError(undefined)).toBeNull()
  })

  it('tidies case, spaces and dashes', () => {
    expect(normalizeGstin(' 27aapfu0939f1zv ')).toBe('27AAPFU0939F1ZV')
    expect(normalizeGstin('27-AAPFU-0939F1ZV')).toBe('27AAPFU0939F1ZV')
    expect(gstinError('27 aapfu 0939 f1zv')).toBeNull()
  })

  it('works out the check character', () => {
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V')
  })

  it('says what is wrong', () => {
    expect(gstinError('27AAPFU0939F1Z')).toMatch(/15 characters \(this has 14\)/)
    expect(gstinError('27AAPFU0939F1XV')).toMatch(/does not look like/)
    expect(gstinError('00AAPFU0939F1ZV')).toMatch(/not a GST state code/)
    expect(gstinError('27AAPFU0939F1ZA')).toMatch(/characters is wrong/)
  })

  it('reads the state from the first two digits', () => {
    expect(gstinState('32ABCDE1234F1Z5')).toEqual({ code: '32', name: 'Kerala' })
    expect(gstinState('27AAPFU0939F1ZV')?.name).toBe('Maharashtra')
    expect(gstinState('')).toBeNull()
  })
})
