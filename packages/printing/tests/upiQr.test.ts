import { describe, expect, it } from 'vitest'
import { billUpiAmount, receiptUpiQr } from '../src/upiQr'
import { qrMatrix } from '../src/raster'

describe('UPI QR on bills', () => {
  it('asks for the money due, else what was paid by UPI; none for cash or card', () => {
    expect(billUpiAmount({ due: 20, paymentMethod: 'upi', total: 100, amountReceived: 80 })).toBe(20)
    expect(billUpiAmount({ due: 0, paymentMethod: 'upi', total: 4, amountReceived: 4 })).toBe(4)
    expect(billUpiAmount({ due: 0, paymentMethod: 'cash', total: 4, amountReceived: 10 })).toBe(0)
    expect(billUpiAmount({ due: 0, paymentMethod: 'card', total: 4 })).toBe(0)
    expect(billUpiAmount({ due: 0, paymentMethod: 'split', total: 300, payments: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 200 }] })).toBe(200)
    expect(billUpiAmount({ due: 0, paymentMethod: 'split', total: 300, payments: null })).toBe(0)
    expect(billUpiAmount({ due: 0, paymentMethod: 'cash', total: 300, payments: [{ method: 'cash', amount: 300 }] })).toBe(0)
  })

  it('never asks for more than the bill when UPI overpaid', () => {
    expect(billUpiAmount({ due: 0, paymentMethod: 'upi', total: 100, amountReceived: 150 })).toBe(100)
  })

  it('makes the pay link with the amount and the bill number as the note', () => {
    const upi = receiptUpiQr('shop@upi', 'Shop', 4, 'INV-1')
    expect(upi).toEqual({ upiId: 'shop@upi', amount: '4.00', link: 'upi://pay?pa=shop%40upi&pn=Shop&am=4.00&cu=INR&tn=INV-1' })
    expect(receiptUpiQr('shop@upi', '', 4, 'INV-1').link).toContain('pn=shop%40upi')
    expect(qrMatrix(upi.link).size).toBeGreaterThan(20)
    // The link is plain ASCII, so the printer's own QR command can take it too.
    expect(upi.link).toMatch(/^[\x20-\x7e]+$/)
  })
})
