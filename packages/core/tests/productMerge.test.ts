import { describe, expect, it } from 'vitest'
import { findDuplicateProducts, planProductMerge, productMergeError, productToKeep } from '../src/productMerge'

const p = (id: number, name: string, barcode: string, extra: Record<string, unknown> = {}) => ({ id, name, barcode, stockQty: 0, active: 1, ...extra })

describe('duplicate products', () => {
  it('finds same names and same barcodes, not custom items', () => {
    const groups = findDuplicateProducts([
      p(1, 'Milk 500ml', 'A1'), p(2, 'MILK 500 ML', 'A2'), p(3, 'Bread', 'b1'), p(4, 'Brown bread', 'B1'),
      p(5, 'Tea', 'CUSTOM-1'), p(6, 'tea', 'CUSTOM-2'), p(7, 'Sugar', 'S1'),
    ])
    expect(groups.map((group) => [group.reason, group.products.map((product) => product.id)])).toEqual([
      ['barcode', [3, 4]],
      ['name', [1, 2]],
    ])
  })
  it('keeps the active one with most stock and plans the merge', () => {
    const keep = productToKeep([p(1, 'Milk', 'A1', { stockQty: 2 }), p(2, 'MILK', 'A2', { stockQty: 9, hsn: '0401', mrp: 30 }), p(3, 'milk', 'A3', { stockQty: 50, active: 0 })])
    expect(keep.id).toBe(2)
    const plan = planProductMerge(p(1, 'Milk', 'A1', { stockQty: 2, hsn: '' }), [p(2, 'MILK', 'A2', { stockQty: 9.5, hsn: '0401', mrp: 30 })])
    expect(plan).toMatchObject({ keepId: 1, removeIds: [2], stockQty: 11.5, fill: { hsn: '0401', mrp: 30 }, lostBarcodes: ['A2'] })
    expect(productMergeError(1, [1])).toMatch(/at least two/)
    expect(productMergeError(1, [1, 2])).toBeNull()
  })
})
