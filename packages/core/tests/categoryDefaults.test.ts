import { describe, expect, it } from 'vitest'
import { cleanCategoryDefaults, defaultsSummary } from '../src/categoryDefaults'

describe('category defaults', () => {
  it('tidies values and treats empty as no default', () => {
    expect(cleanCategoryDefaults({ defaultGst: '5', defaultHsn: ' 0401 ', defaultUnit: 'Kg', defaultLowStock: '10', defaultSupplierId: '3' }))
      .toEqual({ defaultGst: 5, defaultHsn: '0401', defaultUnit: 'Kg', defaultLowStock: 10, defaultSupplierId: 3 })
    expect(cleanCategoryDefaults({ defaultGst: '', defaultHsn: null })).toEqual({ defaultGst: null, defaultHsn: null, defaultUnit: null, defaultLowStock: null, defaultSupplierId: null })
    expect(cleanCategoryDefaults({ defaultGst: 0 }).defaultGst).toBe(0)
  })
  it('refuses wrong values', () => {
    expect(() => cleanCategoryDefaults({ defaultGst: 7 })).toThrow(/GST/)
    expect(() => cleanCategoryDefaults({ defaultHsn: '12345' })).toThrow(/HSN/)
    expect(() => cleanCategoryDefaults({ defaultLowStock: -1 })).toThrow(/low-stock/)
    expect(() => cleanCategoryDefaults({ defaultSupplierId: 'x' })).toThrow(/supplier/)
  })
  it('summarises the defaults', () => {
    expect(defaultsSummary({ defaultGst: 5, defaultHsn: '0401', defaultUnit: 'Kg' })).toBe('GST 5% · HSN 0401 · Kg')
    expect(defaultsSummary({})).toBe('')
  })
})
