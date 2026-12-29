import { describe, expect, it } from 'vitest'
import { nameWords, priceWarnings, suggestFromSimilar } from '../src/productSuggest'

const products = [
  { id: 1, name: 'Milma Milk 500ml', categoryId: 3, hsn: '0401', gstSlab: 0 },
  { id: 2, name: 'Amul Milk 1L', categoryId: 3, hsn: '0401', gstSlab: 0 },
  { id: 3, name: 'Milk Bikis 100g', categoryId: 7, hsn: '1905', gstSlab: 18 },
  { id: 4, name: 'Toor Dal 1kg', categoryId: 5, hsn: null, gstSlab: 5 },
]

describe('product suggestions', () => {
  it('drops sizes and noise words', () => {
    expect(nameWords('Amul Milk 500ml Pouch')).toEqual(['amul', 'milk'])
  })
  it('uses what most similar products use', () => {
    expect(suggestFromSimilar('Kerala Milk 500 ml', products)).toMatchObject({ categoryId: 3, hsn: '0401', gstSlab: 0 })
    expect(suggestFromSimilar('Amul Milk 200ml', products)).toMatchObject({ categoryId: 3, basedOn: ['Amul Milk 1L'] })
    expect(suggestFromSimilar('Moong Dal', products)).toMatchObject({ categoryId: 5, hsn: null, gstSlab: 5 })
    expect(suggestFromSimilar('Soap', products)).toBeNull()
    expect(suggestFromSimilar('Toor Dal 1kg', products, 4)).toBeNull()
  })
  it('warns about prices that look wrong', () => {
    expect(priceWarnings(20, 30, 25)).toEqual([])
    expect(priceWarnings(35, 30, 30)[0]).toMatch(/Cost .* above the MRP/)
    expect(priceWarnings(20, 0, 18)[0]).toMatch(/loss of ₹2.00/)
    expect(priceWarnings(0, 100, 40)[0]).toMatch(/half the MRP/)
    expect(priceWarnings(10, 0, 31)[0]).toMatch(/three times/)
    expect(priceWarnings(10, 20, 25)[0]).toMatch(/cannot be saved/)
  })
})
