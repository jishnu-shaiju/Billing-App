import { describe, expect, it } from 'vitest'
import { filterPurchases, parseDraft, purchaseMargin, purchaseSteps } from '../src/purchaseView'

describe('purchaseSteps', () => {
  it('names the first thing that stops Complete', () => {
    expect(purchaseSteps({ hasSupplier: false, items: 0, badLines: 0, paidTooMuch: false }).blocked).toBe('Pick a supplier first.')
    expect(purchaseSteps({ hasSupplier: true, items: 0, badLines: 0, paidTooMuch: false }).blocked).toBe('Add at least one item.')
    expect(purchaseSteps({ hasSupplier: true, items: 2, badLines: 1, paidTooMuch: false }).blocked).toBe('1 item has no quantity.')
    const ok = purchaseSteps({ hasSupplier: true, items: 2, badLines: 0, paidTooMuch: false })
    expect(ok.blocked).toBeNull()
    expect(ok.steps.every((step) => step.done)).toBe(true)
  })
})

describe('purchaseMargin', () => {
  it('works on the selling price before GST', () => {
    // 118 with 18% GST is 100 before GST; cost 90 leaves 10%.
    expect(purchaseMargin(90, 18, 118)).toEqual({ pct: 10, tone: null })
    expect(purchaseMargin(97, 18, 118)?.tone).toBe('warn')
    expect(purchaseMargin(120, 18, 118)?.tone).toBe('bad')
    expect(purchaseMargin(10, 0, 0)).toBeNull()
  })
})

describe('parseDraft', () => {
  it('keeps good lines and drops bad input', () => {
    const draft = parseDraft(JSON.stringify({ supplierId: 3, paymentTerms: 'evil', paidNow: '12.5', lines: [
      { productId: 1, quantity: 2, purchasePrice: 10, expiryDate: '2027-01-01' },
      { productId: -1, quantity: 2, purchasePrice: 10 },
      { productId: 2, quantity: 0, purchasePrice: 10 },
      { productId: 4, quantity: 1, purchasePrice: 5, expiryDate: 'soon' },
    ] }))
    expect(draft?.supplierId).toBe(3)
    expect(draft?.paymentTerms).toBe('cash')
    expect(draft?.paidNow).toBe('12.5')
    expect(draft?.lines.map((line) => line.productId)).toEqual([1, 4])
    expect(draft?.lines[1].expiryDate).toBeUndefined()
    expect(parseDraft('not json')).toBeNull()
    expect(parseDraft(JSON.stringify({ lines: [] }))).toBeNull()
  })
})

describe('filterPurchases', () => {
  const rows = [
    { id: 1, supplierId: 1, supplierName: 'Amul', invoiceNumber: 'PUR-1', purchaseDate: '2026-12-10', createdAt: '2026-12-10T10:00:00' },
    { id: 2, supplierId: 2, supplierName: 'ITC', invoiceNumber: 'PUR-2', supplierBillNo: 'B77', purchaseDate: '2026-11-01', createdAt: '2026-11-01T10:00:00' },
  ]
  const today = new Date(2026, 11, 12)
  it('filters by supplier, period and word', () => {
    expect(filterPurchases(rows, { supplierId: null, range: '7', search: '' }, today).map((r) => r.id)).toEqual([1])
    expect(filterPurchases(rows, { supplierId: 2, range: 'all', search: '' }, today).map((r) => r.id)).toEqual([2])
    expect(filterPurchases(rows, { supplierId: null, range: 'all', search: 'b77' }, today).map((r) => r.id)).toEqual([2])
    expect(filterPurchases(rows, { supplierId: null, range: 'all', search: '' }, today).map((r) => r.id)).toEqual([1, 2])
  })
})
