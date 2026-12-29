import { describe, expect, it } from 'vitest'
import { buildSampleReceipt, receiptLookFrom, sampleReceiptData } from '../src/sampleReceipt'
import { buildReceiptDocument } from '../src/receipt'
import { documentToText, layoutDocument } from '../src/layout'

const now = new Date(2026, 11, 19, 10, 0)

describe('sample receipt', () => {
  it('uses the receipt settings and is marked as a sample', () => {
    const data = sampleReceiptData(receiptLookFrom({ storeName: 'Krishna Store', gstNumber: '27AAPFU0939F1ZV', receiptFooter: 'Visit again', receiptLanguage: 'en' }), now)
    expect(data).toMatchObject({ storeName: 'Krishna Store', gstNumber: '27AAPFU0939F1ZV', footer: 'Visit again', language: 'en', title: 'Sample receipt', invoiceNumber: 'SAMPLE', date: '19/12/2026' })
    const text = documentToText(buildReceiptDocument(data)).join('\n')
    expect(text).toContain('Sample receipt')
    expect(text).toContain('No: SAMPLE')
  })

  it('adds up: subtotal + tax + round off = total', () => {
    for (const roundOff of [true, false]) {
      const data = sampleReceiptData(receiptLookFrom({ roundOff }))
      const sum = Number(data.subtotal) + Number(data.tax) + Number(data.roundOff ?? 0)
      expect(sum).toBeCloseTo(Number(data.total), 2)
      expect(Number.isInteger(Number(data.total))).toBe(roundOff)
    }
  })

  it('uses Malayalam names when asked', () => {
    const malayalam = sampleReceiptData(receiptLookFrom({ receiptProductNameMode: 'name_ml' })).items[0]
    expect(malayalam.name).toBe('മട്ട അരി 5 കി.ഗ്രാം')
    expect(malayalam.nameMl).toBeUndefined()
    // The old saved value, from when Malayalam names were kept in the short name.
    expect(sampleReceiptData(receiptLookFrom({ receiptProductNameMode: 'short_name' })).items[0].name).toBe('മട്ട അരി 5 കി.ഗ്രാം')
  })

  it('keeps only known settings, as short text', () => {
    const look = receiptLookFrom({ storeName: 'x'.repeat(500), receiptLanguage: 'fr', logoPath: '/etc/passwd', address: 'a'.repeat(1000), paperWidth: 58 })
    expect(look).not.toHaveProperty('logoPath')
    expect(look.receiptLanguage).toBe('both')
    expect(look.storeName).toHaveLength(120)
    expect(look.address).toHaveLength(300)
    expect(look.paperWidth).toBe(58)
    expect(receiptLookFrom(null).storeName).toBeUndefined()
    expect(receiptLookFrom(null).paperWidth).toBe(80)
  })

  it('shows MRP only where it is above the price, and the saving', () => {
    const data = sampleReceiptData(receiptLookFrom({}))
    expect(data.items.map((item) => item.mrp)).toEqual(['300.00', undefined, '45.00'])
    expect(data.saved).toBe('23.25')
  })
})

describe('sample receipt on paper', () => {
  it('58 mm: quantity and rate under each name; 80 mm: in columns', () => {
    const narrow = documentToText(buildSampleReceipt({ paperWidth: 58, receiptLanguage: 'en' }, now))
    expect(narrow.every((line) => line.length <= 32)).toBe(true)
    expect(narrow).toContain(`   1 bag x 285.00${' '.repeat(9)}285.00`)
    const wide = documentToText(buildSampleReceipt({ receiptLanguage: 'en' }, now))
    expect(wide.every((line) => line.length <= 48)).toBe(true)
    expect(wide.join('\n')).not.toMatch(/ x /)
    expect(wide).toContain(`2  Coconut Oil 1 L${' '.repeat(8)}2 btl  189.50   379.00`)
  })

  it('an English sample needs no rasterizer; the default (both languages) does', () => {
    expect(layoutDocument(buildSampleReceipt({ receiptLanguage: 'en' }, now)).some((item) => item.kind === 'raster')).toBe(false)
    expect(layoutDocument(buildSampleReceipt({}, now)).some((item) => item.kind === 'raster')).toBe(true)
  })

  it('shows a sample bill with ₹100 due and its QR when turned on with a valid UPI ID', () => {
    const data = sampleReceiptData(receiptLookFrom({ receiptUpiQr: true, upiId: 'shop@okaxis', receiptLanguage: 'en' }))
    expect(data.due).toBe('100.00')
    expect(data.upi).toMatchObject({ upiId: 'shop@okaxis', amount: '100.00' })
    const doc = buildReceiptDocument(data)
    expect(documentToText(doc).map((line) => line.trim())).toContain('Scan to pay Rs.100.00 by UPI')
    expect(doc.blocks.some((block) => block.kind === 'qr' && block.data.startsWith('upi://pay?pa=shop%40okaxis'))).toBe(true)
  })

  it('shows no QR when off or when the UPI ID is not valid', () => {
    expect(sampleReceiptData(receiptLookFrom({ receiptUpiQr: false, upiId: 'shop@okaxis' })).upi).toBeUndefined()
    const bad = sampleReceiptData(receiptLookFrom({ receiptUpiQr: true, upiId: '"><script>' }))
    expect(bad.upi).toBeUndefined()
    expect(bad.due).toBe('0.00')
  })

  it('shows a sample coming offer three days ahead when turned on', () => {
    expect(sampleReceiptData(receiptLookFrom({ receiptComingOffers: true }), now).comingSoon).toEqual(['Rice 10% off from 22 Dec'])
    expect(sampleReceiptData(receiptLookFrom({}), now).comingSoon).toBeUndefined()
  })
})
