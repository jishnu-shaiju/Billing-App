import { describe, expect, it } from 'vitest'
import {
  barcodeFor, buildLabelJob, buildTestLabelJob, code128Bars, code128Values, copiesForStock, ean13Bars, LABEL_FONTS, labelCopies, labelCount, labelMoney,
  labelSheet, layoutLabel, plainLabelText, type LabelBarcodeElement, type LabelElement, type LabelOptions, type LabelProduct, type LabelTextElement,
} from '../src/labels'

const KURTI: LabelProduct = { name: 'Kurti Blue', nameMl: 'കുർത്തി', barcode: 'K100', sellingPrice: 450, mrp: 500, size: 'M', colour: 'Blue' }
const texts = (elements: LabelElement[]) => elements.filter((e): e is LabelTextElement => e.kind === 'text')
const text = (elements: LabelElement[], role: string) => texts(elements).find((e) => e.role === role)
const bars = (elements: LabelElement[]) => elements.find((e): e is LabelBarcodeElement => e.kind === 'barcode')

describe('the sticker', () => {
  it('is 50 × 25 mm with a 2 mm gap at 8 dots per mm unless told otherwise', () => {
    expect(labelSheet()).toEqual({ widthMm: 50, heightMm: 25, gapMm: 2, dotsPerMm: 8, widthDots: 400, heightDots: 200 })
    expect(labelSheet({ size: { width: 40, height: 30 }, gapMm: 3, dpi: 300 })).toEqual({ widthMm: 40, heightMm: 30, gapMm: 3, dotsPerMm: 12, widthDots: 480, heightDots: 360 })
    expect(labelSheet({ kind: 'shelf' })).toMatchObject({ widthMm: 70, heightMm: 35 })
  })

  it('brings an impossible size inside what a label printer takes', () => {
    expect(labelSheet({ size: { width: 5, height: 900 } })).toMatchObject({ widthMm: 15, heightMm: 160 })
    expect(labelSheet({ size: { width: Number.NaN, height: -3 }, gapMm: -1 })).toMatchObject({ widthMm: 50, heightMm: 25, gapMm: 2 })
  })
})

describe('prices and copies', () => {
  it('prints whole rupees without paise', () => {
    expect(labelMoney(450)).toBe('₹450')
    expect(labelMoney(450.5)).toBe('₹450.50')
    expect(labelMoney(1234.999)).toBe('₹1235')
    expect(labelMoney(null)).toBe('₹0')
  })

  it('keeps copies between 1 and 100', () => {
    expect([labelCopies(3), labelCopies(0), labelCopies(250), labelCopies('x'), labelCopies(2.9)]).toEqual([3, 1, 100, 1, 2])
    expect([copiesForStock(5), copiesForStock(0), copiesForStock(-2), copiesForStock(2.5), copiesForStock(400), copiesForStock(null)]).toEqual([5, 1, 1, 2, 100, 1])
  })

  it('counts the stickers of a job', () => {
    const job = buildLabelJob([{ product: KURTI, copies: 3 }, { product: { ...KURTI, name: 'Saree' } }, { product: KURTI, copies: 1000 }])
    expect(job.labels.map((label) => label.copies)).toEqual([3, 1, 100])
    expect(labelCount(job)).toBe(104)
  })
})

describe('the barcode', () => {
  it('is EAN-13 for 13 digits with a correct check digit and Code 128 for the shop’s own codes', () => {
    expect(barcodeFor('4006381333931')).toMatchObject({ symbology: 'ean13', data: '4006381333931' })
    expect(barcodeFor('4006381333932')).toMatchObject({ symbology: 'code128' })
    expect(barcodeFor(' K100 ')).toMatchObject({ symbology: 'code128', data: 'K100' })
    expect(barcodeFor('12345678')).toMatchObject({ symbology: 'code128' })
  })

  it('is left off when there is no code or it has letters a barcode cannot hold', () => {
    expect(barcodeFor('')).toBeNull()
    expect(barcodeFor(null)).toBeNull()
    expect(barcodeFor('കോഡ്')).toBeNull()
  })

  it('makes Code 128 in set B with the right check symbol', () => {
    // 104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7 = 879; 879 mod 103 = 55.
    expect(code128Values('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106])
    expect(code128Bars('K100').reduce((sum, width) => sum + width, 0)).toBe(11 * 6 + 13)
    expect(code128Bars('K100').slice(0, 6)).toEqual([2, 1, 1, 2, 1, 4])
    expect(code128Bars('K100').slice(-7)).toEqual([2, 3, 3, 1, 1, 1, 2])
  })

  it('packs a code of digits two to a symbol, an odd last digit in set B', () => {
    expect(code128Values('123456').slice(0, 4)).toEqual([105, 12, 34, 56])
    expect(code128Values('12345').slice(0, 5)).toEqual([105, 12, 34, 100, 21])
    expect(code128Values('123').slice(0, 4)).toEqual([104, 17, 18, 19])
    expect(() => code128Values('')).toThrow()
  })

  it('makes EAN-13 of 95 modules between its guard bars', () => {
    const runs = ean13Bars('4006381333931')
    expect(runs.reduce((sum, width) => sum + width, 0)).toBe(95)
    expect(runs.length).toBe(59)
    expect(runs.slice(0, 3)).toEqual([1, 1, 1])
    expect(runs.slice(-3)).toEqual([1, 1, 1])
    // First digit 4: L G L L G G. The second digit, 0, in set L is 0001101.
    expect(runs.slice(3, 7)).toEqual([3, 2, 1, 1])
    expect(() => ean13Bars('4006381333932')).toThrow()
  })

  it('has bars as wide as fit, at most 4 dots, with white kept at both sides', () => {
    const wide = bars(layoutLabel(KURTI))!
    expect(wide).toMatchObject({ symbology: 'code128', data: 'K100', module: 3, modules: 79, width: 237, x: 81 })
    expect(bars(layoutLabel({ ...KURTI, barcode: '4006381333931' }))).toMatchObject({ symbology: 'ean13', module: 3, modules: 95, x: 57 })
    expect(bars(layoutLabel({ ...KURTI, barcode: 'A1' }))).toMatchObject({ module: 4 })
    expect(bars(layoutLabel({ ...KURTI, barcode: '4006381333931' }, { size: { width: 38, height: 25 } }))).toMatchObject({ module: 2 })
  })

  it('prints only the code when the bars would be thinner than a dot', () => {
    const elements = layoutLabel({ ...KURTI, barcode: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789' }, { size: { width: 38, height: 25 }, hide: ['code'] })
    expect(bars(elements)).toBeUndefined()
    expect(text(elements, 'code')).toMatchObject({ font: 'tiny', lines: ['ABCDEFGHIJKLMNOPQRSTUVWXYZ-01234567', '89'] })
  })
})

describe('a barcode sticker', () => {
  it('has the name, Malayalam name, size and colour, barcode, code, MRP, price and shop, top to bottom', () => {
    const elements = layoutLabel(KURTI, { shopName: 'Sneha Dresses' })
    expect(elements.map((e) => (e.kind === 'text' ? e.role : e.kind))).toEqual(['name', 'ml', 'variant', 'barcode', 'code', 'mrp', 'price', 'shop'])
    expect(text(elements, 'name')).toMatchObject({ text: 'Kurti Blue', draw: false, lines: ['Kurti Blue'], font: 'normal', align: 'center', bold: true, x: 12, y: 8, width: 376, height: 24 })
    expect(text(elements, 'ml')).toMatchObject({ text: 'കുർത്തി', draw: true, y: 34, height: 24 })
    expect(text(elements, 'variant')).toMatchObject({ text: 'M / Blue', lines: ['M / Blue'], font: 'small', y: 60 })
    expect(bars(elements)).toMatchObject({ y: 82, height: 40 })
    expect(text(elements, 'code')).toMatchObject({ text: 'K100', font: 'small', y: 124 })
    expect(text(elements, 'mrp')).toMatchObject({ text: 'MRP ₹500', draw: true, lines: ['MRP Rs.500'], font: 'small', align: 'left', x: 12, y: 158, width: 120 })
    expect(text(elements, 'price')).toMatchObject({ text: '₹450', draw: true, lines: ['Rs.450'], font: 'large', align: 'right', x: 144, y: 146, width: 244, height: 32 })
    expect(text(elements, 'shop')).toMatchObject({ text: 'Sneha Dresses', font: 'tiny', y: 180, height: 12 })
  })

  it('gives the barcode the room that lines left off leave', () => {
    const elements = layoutLabel({ name: 'Soap', barcode: 'S1', sellingPrice: 30 })
    expect(elements.map((e) => (e.kind === 'text' ? e.role : e.kind))).toEqual(['name', 'barcode', 'code', 'price'])
    expect(bars(elements)!.height).toBe(184 - 24 - 20 - 32 - 3 * 2)
    expect(text(elements, 'price')).toMatchObject({ align: 'center', lines: ['Rs.30'] })
  })

  it('prints MRP only when it is above the price', () => {
    expect(text(layoutLabel({ ...KURTI, mrp: 450 }), 'mrp')).toBeUndefined()
    expect(text(layoutLabel({ ...KURTI, mrp: null }), 'mrp')).toBeUndefined()
    expect(text(layoutLabel({ ...KURTI, mrp: 450.5 }), 'mrp')?.text).toBe('MRP ₹450.50')
  })

  it('leaves off the lines the shop hides, but keeps the code when there are no bars', () => {
    const elements = layoutLabel(KURTI, { hide: ['name', 'ml', 'mrp', 'price', 'code'] })
    expect(elements.map((e) => (e.kind === 'text' ? e.role : e.kind))).toEqual(['variant', 'barcode'])
    const noBars = layoutLabel({ ...KURTI, barcode: 'കോഡ്' }, { hide: ['code'] })
    expect(text(noBars, 'code')?.text).toBe('കോഡ്')
  })

  it('uses the short name when the product has one', () => {
    expect(text(layoutLabel({ ...KURTI, shortName: 'Kurti' }), 'name')?.text).toBe('Kurti')
  })

  it('makes a long name smaller, then wraps it onto two lines, then cuts it', () => {
    expect(text(layoutLabel({ ...KURTI, name: 'Cotton Kurti Blue Printed' }), 'name')).toMatchObject({ font: 'small', lines: ['Cotton Kurti Blue Printed'] })
    const two = text(layoutLabel({ name: 'Cotton Kurti Blue Printed Full Sleeve Long', barcode: 'K1', sellingPrice: 450 }), 'name')!
    expect(two).toMatchObject({ font: 'small', lines: ['Cotton Kurti Blue Printed Full', 'Sleeve Long'], height: 40 })
    const cut = text(layoutLabel({ name: 'Cotton Kurti Blue Printed Full Sleeve Long With Embroidery Work And Lining Inside The Collar Too', barcode: 'K1', sellingPrice: 450 }), 'name')!
    expect(cut.font).toBe('tiny')
    expect(cut.lines.length).toBe(2)
    expect(cut.lines[1].endsWith('..')).toBe(true)
  })

  it('writes signs the printer lacks in plain letters', () => {
    expect(plainLabelText('₹ 450 × 2 – “ok”')).toBe('Rs.450 x 2 - "ok"')
    expect(plainLabelText('കുർത്തി')).toBe('???????')
  })

  it('leaves lines off a small sticker, the shop name first and the price last', () => {
    const roles = (size: { width: number; height: number }) => layoutLabel(KURTI, { size, shopName: 'Sneha Dresses' }).map((e) => (e.kind === 'text' ? e.role : e.kind))
    expect(roles({ width: 50, height: 24 })).toEqual(['name', 'ml', 'variant', 'barcode', 'code', 'mrp', 'price'])
    expect(roles({ width: 50, height: 20 })).toEqual(['name', 'variant', 'barcode', 'code', 'mrp', 'price'])
    expect(roles({ width: 50, height: 15 })).toEqual(['barcode', 'code', 'mrp', 'price'])
    expect(roles({ width: 15, height: 10 })).toEqual(['code', 'price'])
  })
})

describe('a shelf label', () => {
  it('has the name, the price with its unit as large as fits, and MRP, the saving and the code', () => {
    const elements = layoutLabel({ ...KURTI, unit: 'Pcs' }, { kind: 'shelf' })
    expect(elements.map((e) => (e.kind === 'text' ? e.role : e.kind))).toEqual(['name', 'ml', 'price', 'foot'])
    expect(text(elements, 'name')).toMatchObject({ font: 'large', align: 'left' })
    expect(text(elements, 'price')).toMatchObject({ text: '₹450 / Pcs', lines: ['Rs.450 / Pcs'], font: 'huge' })
    expect(text(elements, 'foot')).toMatchObject({ text: 'MRP ₹500 Save ₹50 K100', lines: ['MRP Rs.500 Save Rs.50 K100'] })
    expect(text(layoutLabel({ name: 'Rice', sellingPrice: 60, mrp: 60, barcode: 'R1' }, { kind: 'shelf' }), 'foot')?.text).toBe('R1')
  })
})

describe('the test label', () => {
  it('has a frame just inside the edge, the size in words, a barcode and a drawn price', () => {
    const job = buildTestLabelJob({ size: { width: 40, height: 30 } })
    const [frame, ...rest] = job.labels[0].elements
    expect(frame).toEqual({ kind: 'box', x: 4, y: 4, width: 312, height: 232, thickness: 2 })
    expect(text(rest, 'variant')?.text).toBe('40 x 30 mm')
    expect(bars(rest)?.data).toBe('TEST-1234')
    expect(text(rest, 'price')).toMatchObject({ text: '₹123', draw: true })
    expect(job.labels[0].copies).toBe(1)
  })
})

describe('nothing leaves the sticker', () => {
  const SIZES = [[50, 25], [50.8, 25.4], [40, 30], [38, 25], [50, 30], [70, 35], [25, 15], [15, 10], [110, 160], [30, 12]]
  const PRODUCTS: LabelProduct[] = [
    KURTI,
    { name: 'Cotton Kurti Blue Printed Full Sleeve Long With Embroidery Work', nameMl: 'നീല കോട്ടൺ കുർത്തി പ്രിന്റഡ് ഫുൾ സ്ലീവ്', barcode: '4006381333931', sellingPrice: 123456.5, mrp: 234567.75, size: 'XXXL', colour: 'Navy Blue With White', unit: 'Pcs' },
    { name: 'തക്കാളി', barcode: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', sellingPrice: 40, unit: 'Kg' },
    { name: 'Supercalifragilisticexpialidocious', barcode: '12345678901234567890', sellingPrice: 9.5, mrp: 10 },
    { name: '', barcode: '', sellingPrice: 0 },
  ]
  const OPTIONS: LabelOptions[] = [{ shopName: 'Sneha Dresses and Textiles, Main Road' }, { kind: 'shelf' }, { dpi: 300, shopName: 'Shop' }]

  it('at any size, for any product: every piece is inside, lines fit their boxes, rows do not overlap, the price is whole', () => {
    for (const [width, height] of SIZES) for (const product of PRODUCTS) for (const options of OPTIONS) {
      const sheet = labelSheet({ ...options, size: { width, height } })
      const elements = layoutLabel(product, { ...options, size: { width, height } })
      const where = `${width}×${height} ${options.kind ?? 'barcode'} ${product.name}`
      for (const element of elements) {
        expect(element.x, where).toBeGreaterThanOrEqual(0)
        expect(element.y, where).toBeGreaterThanOrEqual(0)
        expect(element.x + element.width, where).toBeLessThanOrEqual(sheet.widthDots)
        expect(element.y + element.height, where).toBeLessThanOrEqual(sheet.heightDots)
        if (element.kind === 'text') {
          const cell = LABEL_FONTS[element.font]
          for (const line of element.lines) expect(line.length * cell.width, where).toBeLessThanOrEqual(element.width)
          expect(element.lines.length * cell.height, where).toBeLessThanOrEqual(element.height)
          expect(element.lines.join(''), where).toMatch(/^[\x20-\x7e]*$/)
        } else if (element.kind === 'barcode') {
          expect(element.module, where).toBeGreaterThanOrEqual(1)
          expect(element.height, where).toBeGreaterThanOrEqual(3 * sheet.dotsPerMm)
          expect(element.width, where).toBe(element.bars.reduce((sum, run) => sum + run, 0) * element.module)
        }
      }
      // Rows: sorted by y, each starts where the one before has ended (MRP and price share a row).
      const rows = elements.filter((e) => !(e.kind === 'text' && e.role === 'mrp')).sort((a, b) => a.y - b.y)
      for (let i = 1; i < rows.length; i += 1) expect(rows[i].y, where).toBeGreaterThanOrEqual(rows[i - 1].y + rows[i - 1].height)
      const price = text(elements, 'price')
      if (options.kind !== 'shelf') {
        expect(price, where).toBeDefined()
        expect(price!.lines, where).toEqual([plainLabelText(labelMoney(product.sellingPrice))])
      }
    }
  })
})
