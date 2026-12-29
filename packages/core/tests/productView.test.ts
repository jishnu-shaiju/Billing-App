import { describe, expect, it } from 'vitest'
import { categoryChips, copyName, DEFAULT_PRODUCT_COLUMNS, ean13CheckDigit, newShopBarcode, parseProductColumns, pricePreview, showingText } from '../src/productView'

describe('productView', () => {
  it('reads saved columns and drops unknown ones', () => {
    expect(parseProductColumns(null)).toEqual(DEFAULT_PRODUCT_COLUMNS)
    expect(parseProductColumns('not json')).toEqual(DEFAULT_PRODUCT_COLUMNS)
    expect(parseProductColumns('["stock","bogus","shelf"]')).toEqual(['stock', 'shelf'])
    expect(parseProductColumns('[]')).toEqual([])
  })

  it('works out profit, margin and the GST inside the price', () => {
    const preview = pricePreview(80, 105, 5)
    expect(preview.profit).toBe(25)
    expect(preview.marginPct).toBe(23.8)
    expect(preview.beforeGst).toBe(100)
    expect(preview.gstAmount).toBe(5)
    expect(preview.tone).toBe('ok')
    expect(pricePreview(110, 100, 0).tone).toBe('bad')
    expect(pricePreview(98, 100, 0).tone).toBe('warn')
    expect(pricePreview(0, 100, 18)).toMatchObject({ profit: null, marginPct: null, tone: 'muted' })
    expect(pricePreview('', '', 12)).toMatchObject({ gstAmount: 0, beforeGst: 0 })
  })

  it('makes valid in-shop EAN-13 barcodes that are not taken', () => {
    expect(ean13CheckDigit('400638133393')).toBe(1) // 4006381333931 is a known valid EAN-13
    expect(() => ean13CheckDigit('123')).toThrow()
    const code = newShopBarcode([])
    expect(code).toMatch(/^2\d{12}$/)
    expect(Number(code[12])).toBe(ean13CheckDigit(code.slice(0, 12)))
    let calls = 0
    const fixed = () => (calls++ < 11 ? 0 : 0.5) // first try: all zeros, then fives
    const first = '2' + '0'.repeat(11)
    const taken = first + String(ean13CheckDigit(first))
    expect(newShopBarcode([taken], fixed)).not.toBe(taken)
  })

  it('counts products per category, biggest first', () => {
    const chips = categoryChips([
      { categoryId: 1, categoryName: 'Rice' },
      { categoryId: 2, categoryName: 'Oil' },
      { categoryId: 2, categoryName: 'Oil' },
      { categoryId: null, categoryName: null },
    ])
    expect(chips).toEqual([{ id: 2, name: 'Oil', count: 2 }, { id: 1, name: 'Rice', count: 1 }])
  })

  it('says how many rows show and names copies', () => {
    expect(showingText(100, 250, 250)).toBe('Showing 1–100 of 250')
    expect(showingText(100, 40, 250)).toBe('Showing 1–40 of 40 (250 in all)')
    expect(showingText(100, 0, 0)).toBe('No products yet')
    expect(showingText(100, 0, 5)).toBe('No products match · 5 in all')
    expect(copyName('Rice 5 kg', ['Rice 5 kg'])).toBe('Rice 5 kg (copy)')
    expect(copyName('Rice 5 kg (copy)', ['Rice 5 kg (copy)'])).toBe('Rice 5 kg (copy 2)')
  })
})
