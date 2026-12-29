import { describe, expect, it } from 'vitest'
import { categoryFlags, gstText, hsnText, isUncategorized, salesShare } from '../src/categoryHealth'

describe('category texts and warnings', () => {
  it('spots the Uncategorized group however it is written', () => {
    expect(isUncategorized('Uncategorized')).toBe(true)
    expect(isUncategorized(' uncategorised ')).toBe(true)
    expect(isUncategorized('Dairy')).toBe(false)
  })
  it('flags empty categories and products still to sort', () => {
    expect(categoryFlags({ name: 'dsskdk' }, { products: 0 }).map((flag) => flag.code)).toEqual(['empty'])
    expect(categoryFlags({ name: 'Uncategorized' }, { products: 14 })[0].label).toBe('Sort these 14')
    expect(categoryFlags({ name: 'Dairy' }, { products: 18 })).toEqual([])
    expect(categoryFlags({ name: 'Dairy' }, null)).toEqual([])
  })
  it('writes GST slabs, HSN codes and sales share', () => {
    expect(gstText([0, 5])).toBe('0% / 5%')
    expect(gstText([])).toBe('—')
    expect(hsnText(['0401', '0406', '0403'])).toBe('0401, 0406 +1')
    expect(hsnText(['1905'])).toBe('1905')
    expect(salesShare(21640, 47240)).toBe(46)
    expect(salesShare(10, 0)).toBe(0)
  })
})
