import { describe, expect, it } from 'vitest'
import { saleExpiryNote, saleExpiryWindow, soonestPerProduct, type SaleExpiryAlert } from '../src/saleExpiry'

const alert = (over: Partial<SaleExpiryAlert>): SaleExpiryAlert => ({ productId: 1, expiryDate: '2026-12-10', daysLeft: 4, quantityLeft: 6, unit: 'Nos', batchNo: '', ...over })

describe('saleExpiryWindow', () => {
  it('is the shop alert window, at most a week', () => {
    expect(saleExpiryWindow(30)).toBe(7)
    expect(saleExpiryWindow(3)).toBe(3)
    expect(saleExpiryWindow(0)).toBe(0)
    expect(saleExpiryWindow(undefined)).toBe(7)
  })
})

describe('soonestPerProduct', () => {
  it('keeps the soonest batch of each product', () => {
    const rows = [alert({ expiryDate: '2026-12-10' }), alert({ expiryDate: '2026-12-01', daysLeft: -5 }), alert({ productId: 2, expiryDate: '2026-12-08' })]
    expect(soonestPerProduct(rows).map((row) => [row.productId, row.expiryDate])).toEqual([[1, '2026-12-01'], [2, '2026-12-08']])
  })
})

describe('saleExpiryNote', () => {
  it('expired stock says check the pack', () => {
    expect(saleExpiryNote(alert({ daysLeft: -2, expiryDate: '2026-12-04', batchNo: 'B7' }))).toMatchObject({ tone: 'expired', text: expect.stringMatching(/^Expired stock: 6 Nos \(batch B7\) expired .*Check the date/) })
  })
  it('today, and in some days', () => {
    expect(saleExpiryNote(alert({ daysLeft: 0 }))?.text).toMatch(/^Expires today/)
    expect(saleExpiryNote(alert({ daysLeft: 1 }))?.text).toMatch(/^Expires in 1 day \(/)
    expect(saleExpiryNote(alert({ daysLeft: 4 }))).toMatchObject({ tone: 'soon', text: expect.stringMatching(/^Expires in 4 days/) })
  })
  it('nothing when there is no alert', () => {
    expect(saleExpiryNote(undefined)).toBeNull()
  })
})
