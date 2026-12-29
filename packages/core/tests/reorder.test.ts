import { describe, expect, it } from 'vitest'
import { orderEstimate, purchaseOrderText, reorderReason, suggestOrderQty } from '../src/reorder'

describe('reorder', () => {
  it('says why a product needs ordering', () => {
    expect(reorderReason({ stockQty: 0, sold30: 0, lowLevel: 5 })).toBe('out')
    expect(reorderReason({ stockQty: 4, sold30: 0, lowLevel: 5 })).toBe('low')
    expect(reorderReason({ stockQty: 20, sold30: 120, lowLevel: 5 })).toBe('running-out')
    expect(reorderReason({ stockQty: 40, sold30: 30, lowLevel: 5 })).toBeNull()
    expect(reorderReason({ stockQty: 40, sold30: 30, lowLevel: 5, shelfFlagged: true })).toBe('flagged')
  })
  it('suggests two weeks of sales, at least twice the low level', () => {
    expect(suggestOrderQty({ stockQty: 4, sold30: 60, lowLevel: 5 })).toBe(24)
    expect(suggestOrderQty({ stockQty: 0, sold30: 0, lowLevel: 5 })).toBe(10)
    expect(suggestOrderQty({ stockQty: 40, sold30: 30, lowLevel: 5, shelfFlagged: true })).toBe(1)
    expect(suggestOrderQty({ stockQty: 40, sold30: 30, lowLevel: 5 })).toBe(0)
  })
  it('writes the order for WhatsApp', () => {
    const lines = [{ name: 'Milk 500ml', quantity: 24, unit: 'Nos', lastCost: 26 }, { name: 'Curd', quantity: 6, unit: 'Nos', lastCost: null }]
    const text = purchaseOrderText({ name: 'Asha Stores', phone: '0484 2345678' }, 'DairyPure', lines, '06/12/2026')
    expect(text).toContain('*Order from Asha Stores*')
    expect(text).toContain('1. Milk 500ml — *24 Nos*')
    expect(text).toContain('2 items.')
    expect(orderEstimate(lines)).toBe(624)
  })
})
