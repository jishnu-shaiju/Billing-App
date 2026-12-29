import { describe, expect, it } from 'vitest'
import { bulkChangeError, bulkChangeLabel, planBulkChange } from '../src/productBulk'

const products = [
  { id: 1, name: 'Milk', sellingPrice: 30, purchasePrice: 27, mrp: 31 },
  { id: 2, name: 'Rice', sellingPrice: 60, purchasePrice: 50, mrp: 0 },
  { id: 3, name: 'Soap', sellingPrice: 40, purchasePrice: 39.5 },
  { id: 4, name: 'Free', sellingPrice: 0 },
]

describe('bulk change checks', () => {
  it('refuses unclear changes', () => {
    expect(bulkChangeError({ kind: 'category', categoryId: 0 })).toBeTruthy()
    expect(bulkChangeError({ kind: 'gst' })).toBeTruthy()
    expect(bulkChangeError({ kind: 'gst', gstSlab: 7 })).toBeTruthy()
    expect(bulkChangeError({ kind: 'gst', hsn: '12345' })).toBeTruthy()
    expect(bulkChangeError({ kind: 'gst', gstSlab: 5, hsn: '0401' })).toBeNull()
    expect(bulkChangeError({ kind: 'price', percent: 0 })).toBeTruthy()
    expect(bulkChangeError({ kind: 'price', percent: 150 })).toBeTruthy()
    expect(bulkChangeError({ kind: 'price', percent: -10 })).toBeNull()
    expect(bulkChangeError(null)).toBeTruthy()
  })
})

describe('planBulkChange', () => {
  it('raises prices but never above the MRP', () => {
    const plan = planBulkChange(products, { kind: 'price', percent: 5 })
    expect(plan.rows).toEqual([
      { id: 2, name: 'Rice', set: { sellingPrice: 63 }, before: 60, after: 63 },
      { id: 3, name: 'Soap', set: { sellingPrice: 42 }, before: 40, after: 42 },
    ])
    expect(plan.skipped.map((s) => [s.id, s.reason])).toEqual([[1, 'would be above the MRP ₹31.00'], [4, 'has no price yet']])
  })
  it('lowers prices but never below the cost, and can round', () => {
    const plan = planBulkChange(products, { kind: 'price', percent: -3, roundToRupee: true })
    expect(plan.rows.map((r) => [r.id, r.after])).toEqual([[1, 29], [2, 58]])
    expect(planBulkChange([{ id: 5, name: 'Egg', sellingPrice: 6 }], { kind: 'price', percent: 1, roundToRupee: true }).skipped[0].reason).toBe('price does not change')
    expect(plan.skipped.find((s) => s.id === 3)?.reason).toContain('below the cost')
  })
  it('sets category, GST/HSN and status for every product', () => {
    expect(planBulkChange(products, { kind: 'category', categoryId: 9 }).rows).toHaveLength(4)
    expect(planBulkChange(products.slice(0, 1), { kind: 'gst', gstSlab: 5, hsn: ' 0401 ' }).rows[0].set).toEqual({ gstSlab: 5, hsn: '0401' })
    expect(planBulkChange(products.slice(0, 1), { kind: 'active', active: false }).rows[0].set).toEqual({ active: 0 })
  })
  it('describes the change', () => {
    expect(bulkChangeLabel({ kind: 'price', percent: 5 })).toBe('Price +5%')
    expect(bulkChangeLabel({ kind: 'gst', gstSlab: 18 })).toBe('GST set to 18%')
  })
})
