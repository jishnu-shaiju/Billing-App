import { describe, expect, it } from 'vitest'
import { looseKey, productMatchScore, romanizeMalayalam, searchProductList } from '../src/productSearch'

describe('Malayalam in English letters', () => {
  it('romanizes Malayalam names', () => {
    expect(romanizeMalayalam('തക്കാളി')).toBe('thakkaali')
    expect(romanizeMalayalam('പാൽ')).toBe('paal')
    expect(romanizeMalayalam('തൈര്')).toBe('thair')
  })
  it('lets different spellings meet', () => {
    expect(looseKey('thakkali')).toBe(looseKey('തക്കാളി'))
    expect(looseKey('takkali')).toBe(looseKey('thakkaali'))
    expect(looseKey('pal')).toBe(looseKey('പാൽ'))
    expect(looseKey('vellam')).toBe(looseKey('വെള്ളം'))
  })
})

describe('product search', () => {
  const products = [
    { name: 'TOMATO', name_ml: 'തക്കാളി', barcode: '2000123', hsn: '0702' },
    { name: 'MILK-ASSA-500', short_name: 'Milk 500', name_ml: 'പാൽ ASSA 500ml', barcode: '8730000000000-265', itemcode: 'M500' },
    { name: 'Milk bread', barcode: '890100' },
  ]
  it('finds by name, Malayalam, Manglish, item code, barcode and HSN', () => {
    expect(searchProductList(products, 'thakkali').map((p) => p.name)).toEqual(['TOMATO'])
    expect(searchProductList(products, 'തക്കാ').map((p) => p.name)).toEqual(['TOMATO'])
    expect(searchProductList(products, 'm500').map((p) => p.name)).toEqual(['MILK-ASSA-500'])
    expect(searchProductList(products, '0702').map((p) => p.name)).toEqual(['TOMATO'])
    expect(searchProductList(products, 'milk 500').map((p) => p.name)).toEqual(['MILK-ASSA-500'])
    expect(searchProductList(products, 'paal').map((p) => p.name)).toEqual(['MILK-ASSA-500'])
  })
  it('puts exact codes and names that start with the text first', () => {
    expect(productMatchScore(products[0], '2000123')).toBe(100)
    expect(searchProductList(products, 'milk').map((p) => p.name)).toEqual(['MILK-ASSA-500', 'Milk bread'])
    expect(searchProductList(products, '').length).toBe(3)
    expect(searchProductList(products, 'xyz')).toEqual([])
  })
})
