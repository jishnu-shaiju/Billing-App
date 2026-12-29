import { describe, expect, it } from 'vitest'
import { daysOfStockLeft, duplicateBarcodes, fastSellerIds, stockValueAtCost, isNotSelling, isOddBarcode, marginPercent, marginTone, needsAttention, productIssues, stockFill, stockState, stockText } from '../src/productHealth'

const base = { barcode: '8901234567890', sellingPrice: 20, purchasePrice: 15, mrp: 22, hsn: '0401', active: true, stockQty: 30, lowStockThreshold: 0 }
const codes = (over: Partial<typeof base> & Record<string, unknown>, dup?: Set<string>) => productIssues({ ...base, ...over }, dup).map((issue) => issue.code)

describe('productIssues', () => {
  it('finds nothing on a clean product', () => {
    expect(codes({})).toEqual([])
  })
  it('flags a ₹0 price, and not "below cost" as well', () => {
    expect(codes({ sellingPrice: 0 })).toEqual(['zero-price'])
  })
  it('flags selling below cost and above MRP', () => {
    expect(codes({ sellingPrice: 14 })).toContain('below-cost')
    expect(codes({ sellingPrice: 23 })).toContain('above-mrp')
    expect(codes({ sellingPrice: 22 })).not.toContain('above-mrp')
  })
  it('flags missing, junk and duplicate barcodes but never till one-off items', () => {
    expect(codes({ barcode: '' })).toContain('no-barcode')
    expect(codes({ barcode: 'iiiiiiiiiiii' })).toContain('odd-barcode')
    expect(codes({ barcode: 'sd' })).toContain('odd-barcode')
    expect(codes({ barcode: 'CUSTOM-1' })).toEqual([])
    expect(codes({ barcode: 'abc1' }, new Set(['ABC1']))).toContain('duplicate-barcode')
  })
  it('counts a missing HSN as information only', () => {
    const issues = productIssues({ ...base, hsn: '' })
    expect(issues.map((issue) => issue.code)).toEqual(['no-hsn'])
    expect(needsAttention(issues)).toBe(false)
    expect(needsAttention(productIssues({ ...base, sellingPrice: 0 }))).toBe(true)
  })
})

describe('barcode checks', () => {
  it('spots typing mistakes', () => {
    expect(isOddBarcode('0000')).toBe(true)
    expect(isOddBarcode('122')).toBe(true)
    expect(isOddBarcode('BC1WTKVTA0')).toBe(false)
    expect(isOddBarcode('')).toBe(false)
  })
  it('finds barcodes used twice, ignoring case and spaces', () => {
    expect(Array.from(duplicateBarcodes([{ barcode: 'ab12' }, { barcode: ' AB12 ' }, { barcode: 'x999' }, { barcode: '' }, { barcode: '' }]))).toEqual(['AB12'])
  })
})

describe('margin', () => {
  it('is profit as a share of the selling price', () => {
    expect(marginPercent(20, 15)).toBe(25)
    expect(marginPercent(48, 40)).toBe(16.7)
    expect(marginPercent(0, 10)).toBeNull()
    expect(marginPercent(10, 0)).toBeNull()
  })
  it('has colour bands', () => {
    expect(marginTone(-2)).toBe('bad')
    expect(marginTone(5)).toBe('low')
    expect(marginTone(12)).toBe('ok')
    expect(marginTone(null)).toBe('none')
  })
})

describe('stock', () => {
  it('uses the product level, else the shop level', () => {
    expect(stockState({ ...base, stockQty: 0 }, 5)).toBe('out')
    expect(stockState({ ...base, stockQty: 5 }, 5)).toBe('low')
    expect(stockState({ ...base, stockQty: 6 }, 5)).toBe('ok')
    expect(stockState({ ...base, stockQty: 8, lowStockThreshold: 10 }, 5)).toBe('low')
    expect(stockState({ ...base, active: false }, 5)).toBe('inactive')
  })
  it('fills the bar and writes the quantity with its unit', () => {
    expect(stockFill({ ...base, stockQty: 0 }, 5)).toBe(0)
    expect(stockFill({ ...base, stockQty: 10 }, 5)).toBe(50)
    expect(stockFill({ ...base, stockQty: 100 }, 5)).toBe(100)
    expect(stockText(18.4, 'Kg')).toBe('18.4 Kg')
    expect(stockText(1.2345, 'Kg')).toBe('1.235 Kg')
  })
})

describe('selling rate', () => {
  it('works out days of stock left', () => {
    expect(daysOfStockLeft(30, 60, 30)).toBe(15)
    expect(daysOfStockLeft(5, 0, 30)).toBeNull()
    expect(daysOfStockLeft(0, 10, 30)).toBeNull()
  })
  it('finds stock that is not selling', () => {
    const today = new Date(2026, 11, 6)
    const product = { active: true, stockQty: 4, createdAt: '2026-01-01 10:00:00' }
    expect(isNotSelling(product, '2026-09-01', 60, today)).toBe(true)
    expect(isNotSelling(product, '2026-11-30', 60, today)).toBe(false)
    expect(isNotSelling(product, null, 60, today)).toBe(true)
    expect(isNotSelling({ ...product, createdAt: '2026-12-01' }, null, 60, today)).toBe(false)
    expect(isNotSelling({ ...product, stockQty: 0 }, null, 60, today)).toBe(false)
    expect(isNotSelling({ ...product, active: false }, null, 60, today)).toBe(false)
  })
})

describe('slow and fast movers', () => {
  it('values stock at cost', () => {
    expect(stockValueAtCost({ stockQty: 12, purchasePrice: 10.5 })).toBe(126)
    expect(stockValueAtCost({ stockQty: -3, purchasePrice: 10 })).toBe(0)
    expect(stockValueAtCost({ stockQty: 3, purchasePrice: null })).toBe(0)
  })
  it('picks the best sellers that sold', () => {
    const stats = [{ productId: 1, quantity: 5 }, { productId: 2, quantity: 50 }, { productId: 3, quantity: 0 }, { productId: 4, quantity: 20 }]
    expect(Array.from(fastSellerIds(stats, 2))).toEqual([2, 4])
    expect(fastSellerIds(stats).has(3)).toBe(false)
  })
})
