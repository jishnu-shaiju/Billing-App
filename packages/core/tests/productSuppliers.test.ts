import { describe, expect, it } from 'vitest'
import { MAX_OTHER_SUPPLIERS, cleanOtherSupplierIds, parseOtherSuppliersCell, productHasSupplier } from '../src/productSuppliers'

describe('other suppliers of a product', () => {
  it('keeps each supplier once, in order, without the main one', () => {
    expect(cleanOtherSupplierIds([3, 2, 3, 5, 2], 5)).toEqual([3, 2])
    expect(cleanOtherSupplierIds(['4', 1], null)).toEqual([4, 1])
    expect(cleanOtherSupplierIds(undefined, 1)).toEqual([])
    expect(cleanOtherSupplierIds(null, 1)).toEqual([])
  })

  it('refuses bad ids and too many suppliers', () => {
    expect(() => cleanOtherSupplierIds('1,2', null)).toThrow(/not a list/)
    expect(() => cleanOtherSupplierIds([0], null)).toThrow(/not valid/)
    expect(() => cleanOtherSupplierIds([1.5], null)).toThrow(/not valid/)
    expect(() => cleanOtherSupplierIds(Array.from({ length: MAX_OTHER_SUPPLIERS + 1 }, (_, i) => i + 1), null)).toThrow(/at most/)
    // The main supplier does not count towards the limit.
    expect(cleanOtherSupplierIds(Array.from({ length: MAX_OTHER_SUPPLIERS + 1 }, (_, i) => i + 1), 1)).toHaveLength(MAX_OTHER_SUPPLIERS)
  })

  it('matches a product to a main or other supplier', () => {
    expect(productHasSupplier({ purchasePlaceId: 1, otherSupplierIds: [2] }, 1)).toBe(true)
    expect(productHasSupplier({ purchasePlaceId: 1, otherSupplierIds: [2] }, 2)).toBe(true)
    expect(productHasSupplier({ purchasePlaceId: 1, otherSupplierIds: [2] }, 3)).toBe(false)
    expect(productHasSupplier({}, 3)).toBe(false)
  })

  it('reads names or ids from an import cell', () => {
    const suppliers = [{ id: 1, name: 'Fresh Farms' }, { id: 7, name: 'Metro Wholesale' }]
    expect(parseOtherSuppliersCell('metro wholesale; 1 | Nobody ;', suppliers)).toEqual({ ids: [7, 1], unknown: ['Nobody'] })
    expect(parseOtherSuppliersCell('', suppliers)).toEqual({ ids: [], unknown: [] })
    expect(parseOtherSuppliersCell(undefined, suppliers)).toEqual({ ids: [], unknown: [] })
    expect(parseOtherSuppliersCell('99', suppliers)).toEqual({ ids: [], unknown: ['99'] })
  })
})
