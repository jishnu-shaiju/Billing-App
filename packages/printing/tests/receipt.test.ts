import { describe, expect, it } from 'vitest'
import { documentToText, layoutDocument, type PrintDocument } from '../src/layout'
import {
  buildReceipt, buildReceiptDocument, formatMrp, formatQtyWithUnit, formatQuantityValue, formatReceiptDate, formatRoundOff,
  RECEIPT_LABELS, receiptDataFrom, receiptLabel, type ReceiptBill, type ReceiptData, type ReceiptShop,
} from '../src/receipt'
import { paperColumns } from '../src/paper'
import { encodeDocument } from '../src/encode'
import { packBits } from '../src/raster'

const MALAYALAM = /[\u0D00-\u0D7F]/
const text = (doc: PrintDocument) => documentToText(doc)
const joined = (doc: PrintDocument) => text(doc).join('\n')
/** Every printer-text line of the document (lines that are drawn as images are not counted in characters). */
const textLines = (doc: PrintDocument) => layoutDocument(doc).flatMap((item) => (item.kind === 'text' ? [item] : []))
const rasterTexts = (doc: PrintDocument) => layoutDocument(doc).flatMap((item) => (item.kind === 'raster' ? [item.line.cells.map((cell) => cell.text).join(' | ')] : []))

const data: ReceiptData = {
  storeName: 'KRISHNA STORE',
  phone: '8593961438',
  invoiceNumber: 'INV-2627-00009',
  date: '30/11/2026',
  customer: 'Sunil Kumar',
  customerPhone: '9820001111',
  items: [
    { name: 'cake', qty: '1 Nos', rate: '60.00', total: '60.00' },
    { name: 'mulak', qty: '1 Nos', rate: '110.00', total: '110.00' },
    { name: 'basmati rice premium long grain', qty: '2.5 kg', rate: '120.00', total: '300.00' },
  ],
  itemCount: 3,
  totalQty: '4.5',
  subtotal: '470.00',
  tax: '0.00',
  total: '470.00',
  received: '470.00',
  due: '0.00',
  language: 'en',
}

const everything: ReceiptData = {
  ...data,
  address: '12 Market Road, Near Temple, Thrissur, Kerala 680001',
  gstNumber: '32ABCDE1234F1Z9',
  title: 'Tax Invoice',
  buyer: { gstin: '33AAACB1234C1ZM', address: 'Anna Salai, Chennai', placeOfSupply: 'Tamil Nadu (33)' },
  items: [
    { name: 'Biscuit with a very long product name that goes on and on', nameMl: 'ബിസ്കറ്റ്', qty: '2 Nos', rate: '55.00', total: '110.00', mrp: '60.00', hsn: '1905', offer: 'Buy 2 get 1 with a long offer name -30.00' },
    { name: 'Rice', qty: '12.345 kg', rate: '12345.00', total: '152400.03' },
  ],
  tax: '123.45',
  roundOff: '-0.40',
  saved: '1234.00',
  savingsParts: [{ kind: 'mrp', amount: '10.00' }, { kind: 'offer', name: 'A long offer name for the festival season', amount: '30.00' }, { kind: 'discount', amount: '5.00' }, { kind: 'points', amount: '20.00' }],
  billOffer: { name: 'Spend 500 get 50 off this month only', amount: '50.00' },
  loyalty: { redeemed: 20, value: '20.00', earned: 3, balance: 33 },
  gstSummary: [{ rate: '5%', taxable: '22.86', cgst: '0.57', sgst: '0.57' }, { rate: '18%', taxable: '123456.75', cgst: '11111.13', sgst: '11111.12' }],
  payments: [{ method: 'Cash', amount: '400.00' }, { method: 'UPI', amount: '70.00' }],
  cashGiven: '500.00',
  change: '100.00',
  upiRef: 'pay_AbCdEf1234567890XYZ',
  footer: 'Goods once sold are not taken back. Thank you, visit again soon!',
  comingSoon: ['Rice 10% off from 22 Dec for all card holders and walk-ins'],
  upi: { upiId: 'shop@okaxis', amount: '100.00', link: 'upi://pay?pa=shop%40okaxis&pn=Shop&am=100.00&cu=INR&tn=INV-1' },
}

describe('receipt layout, 80 mm', () => {
  const doc = buildReceiptDocument(data)
  const lines = text(doc)

  it('every line fits the 48-column paper width', () => {
    expect(doc.paperWidth).toBe(80)
    expect(Math.max(...lines.filter((line) => !line.startsWith('[QR')).map((line) => line.length))).toBeLessThanOrEqual(48)
  })

  it('is all printer text when nothing is Malayalam', () => {
    expect(layoutDocument(doc).some((item) => item.kind === 'raster')).toBe(false)
  })

  it('has the shop name large and bold in the centre, then phone', () => {
    expect(layoutDocument(doc)[0]).toEqual({ kind: 'text', text: 'KRISHNA STORE', align: 'center', bold: true, size: 'double' })
    expect(layoutDocument(doc)[1]).toEqual({ kind: 'text', text: 'Phone: 8593961438', align: 'center', bold: false, size: 'normal' })
  })

  it('a shop name too long for double width is printed tall instead, and still fits', () => {
    const long = buildReceiptDocument({ ...data, storeName: 'Sree Krishna Super Market and Stores' })
    expect(layoutDocument(long)[0]).toEqual({ kind: 'text', text: 'Sree Krishna Super Market and Stores', align: 'center', bold: true, size: 'tall' })
  })

  it('shows the Invoice title, then the number with the date on the same line', () => {
    expect(textLines(doc)).toContainEqual({ kind: 'text', text: 'Invoice', align: 'center', bold: true, size: 'normal' })
    expect(lines).toContain(`No: INV-2627-00009${' '.repeat(48 - 18 - 10)}30/11/2026`)
  })

  it('shows the customer (Bill To, bold) and mobile', () => {
    expect(textLines(doc)).toContainEqual({ kind: 'text', text: 'Bill To: Sunil Kumar', align: 'left', bold: true, size: 'normal' })
    expect(lines).toContain('Mo: 9820001111')
  })

  it('prints a numbered # / Item / Qty / Rate / Amt table with right-aligned numbers', () => {
    const header = textLines(doc).find((line) => line.text.startsWith('#'))!
    expect(header.bold).toBe(true)
    expect(header.text).toBe(`#  Item${' '.repeat(21)}Qty    Rate      Amt`)
    for (const [no, name, qty, rate, total] of [['1', 'cake', '1 Nos', '60.00', '60.00'], ['2', 'mulak', '1 Nos', '110.00', '110.00']]) {
      const line = lines.find((entry) => entry.startsWith(`${no}  ${name}`))!
      expect(line).toHaveLength(48)
      expect(line.slice(3, 23).trimEnd()).toBe(name)
      expect(line.slice(23, 31)).toBe(qty.padStart(8))
      expect(line.slice(31, 39)).toBe(rate.padStart(8))
      expect(line.slice(39)).toBe(total.padStart(9))
    }
  })

  it('wraps long item names inside the Item column', () => {
    const index = lines.findIndex((line) => line.startsWith('3  basmati'))
    // The Item column is 20 wide; names wrap at 19 to keep a space before Qty.
    expect(lines[index]).toBe('3  basmati rice          2.5 kg  120.00   300.00')
    expect(lines[index + 1]).toBe('   premium long grain')
  })

  it('shows the item count and total quantity, bold', () => {
    expect(textLines(doc)).toContainEqual({ kind: 'text', text: `Items: 3${' '.repeat(48 - 8 - 14)}Total qty: 4.5`, align: 'left', bold: true, size: 'normal' })
  })

  it('has totals, received, due and the thank-you line in order; the total is tall and bold with "Rs."', () => {
    const order = ['Subtotal', 'Total ', 'Received', 'Due', 'Thank you'].map((label) => lines.findIndex((line) => line.trim().startsWith(label)))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(textLines(doc)).toContainEqual({ kind: 'text', text: `Total${' '.repeat(34)}Rs.470.00`, align: 'left', bold: true, size: 'tall' })
    expect(textLines(doc)).toContainEqual({ kind: 'text', text: `Due${' '.repeat(41)}0.00`, align: 'left', bold: true, size: 'normal' })
  })

  it('hides the tax line when there is no tax', () => {
    expect(lines.some((line) => line.startsWith('Tax'))).toBe(false)
    expect(joined(buildReceiptDocument({ ...data, tax: '8.57' }))).toMatch(/^Tax\s+8\.57$/m)
  })

  it('puts the footer before received/due and ends with a cut', () => {
    const withFooter = text(buildReceiptDocument({ ...data, footer: 'Visit again' }))
    expect(withFooter.findIndex((line) => line.trim() === 'Visit again')).toBeLessThan(withFooter.findIndex((line) => line.startsWith('Received')))
    expect(doc.blocks[doc.blocks.length - 1]).toEqual({ kind: 'cut' })
  })

  it('leaves out lines with nothing to show', () => {
    const all = joined(doc)
    for (const absent of ['Round off', 'You saved', 'MRP', 'HSN', 'GST%', 'GSTIN', 'Points', 'UPI', 'Coming soon', 'Offer', 'Place of supply', 'Cash given', 'Change', 'Counter', 'Delivery']) expect(all).not.toContain(absent)
  })
})

describe('receipt layout, 58 mm', () => {
  const doc = buildReceiptDocument({ ...data, paperWidth: 58 })
  const lines = text(doc)

  it('every line fits the 32-column paper width', () => {
    expect(doc.paperWidth).toBe(58)
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(32)
  })

  it('puts the name on one line and quantity x rate with the amount under it', () => {
    expect(lines).toContain(`#  Item${' '.repeat(22)}Amt`)
    const index = lines.indexOf('1  cake')
    expect(index).toBeGreaterThan(0)
    expect(lines[index + 1]).toBe(`   1 Nos x 60.00${' '.repeat(11)}60.00`)
    const rice = lines.indexOf('3  basmati rice premium long')
    expect(lines.slice(rice, rice + 3)).toEqual(['3  basmati rice premium long', '   grain', `   2.5 kg x 120.00${' '.repeat(8)}300.00`])
  })

  it('the wide layout has no "x" line', () => {
    expect(joined(buildReceiptDocument(data))).not.toMatch(/ x /)
  })
})

describe('a bill with everything on it never runs past the paper', () => {
  for (const paperWidth of [80, 58] as const) {
    for (const language of ['en', 'both', 'ml'] as const) {
      it(`${paperWidth} mm, ${language}`, () => {
        const doc = buildReceiptDocument({ ...everything, paperWidth, language })
        const columns = paperColumns(paperWidth)
        const items = layoutDocument(doc)
        for (const item of items) {
          if (item.kind === 'text') {
            expect(item.text.length * (item.size === 'wide' || item.size === 'double' ? 2 : 1)).toBeLessThanOrEqual(columns)
            expect(item.text).toMatch(/^[\x20-\x7e]*$/)
          }
          if (item.kind === 'raster') for (const cell of item.line.cells) expect(cell.x + cell.width).toBeLessThanOrEqual(columns * 12)
        }
        // English receipts need no rasterizer at all; the others do.
        expect(items.some((item) => item.kind === 'raster')).toBe(language !== 'en')
      })
    }
  }

  it('prints every section', () => {
    const all = joined(buildReceiptDocument(everything))
    for (const part of [
      'KRISHNA STORE', '12 Market Road', 'Phone: 8593961438', 'GSTIN: 32ABCDE1234F1Z9', 'Tax Invoice', 'No: INV-2627-00009', '30/11/2026',
      'Bill To: Sunil Kumar', 'Mo: 9820001111', 'Anna Salai, Chennai', 'GSTIN: 33AAACB1234C1ZM', 'Place of supply: Tamil Nadu (33)',
      'HSN 1905 - MRP 60.00', 'Offer: Buy 2 get 1', 'Items: 3', 'Subtotal', 'Tax', 'Offer: Spend 500', 'Points used (20)', 'Round off', 'Rs.470.00',
      'You saved', 'Below MRP', 'Discount', 'Points', 'GST%', 'CGST', 'SGST', 'Goods once sold', 'Received', 'Cash', 'UPI', 'Cash given', 'Change', 'Due',
      'UPI ref', 'pay_AbCdEf1234567890XYZ', 'Points earned', 'Points balance', 'Scan to pay Rs.100.00 by UPI', '[QR upi://pay?', 'shop@okaxis', 'Coming soon', 'Rice 10% off', 'Thank you for shopping!',
    ]) expect(all).toContain(part)
  })
})

describe('large numbers', () => {
  it('a quantity, rate or amount wider than its column is printed whole, never cut', () => {
    for (const paperWidth of [80, 58] as const) {
      const lines = text(buildReceiptDocument({ ...data, paperWidth, items: [{ name: 'Rice', qty: '12.345 kg', rate: '12345.00', total: '1524000.03' }] }))
      const all = lines.join('\n')
      expect(all).toMatch(/(^|\s)12\.345 kg(\s|$)/)
      expect(all).toMatch(/(^|\s)12345\.00(\s|$)/)
      expect(all).toMatch(/(^|\s)1524000\.03(\s|$)/)
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(paperColumns(paperWidth))
    }
  })
})

describe('round-off, MRP, "You saved" and payments', () => {
  const full: ReceiptData = {
    ...data,
    items: [{ name: 'Biscuit', qty: '2 Nos', rate: '55.00', total: '110.00', mrp: '60.00' }],
    roundOff: '-0.40',
    saved: '10.00',
    payments: [{ method: 'Cash', amount: '60.00' }, { method: 'UPI', amount: '50.00' }],
  }
  const all = joined(buildReceiptDocument(full))

  it('prints MRP under the item, the round off, the saving (bold) and each payment under Received', () => {
    expect(all).toMatch(/^1 {2}Biscuit\s+2 Nos\s+55\.00\s+110\.00\n {3}MRP 60\.00$/m)
    expect(all).toMatch(/^Round off\s+-0\.40$/m)
    expect(textLines(buildReceiptDocument(full))).toContainEqual({ kind: 'text', text: `You saved${' '.repeat(31)}Rs.10.00`, align: 'left', bold: true, size: 'normal' })
    expect(all).toMatch(/^Received\s+470\.00\n {2}Cash\s+60\.00\n {2}UPI\s+50\.00\nDue\s+0\.00$/m)
  })

  it('lists what the saving is made of, indented', () => {
    const parts = joined(buildReceiptDocument({ ...full, savingsParts: [{ kind: 'mrp', amount: '6.00' }, { kind: 'offer', name: 'Rice fest', amount: '4.00' }] }))
    expect(parts).toMatch(/^You saved\s+Rs\.10\.00\n {2}Below MRP\s+6\.00\n {2}Offer: Rice fest\s+4\.00$/m)
  })

  it('prints cash given and change', () => {
    expect(joined(buildReceiptDocument({ ...data, cashGiven: '500.00', change: '30.00' }))).toMatch(/^Received\s+470\.00\n {2}Cash given\s+500\.00\n {2}Change\s+30\.00\nDue/m)
  })

  it('prints the UPI payment reference only when the bill has one', () => {
    expect(joined(buildReceiptDocument({ ...data, upiRef: 'pay_AbCdEf123456' }))).toMatch(/^ {2}UPI ref\s+pay_AbCdEf123456$/m)
    expect(joined(buildReceiptDocument(data))).not.toMatch(/UPI ref/)
  })
})

describe('GST summary, HSN, IGST', () => {
  it('lists each rate with CGST and SGST', () => {
    const lines = text(buildReceiptDocument({ ...data, gstSummary: [{ rate: '5%', taxable: '22.86', cgst: '0.57', sgst: '0.57' }, { rate: '18%', taxable: '1234.75', cgst: '111.13', sgst: '111.12' }] }))
    expect(lines.some((line) => /^GST%\s+Taxable\s+CGST\s+SGST$/.test(line))).toBe(true)
    expect(lines.some((line) => /^18%\s+1234\.75\s+111\.13\s+111\.12$/.test(line))).toBe(true)
    expect(lines.find((line) => line.startsWith('18%'))).toHaveLength(48)
  })

  it('fits the 58 mm paper too', () => {
    const lines = text(buildReceiptDocument({ ...data, paperWidth: 58, gstSummary: [{ rate: '18%', taxable: '1234.75', cgst: '111.13', sgst: '111.12' }] }))
    expect(lines).toContain('GST%     Taxable    CGST    SGST')
    expect(lines).toContain('18%      1234.75  111.13  111.12')
  })

  it('prints one IGST column for a bill to another state', () => {
    const lines = text(buildReceiptDocument({ ...data, gstSummary: [{ rate: '18%', taxable: '1234.75', cgst: '', sgst: '', igst: '222.25' }] }))
    expect(lines.some((line) => /^GST%\s+Taxable\s+IGST$/.test(line))).toBe(true)
    expect(lines.some((line) => /^18%\s+1234\.75\s+222\.25$/.test(line))).toBe(true)
    expect(lines.some((line) => /CGST|SGST/.test(line))).toBe(false)
  })

  it('prints HSN and MRP together under the item', () => {
    expect(joined(buildReceiptDocument({ ...data, items: [{ name: 'Biscuit', qty: '2 Nos', rate: '55.00', total: '110.00', hsn: '1905', mrp: '60.00' }] }))).toContain('   HSN 1905 - MRP 60.00')
  })
})

describe('title, credit note, Tax Invoice, held bill', () => {
  it('uses a given title; "Invoice" by default', () => {
    expect(text(buildReceiptDocument({ ...data, title: 'Held Bill' })).map((line) => line.trim())).toContain('Held Bill')
    expect(text(buildReceiptDocument({ ...data, title: 'Held Bill' })).map((line) => line.trim())).not.toContain('Invoice')
    expect(text(buildReceiptDocument({ ...data, title: 'Estimate', language: 'both' })).map((line) => line.trim())).toContain('Estimate')
  })

  it('a credit note has its own title, the invoice it is against, and refund lines instead of received/due', () => {
    const note: ReceiptData = {
      ...data,
      invoiceNumber: 'CN-2627-00001',
      creditNote: { against: 'INV-2627-00009', refundLines: [{ label: 'Adjusted against due', labelMl: 'കുടിശ്ശികയിൽ കുറച്ചത്', amount: '20.00' }, { label: 'Refund (UPI)', labelMl: 'തിരികെ നൽകിയത്', amount: '40.00' }] },
      upi: everything.upi,
      comingSoon: ['Rice 10% off'],
    }
    const all = joined(buildReceiptDocument(note))
    expect(all).toMatch(/^\s+Credit Note$/m)
    expect(all).toContain('No: CN-2627-00001')
    expect(all).toContain('Against invoice: INV-2627-00009')
    expect(all).toMatch(/^Adjusted against due\s+20\.00\nRefund \(UPI\)\s+40\.00$/m)
    expect(all).not.toContain('Received')
    expect(all).not.toContain('Due ')
    // No pay QR and no offers on a credit note.
    expect(all).not.toContain('[QR')
    expect(all).not.toContain('Coming soon')
    expect(joined(buildReceiptDocument({ ...note, language: 'both' }))).toContain('Credit Note / ക്രെഡിറ്റ് നോട്ട്')
    expect(joined(buildReceiptDocument({ ...note, language: 'ml' }))).toContain('തിരികെ നൽകിയത്')
  })

  it('a Tax Invoice shows the buyer GSTIN (bold), address and place of supply', () => {
    const doc = buildReceiptDocument({ ...data, gstNumber: '32ABCDE1234F1Z9', title: 'Tax Invoice', buyer: { gstin: '33AAACB1234C1ZM', address: 'Anna Salai, Chennai', placeOfSupply: 'Tamil Nadu (33)' } })
    expect(textLines(doc)).toContainEqual({ kind: 'text', text: 'GSTIN: 33AAACB1234C1ZM', align: 'left', bold: true, size: 'normal' })
    expect(text(doc)).toContain('Place of supply: Tamil Nadu (33)')
    expect(text(doc)).toContain('Anna Salai, Chennai')
    expect(joined(buildReceiptDocument(data))).not.toContain('Place of supply')
  })
})

describe('offers, loyalty, UPI QR, coming offers', () => {
  it('prints the offer under its item (bold) and the points lines', () => {
    const doc = buildReceiptDocument({ ...data, items: [{ ...data.items[0], offer: 'Buy 2 get 1 -30.00' }], loyalty: { redeemed: 20, value: '20.00', earned: 3, balance: 33 } })
    expect(textLines(doc)).toContainEqual({ kind: 'text', text: '   Offer: Buy 2 get 1 -30.00', align: 'left', bold: true, size: 'normal' })
    expect(joined(doc)).toMatch(/^Points used \(20\)\s+-20\.00$/m)
    expect(joined(doc)).toMatch(/^Points earned\s+\+3\nPoints balance\s+33$/m)
  })

  it('prints the pay QR with its heading and the UPI ID', () => {
    const doc = buildReceiptDocument({ ...data, upi: everything.upi })
    const lines = text(doc).map((line) => line.trim())
    const at = lines.indexOf('Scan to pay Rs.100.00 by UPI')
    expect(lines.slice(at, at + 3)).toEqual(['Scan to pay Rs.100.00 by UPI', `[QR ${everything.upi!.link}]`, 'shop@okaxis'])
    expect(doc.blocks).toContainEqual({ kind: 'qr', data: everything.upi!.link })
  })

  it('prints offers that are coming soon', () => {
    const lines = text(buildReceiptDocument({ ...data, comingSoon: ['Rice 10% off from 22 Dec'] })).map((line) => line.trim())
    expect(lines.slice(lines.indexOf('Coming soon'), lines.indexOf('Coming soon') + 2)).toEqual(['Coming soon', 'Rice 10% off from 22 Dec'])
  })

  it('prints the logo above the shop name when given one', () => {
    const logo = packBits(16, 2, () => true)
    expect(buildReceiptDocument({ ...data, logo }).blocks.slice(0, 2)).toEqual([{ kind: 'image', image: logo, align: 'center' }, expect.objectContaining({ kind: 'text', text: 'KRISHNA STORE' })])
  })
})

describe('receipt language (English, Malayalam, both)', () => {
  const bilingual: ReceiptData = {
    ...data,
    items: [
      { name: 'Chilli', nameMl: 'മുളക്', qty: '0.5 kg', rate: '240.00', total: '120.00', mrp: '250.00' },
      { name: 'cake', qty: '1 Nos', rate: '60.00', total: '60.00' },
    ],
  }

  it('labels: English, Malayalam, or English / Malayalam', () => {
    expect(receiptLabel('total', 'en')).toBe('Total')
    expect(receiptLabel('total', 'ml')).toBe('ആകെ')
    expect(receiptLabel('total', 'both')).toBe('Total / ആകെ')
    for (const [en, ml] of Object.values(RECEIPT_LABELS)) {
      expect(en).toMatch(/^[\x20-\x7e]+$/)
      expect(ml).toMatch(MALAYALAM)
    }
  })

  it('English: no Malayalam anywhere, even when products have Malayalam names', () => {
    const doc = buildReceiptDocument({ ...bilingual, language: 'en' })
    expect(joined(doc)).not.toMatch(MALAYALAM)
    expect(rasterTexts(doc)).toEqual([])
  })

  it('both: English label with Malayalam, and the Malayalam name under the English one', () => {
    const doc = buildReceiptDocument({ ...bilingual, language: 'both' })
    const drawn = rasterTexts(doc)
    expect(drawn).toContain('Total / ആകെ | ₹470.00')
    expect(drawn).toContain('# | സാധനം | അളവ് | വില | തുക')
    expect(drawn).toContain('Items / ഇനങ്ങൾ | 3')
    expect(drawn).toContain('Total qty / ആകെ അളവ് | 4.5')
    expect(drawn).toContain('മുളക്')
    expect(drawn).toContain('നന്ദി, വീണ്ടും വരിക!')
    // The item line itself and lines without labels stay printer text.
    const lines = text(doc)
    const at = lines.findIndex((line) => line.startsWith('1  Chilli'))
    expect(lines.slice(at, at + 3)).toEqual([`1  Chilli${' '.repeat(16)}0.5 kg  240.00   120.00`, 'മുളക്', '   MRP 250.00'])
    expect(lines.some((line) => line.startsWith('2  cake'))).toBe(true)
    expect(lines.map((line) => line.trim())).toContain('Thank you for shopping!')
    // English headings first, Malayalam headings under them.
    expect(lines.findIndex((line) => line.startsWith('#  Item'))).toBe(lines.findIndex((line) => line.startsWith('#  സാധനം')) - 1)
  })

  it('the Malayalam name under an item is indented under the name column', () => {
    const doc = buildReceiptDocument({ ...bilingual, language: 'both' })
    const line = layoutDocument(doc).find((item) => item.kind === 'raster' && item.line.cells[0].text === 'മുളക്')
    expect(line).toEqual({ kind: 'raster', line: { bold: false, size: 'normal', cells: [{ text: 'മുളക്', align: 'left', x: 36, width: 540 }] } })
  })

  it('Malayalam: Malayalam labels and names, English name when there is no Malayalam one', () => {
    const doc = buildReceiptDocument({ ...bilingual, language: 'ml' })
    const all = joined(doc)
    expect(rasterTexts(doc)).toContain('1 | മുളക് | 0.5 kg | 240.00 | 120.00')
    expect(rasterTexts(doc)).toContain('എം.ആർ.പി 250.00')
    expect(all).toMatch(/^\s*ബിൽ$/m)
    expect(all).toMatch(/^2 {2}cake/m)
    for (const english of ['Subtotal', 'Received', 'Due', 'Bill To', 'Thank you', 'Item']) expect(all).not.toContain(english)
    expect(all).toContain('നന്ദി, വീണ്ടും വരിക!')
  })

  it('GSTIN and the GST table stay in English in every language', () => {
    const all = joined(buildReceiptDocument({ ...bilingual, language: 'ml', gstNumber: '32ABCDE1234F1Z9', gstSummary: [{ rate: '5%', taxable: '22.86', cgst: '0.57', sgst: '0.57' }] }))
    expect(all).toContain('GSTIN: 32ABCDE1234F1Z9')
    expect(all).toMatch(/GST%\s+Taxable\s+CGST\s+SGST/)
  })

  it('a Malayalam shop name, customer or footer is drawn, not printed as "?"', async () => {
    const doc = buildReceiptDocument({ ...data, storeName: 'കൃഷ്ണ സ്റ്റോർ', customer: 'സുനിൽ', footer: 'വീണ്ടും വരിക' })
    expect(layoutDocument(doc)[0]).toEqual({ kind: 'raster', line: { bold: true, size: 'double', cells: [{ text: 'കൃഷ്ണ സ്റ്റോർ', align: 'center', x: 0, width: 576 }] } })
    const drawn: string[] = []
    const result = await encodeDocument(doc, { rasterize: (line, width) => { drawn.push(line.cells[0].text); return packBits(width, 1, () => true) } })
    expect(drawn).toEqual(['കൃഷ്ണ സ്റ്റോർ', 'Bill To: സുനിൽ', 'വീണ്ടും വരിക'])
    expect(result).toMatchObject({ layout: 'mixed', rasterLines: 3, unprintableLines: 0 })
    expect(result.bytes.includes(0x3f)).toBe(false)
  })
})

/* ------------------------------------------------------------------ */

const shop: ReceiptShop = { name: 'Krishna Store', address: '12 Market Road', phone: '8593961438', gstin: '32ABCDE1234F1Z9', upiId: 'shop@okaxis', upiName: 'Krishna' }
const bill: ReceiptBill = {
  billNumber: 'A-00012',
  date: new Date(2026, 10, 30, 18, 5),
  lines: [
    { name: 'Biscuit', nameMl: 'ബിസ്കറ്റ്', quantity: 2, unit: 'Nos', unitPrice: 55, total: 110, mrp: 60, hsn: '1905', gstRate: 18, taxable: 93.22, tax: 16.78 },
    { name: 'Sugar', quantity: 0.5, unit: 'kg', unitPrice: 44, total: 22, mrp: 44, gstRate: 5, taxable: 20.95, tax: 1.05 },
  ],
  tax: 17.83,
  total: 132,
  amountReceived: 132,
  paymentMethod: 'cash',
  payments: [{ method: 'cash', amount: 132 }],
}

describe('bill -> what is printed (the old receipt rules)', () => {
  it('formats the shop, number, date, customer, items and totals', () => {
    const made = receiptDataFrom(bill, shop, { language: 'en' })
    expect(made).toMatchObject({
      storeName: 'Krishna Store', address: '12 Market Road', phone: '8593961438', gstNumber: '32ABCDE1234F1Z9',
      invoiceNumber: 'A-00012', date: '30/11/2026', customer: 'Cash Customer', itemCount: 2, totalQty: '2.5',
      subtotal: '114.17', tax: '17.83', total: '132.00', received: '132.00', due: '0.00', language: 'en', paperWidth: 80,
    })
    expect(made.title).toBeUndefined()
    expect(made.items).toEqual([
      { name: 'Biscuit', nameMl: 'ബിസ്കറ്റ്', qty: '2 Nos', rate: '55.00', total: '110.00', mrp: '60.00', hsn: '1905', offer: undefined },
      { name: 'Sugar', nameMl: undefined, qty: '500 g', rate: '44.00', total: '22.00', mrp: undefined, hsn: undefined, offer: undefined },
    ])
  })

  it('defaults: both languages, 80 mm, "Store" for a shop with no name', () => {
    const made = receiptDataFrom(bill, { name: ' ' })
    expect(made).toMatchObject({ language: 'both', paperWidth: 80, storeName: 'Store' })
    expect(receiptDataFrom(bill, shop, { paperWidth: 58 }).paperWidth).toBe(58)
  })

  it('MRP is printed only when above the price', () => {
    expect([formatMrp(60, 55), formatMrp(55, 55), formatMrp(50, 55), formatMrp(null, 55), formatMrp(55.004, 55)]).toEqual(['60.00', undefined, undefined, undefined, undefined])
  })

  it('quantities: weights and volumes in their natural size, others with their unit', () => {
    expect([formatQtyWithUnit(0.5, 'kg'), formatQtyWithUnit(1.25, 'kg'), formatQtyWithUnit(2, 'Nos'), formatQtyWithUnit(3, null), formatQtyWithUnit(1.5, 'pkt')]).toEqual(['500 g', '1.25 kg', '2 Nos', '3 Nos', '1.5 pkt'])
    expect([formatQuantityValue(7.5), formatQuantityValue(7), formatQuantityValue(7.25), formatQuantityValue(-0.001)]).toEqual(['7.5', '7', '7.25', '0'])
  })

  it('round off is signed and left out at zero', () => {
    expect([formatRoundOff(0.4), formatRoundOff(-0.3), formatRoundOff(0), formatRoundOff(0.004)]).toEqual(['+0.40', '-0.30', undefined, undefined])
    const made = receiptDataFrom({ ...bill, total: 132, roundOff: -0.4 }, shop)
    expect(made).toMatchObject({ roundOff: '-0.40', subtotal: '114.57' })
  })

  it('the date is printed dd/mm/yyyy from a Date or an ISO time; other text as it is', () => {
    expect(formatReceiptDate(new Date(2026, 0, 5))).toBe('05/01/2026')
    expect(formatReceiptDate(new Date(2026, 11, 29, 9, 30).toISOString())).toBe('29/12/2026')
    expect(formatReceiptDate('yesterday')).toBe('yesterday')
  })

  it('"You saved" = below MRP + the whole discount, with its parts when they say more', () => {
    const made = receiptDataFrom({ ...bill, discount: 15, lines: [{ ...bill.lines[0], offerName: 'Biscuit fest', offerDiscount: 5 }, bill.lines[1]], loyalty: { redeemed: 10, discount: 10, earned: 1, balance: 21 } }, shop)
    expect(made.saved).toBe('25.00')
    expect(made.savingsParts).toEqual([{ kind: 'mrp', amount: '10.00' }, { kind: 'offer', name: 'Biscuit fest', amount: '5.00' }, { kind: 'points', amount: '10.00' }])
    expect(made.items[0].offer).toBe('Biscuit fest -5.00')
    expect(made.loyalty).toEqual({ redeemed: 10, value: '10.00', earned: 1, balance: 21 })
    // Only below MRP: one part, so just the total.
    const plain = receiptDataFrom(bill, shop)
    expect(plain.saved).toBe('10.00')
    expect(plain.savingsParts).toBeUndefined()
    expect(receiptDataFrom({ ...bill, lines: [bill.lines[1]] }, shop).saved).toBeUndefined()
  })

  it('the bill offer and loyalty are shown only when they did something', () => {
    expect(receiptDataFrom({ ...bill, discount: 10, billOffer: { name: 'Spend 100', discount: 10 } }, shop).billOffer).toEqual({ name: 'Spend 100', amount: '10.00' })
    expect(receiptDataFrom({ ...bill, billOffer: { name: 'Spend 100', discount: 0 } }, shop).billOffer).toBeUndefined()
    expect(receiptDataFrom({ ...bill, loyalty: { redeemed: 0, discount: 0, earned: 0, balance: 50 } }, shop).loyalty).toBeUndefined()
  })

  it('GST summary per rate from the saved line values; none when the bill has no GST', () => {
    expect(receiptDataFrom(bill, shop).gstSummary).toEqual([{ rate: '5%', taxable: '20.95', cgst: '0.53', sgst: '0.52' }, { rate: '18%', taxable: '93.22', cgst: '8.39', sgst: '8.39' }])
    expect(receiptDataFrom({ ...bill, igst: true }, shop).gstSummary).toEqual([{ rate: '5%', taxable: '20.95', cgst: '', sgst: '', igst: '1.05' }, { rate: '18%', taxable: '93.22', cgst: '', sgst: '', igst: '16.78' }])
    expect(receiptDataFrom({ ...bill, lines: bill.lines.map((line) => ({ ...line, gstRate: 0, taxable: line.total, tax: 0 })) }, shop).gstSummary).toBeUndefined()
  })

  it('works GST out the till\'s way for lines saved without it', () => {
    const made = receiptDataFrom({ ...bill, lines: bill.lines.map(({ taxable: _taxable, tax: _tax, ...line }) => line) }, shop)
    expect(made.gstSummary).toEqual([{ rate: '5%', taxable: '20.95', cgst: '0.53', sgst: '0.52' }, { rate: '18%', taxable: '93.22', cgst: '8.39', sgst: '8.39' }])
  })

  it('payment methods are listed for a split payment only (or when asked)', () => {
    expect(receiptDataFrom(bill, shop).payments).toBeUndefined()
    expect(receiptDataFrom({ ...bill, paymentMethod: 'split', payments: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 32 }] }, shop).payments).toEqual([{ method: 'Cash', amount: '100.00' }, { method: 'UPI', amount: '32.00' }])
    expect(receiptDataFrom({ ...bill, payments: [{ method: 'voucher', amount: 50 }], amountReceived: 50 }, shop).payments).toEqual([{ method: 'Gift voucher', amount: '50.00' }])
    expect(receiptDataFrom({ ...bill, payments: [{ method: 'card', amount: 132 }] }, shop, { showPaymentMethod: true }).payments).toEqual([{ method: 'Card', amount: '132.00' }])
  })

  it('credit: what is not received is due', () => {
    expect(receiptDataFrom({ ...bill, amountReceived: 100 }, shop)).toMatchObject({ received: '100.00', due: '32.00' })
    expect(receiptDataFrom({ ...bill, amountReceived: 0, due: 132 }, shop)).toMatchObject({ received: '0.00', due: '132.00' })
  })

  it('cash given and change only when change was given', () => {
    expect(receiptDataFrom({ ...bill, cashGiven: 200, change: 68 }, shop)).toMatchObject({ cashGiven: '200.00', change: '68.00' })
    const exact = receiptDataFrom({ ...bill, cashGiven: 132, change: 0 }, shop)
    expect(exact.cashGiven).toBeUndefined()
    expect(exact.change).toBeUndefined()
  })

  it('product names: English with the Malayalam under it, or the Malayalam name alone', () => {
    expect(receiptDataFrom(bill, shop, { productNameMode: 'name_ml' }).items.map((item) => [item.name, item.nameMl])).toEqual([['ബിസ്കറ്റ്', undefined], ['Sugar', undefined]])
    expect(receiptDataFrom(bill, shop, { productNameMode: 'name' }).items[0]).toMatchObject({ name: 'Biscuit', nameMl: 'ബിസ്കറ്റ്' })
  })

  it('a customer with a GSTIN gets a Tax Invoice, when the shop has a GSTIN', () => {
    const buyer = { gstin: '33AAACB1234C1ZM', address: 'Anna Salai', placeOfSupply: 'Tamil Nadu (33)' }
    const made = receiptDataFrom({ ...bill, customerName: 'Acme Traders', customerPhone: '9820001111', buyer }, shop)
    expect(made).toMatchObject({ title: 'Tax Invoice', buyer, customer: 'Acme Traders', customerPhone: '9820001111' })
    const noGstin = receiptDataFrom({ ...bill, buyer }, { ...shop, gstin: '' })
    expect(noGstin.buyer).toBeUndefined()
    expect(noGstin.title).toBeUndefined()
  })

  it('UPI QR: when switched on, for the money due, else what was paid by UPI; none for cash', () => {
    expect(receiptDataFrom(bill, shop, { upiQr: true }).upi).toBeUndefined()
    const due = receiptDataFrom({ ...bill, amountReceived: 100 }, shop, { upiQr: true }).upi!
    expect(due).toMatchObject({ upiId: 'shop@okaxis', amount: '32.00' })
    expect(due.link).toBe('upi://pay?pa=shop%40okaxis&pn=Krishna&am=32.00&cu=INR&tn=A-00012')
    expect(receiptDataFrom({ ...bill, paymentMethod: 'upi', payments: [{ method: 'upi', amount: 132 }] }, shop, { upiQr: true }).upi?.amount).toBe('132.00')
    expect(receiptDataFrom({ ...bill, amountReceived: 100 }, shop).upi).toBeUndefined()
    expect(receiptDataFrom({ ...bill, amountReceived: 100 }, { ...shop, upiId: 'not a upi id' }, { upiQr: true }).upi).toBeUndefined()
    expect(receiptDataFrom({ ...bill, amountReceived: 100 }, { ...shop, upiName: '' }, { upiQr: true }).upi?.link).toContain('pn=Krishna%20Store')
  })

  it('a held bill: nothing received, the whole total due, headed "Held Bill", no pay QR', () => {
    const made = receiptDataFrom({ ...bill, kind: 'held', billNumber: 'HOLD-17', amountReceived: 132 }, shop, { upiQr: true, comingSoon: ['x'] })
    expect(made).toMatchObject({ title: 'Held Bill', invoiceNumber: 'HOLD-17', received: '0.00', due: '132.00', saved: '10.00' })
    expect(made.upi).toBeUndefined()
    expect(made.comingSoon).toBeUndefined()
  })

  it('a credit note: what came back, the bill it is against and how the value was returned', () => {
    const made = receiptDataFrom({
      kind: 'creditNote', billNumber: 'CN-00001', date: new Date(2026, 11, 1),
      lines: [{ name: 'Biscuit', quantity: 2, unitPrice: 55, total: 100, mrp: 60, damaged: true, gstRate: 18, taxable: 84.75, tax: 15.25 }],
      tax: 15.25, total: 100,
      creditNote: { against: 'A-00012', dueAdjusted: 40, refundAmount: 60, refundMethod: 'cash' },
    }, shop, { upiQr: true })
    expect(made.items[0]).toMatchObject({ name: 'Biscuit (damaged)', rate: '50.00', total: '100.00', mrp: undefined })
    expect(made.creditNote).toEqual({ against: 'A-00012', refundLines: [{ label: 'Adjusted against due', labelMl: 'കുടിശ്ശികയിൽ കുറച്ചത്', amount: '40.00' }, { label: 'Refund (Cash)', labelMl: 'തിരികെ നൽകിയത്', amount: '60.00' }] })
    expect(made).toMatchObject({ received: '0.00', due: '0.00' })
    expect(made.saved).toBeUndefined()
    expect(made.upi).toBeUndefined()
    const voucher = receiptDataFrom({ kind: 'creditNote', billNumber: 'CN-2', date: '2026-12-01', lines: [], total: 60, creditNote: { refundAmount: 60, refundMethod: 'voucher', voucherCode: 'SC-1234', voucherExpiresOn: '2027-03-31' } }, shop)
    expect(voucher.creditNote).toEqual({ against: 'No bill', refundLines: [{ label: 'Store credit SC-1234 (use by 2027-03-31)', labelMl: 'തിരികെ നൽകിയത്', amount: '60.00' }] })
  })

  it('footer, coming offers and title come from the options', () => {
    const made = receiptDataFrom(bill, shop, { footer: ' Visit again ', comingSoon: ['Rice 10% off from 22 Dec'], title: 'Estimate' })
    expect(made).toMatchObject({ footer: 'Visit again', comingSoon: ['Rice 10% off from 22 Dec'], title: 'Estimate' })
    expect(receiptDataFrom(bill, shop, { comingSoon: [] }).comingSoon).toBeUndefined()
  })

  it('buildReceipt goes straight from the bill to a document that fits the paper', () => {
    for (const paperWidth of [80, 58] as const) {
      const doc = buildReceipt({ ...bill, customerName: 'Sunil Kumar', amountReceived: 100 }, shop, { language: 'en', paperWidth, upiQr: true, footer: 'Visit again' })
      const lines = documentToText(doc)
      expect(Math.max(...lines.filter((line) => !line.startsWith('[QR')).map((line) => line.length))).toBeLessThanOrEqual(paperColumns(paperWidth))
      const all = lines.join('\n')
      for (const part of ['Krishna Store', 'GSTIN: 32ABCDE1234F1Z9', 'No: A-00012', '30/11/2026', 'Bill To: Sunil Kumar', 'Biscuit', 'HSN 1905 - MRP 60.00', '500 g', 'Rs.132.00', 'You saved', 'GST%', 'Visit again', 'Received', 'Due', '32.00', 'Scan to pay Rs.32.00 by UPI', 'Thank you for shopping!']) expect(all).toContain(part)
    }
  })
})
