import { describe, expect, it } from 'vitest'
import { summarizeWastage, wasteKind, wasteNote, type WasteRow } from '../src/wastage'

describe('wasteKind', () => {
  it('reads the reasons typed in Adjust', () => {
    expect(wasteKind('remove', 'Damaged: 3 packets torn', -3)).toBe('damaged')
    expect(wasteKind('remove', 'Damaged', -1)).toBe('damaged')
    expect(wasteKind('remove', 'Expired', -2)).toBe('expired')
    expect(wasteKind('remove', 'Lost or stolen: shelf 4', -1)).toBe('lost')
    expect(wasteKind('remove', 'Used in the shop', -1)).toBe('used')
    expect(wasteKind('remove', 'Other: sample given', -1)).toBe('other')
    expect(wasteKind('remove', null, -1)).toBe('other')
  })

  it('counts damaged returns, delivery write-offs and count shortfalls', () => {
    expect(wasteKind('remove', 'Damaged return:CN-2627-0004', -1)).toBe('return')
    expect(wasteKind('remove', 'Damaged:CN-2627-0005', -1)).toBe('return')
    expect(wasteKind('remove', 'Poor quality:CN-2627-0006', -2)).toBe('return')
    expect(wasteKind('correction', 'Stock page: counted 8 (was 10)', -2)).toBe('count')
  })

  it('leaves out sales, repacks, purchase changes, stock added and counts that found more', () => {
    expect(wasteKind('remove', 'Sale:12', -1)).toBeNull()
    expect(wasteKind('remove', 'Repack:3 into Rice 1 Kg', -50)).toBeNull()
    expect(wasteKind('remove', 'RepackUndo:3', -49)).toBeNull()
    expect(wasteKind('correction', 'PurchaseDelete:4', -5)).toBeNull()
    expect(wasteKind('correction', 'Stock page: counted 12 (was 10)', 2)).toBeNull()
    expect(wasteKind('add', 'Found during count', 2)).toBeNull()
    expect(wasteKind('remove', 'Damaged', 0)).toBeNull()
  })
})

describe('wasteNote', () => {
  it('gives the part after the reason', () => {
    expect(wasteNote('damaged', 'Damaged: 3 packets torn')).toBe('3 packets torn')
    expect(wasteNote('expired', 'Expired')).toBe('')
    expect(wasteNote('count', 'Stock page: counted 8 (was 10)')).toBe('counted 8 (was 10)')
    expect(wasteNote('return', 'Damaged return:CN-2627-0004')).toBe('CN-2627-0004')
  })
})

const row = (over: Partial<WasteRow>): WasteRow => ({ id: 1, at: '', day: '2026-12-19', productId: 1, productName: 'Milk', categoryName: 'Dairy', unit: 'Nos', quantity: 1, kind: 'expired', note: '', value: 25, by: null, ...over })

describe('summarizeWastage', () => {
  const rows = [
    row({ id: 1, value: 50, quantity: 2 }),
    row({ id: 2, value: 25, quantity: 1 }),
    row({ id: 3, productId: 2, productName: 'Eggs', kind: 'damaged', value: 60, quantity: 10 }),
    row({ id: 4, productId: 3, productName: 'Bag', kind: 'used', value: 0, quantity: 4 }),
  ]

  it('totals the loss, by reason and by product, biggest first', () => {
    const summary = summarizeWastage(rows, 13_500)
    expect(summary.value).toBe(135)
    expect(summary.entries).toBe(4)
    expect(summary.percentOfSales).toBe(1)
    expect(summary.byKind.map((item) => [item.kind, item.value, item.entries])).toEqual([['expired', 75, 2], ['damaged', 60, 1], ['used', 0, 1]])
    expect(summary.topProducts.map((item) => [item.productName, item.quantity, item.value])).toEqual([['Milk', 3, 75], ['Eggs', 10, 60], ['Bag', 4, 0]])
    expect(summary.noCost).toBe(1)
  })

  it('has no share of sales without sales, and is empty without rows', () => {
    expect(summarizeWastage(rows, 0).percentOfSales).toBeNull()
    expect(summarizeWastage([], 500)).toMatchObject({ value: 0, entries: 0, percentOfSales: 0, byKind: [], topProducts: [], noCost: 0 })
    expect(summarizeWastage(rows, 100, 2).topProducts).toHaveLength(2)
  })
})
