import { describe, expect, it } from 'vitest'
import { asciiFallback, documentToText, fitColumns, layoutDocument, leftRight, resolveWidths, wrap, wrapMeasured, type PrintDocument } from '../src/layout'

describe('wrap', () => {
  it.each([
    ['short', 10, ['short']],
    ['two words here', 9, ['two words', 'here']],
    ['abcdefghijkl', 5, ['abcde', 'fghij', 'kl']],
    ['', 5, ['']],
  ])('%s @%i', (text, width, expected) => {
    expect(wrap(text, width)).toEqual(expected)
  })
})

describe('wrapMeasured (for text measured on a canvas)', () => {
  const measure = (text: string) => text.length * 10
  it('breaks between words when the measured width passes the box', () => {
    expect(wrapMeasured('two words here', 90, measure)).toEqual(['two words', 'here'])
    expect(wrapMeasured('short', 100, measure)).toEqual(['short'])
    expect(wrapMeasured('', 100, measure)).toEqual([''])
  })
  it('keeps a word that is wider than the box whole (the drawer squeezes it)', () => {
    expect(wrapMeasured('abcdefghijkl mn', 50, measure)).toEqual(['abcdefghijkl', 'mn'])
  })
})

describe('signs the printer font lacks', () => {
  it('prints the rupee sign as "Rs." in text lines', () => {
    expect(asciiFallback('₹470.00')).toBe('Rs.470.00')
    expect(asciiFallback('Scan to pay ₹ 100.00 by UPI')).toBe('Scan to pay Rs.100.00 by UPI')
  })
  it('replaces the multiplication sign, dashes, quotes, middle dot and odd spaces', () => {
    expect(asciiFallback('2 × 5 — ‘a’ “b” · c…\u00a0d\u202fe')).toBe('2 x 5 - \'a\' "b" - c... d e')
  })
  it('leaves Malayalam alone', () => {
    expect(asciiFallback('മുളക്')).toBe('മുളക്')
  })
})

describe('column fitting', () => {
  it('left text and right text share a line', () => {
    expect(leftRight('Total:', '470.00', 20)).toBe('Total:        470.00')
    expect(leftRight('A very long label here', '470.00', 20)).toBe('A very long l 470.00')
    expect(leftRight('x', 'y'.repeat(30), 20)).toHaveLength(20)
  })

  it('gives fixed and auto cells their width and the rest to the cell without one', () => {
    expect(resolveWidths([{ text: '1', width: 3 }, { text: 'name' }, { text: '60.00', width: 'auto' }], 48)).toEqual([3, 40, 5])
    expect(resolveWidths([{ text: 'a' }, { text: 'b' }], 9)).toEqual([5, 4])
  })

  it('never gives out more than the line has', () => {
    const widths = resolveWidths([{ text: '', width: 30 }, { text: 'x' }, { text: '', width: 30 }], 48)
    expect(widths).toEqual([30, 0, 18])
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeLessThanOrEqual(48)
  })

  it('pads to the columns: label left, numbers right', () => {
    const cells = [{ text: 'cake' }, { text: '1 Nos', width: 8, align: 'right' as const }, { text: '60.00', width: 9, align: 'right' as const }, { text: '60.00', width: 10, align: 'right' as const }]
    const [line] = fitColumns(cells, 48)
    expect(line).toHaveLength(48)
    expect(line.slice(0, 21).trimEnd()).toBe('cake')
    expect(line.slice(21, 29)).toBe('   1 Nos')
    expect(line.slice(29, 38)).toBe('    60.00')
    expect(line.slice(38)).toBe('     60.00')
  })

  it('wraps a long name inside its own column, keeping a space before the next column', () => {
    const cells = [{ text: 'basmati rice premium long grain' }, { text: '2.5 Kg', width: 8, align: 'right' as const }, { text: '120.00', width: 9, align: 'right' as const }, { text: '300.00', width: 10, align: 'right' as const }]
    expect(fitColumns(cells, 48)).toEqual(['basmati rice premium   2.5 Kg   120.00    300.00', 'long grain'])
  })

  it('cuts a fixed cell to its width; a right-aligned number keeps its last digits', () => {
    expect(fitColumns([{ text: 'abcdefgh', width: 4 }, { text: '1234567.00', width: 6, align: 'right' }], 10)).toEqual(['abcd567.00'])
  })

  it('beside a flexible cell, a number wider than its column takes the room it needs instead of losing digits', () => {
    const cells = [{ text: 'Rice' }, { text: '12.345 kg', width: 8, align: 'right' as const }, { text: '12345.00', width: 8, align: 'right' as const }, { text: '152400.03', width: 9, align: 'right' as const }]
    expect(resolveWidths(cells, 48)).toEqual([19, 10, 9, 10])
    expect(fitColumns(cells, 48)).toEqual([`Rice${' '.repeat(16)}12.345 kg 12345.00 152400.03`])
  })

  it('centres a cell', () => {
    expect(fitColumns([{ text: 'ab', width: 6, align: 'center' }, { text: '|', width: 1 }], 7)).toEqual(['  ab  |'])
  })

  it('when the value leaves no room for the label, each goes on its own line', () => {
    const lines = fitColumns([{ text: 'UPI ref' }, { text: 'pay_AbCdEf1234567890XYZ12345', width: 'auto', align: 'right' }], 32)
    expect(lines).toEqual(['UPI ref', '    pay_AbCdEf1234567890XYZ12345'])
    expect(lines.every((line) => line.length <= 32)).toBe(true)
  })

  it('is never wider than the paper, whatever is put in', () => {
    for (const columns of [32, 48, 24, 16]) {
      const rows = [
        [{ text: 'x'.repeat(200) }, { text: 'y'.repeat(200), width: 'auto' as const }],
        [{ text: '1', width: 3 }, { text: 'word '.repeat(40) }, { text: '9'.repeat(20), width: 8 }, { text: '9'.repeat(20), width: 8 }, { text: '9'.repeat(20), width: 9 }],
        [{ text: 'a', width: 40 }, { text: 'b', width: 40 }],
      ]
      for (const cells of rows) for (const line of fitColumns(cells, columns)) expect(line.length).toBeLessThanOrEqual(columns)
    }
  })
})

describe('document -> print lines', () => {
  const doc = (paperWidth: 58 | 80, blocks: PrintDocument['blocks']): PrintDocument => ({ paperWidth, blocks })

  it('ASCII text is printer text, wrapped at 48 columns on 80 mm and 32 on 58 mm', () => {
    const text = 'Goods once sold are not taken back or exchanged without the bill'
    const wide = layoutDocument(doc(80, [{ kind: 'text', text, align: 'center' }]))
    const narrow = layoutDocument(doc(58, [{ kind: 'text', text, align: 'center' }]))
    expect(wide).toEqual([
      { kind: 'text', text: 'Goods once sold are not taken back or exchanged', align: 'center', bold: false, size: 'normal' },
      { kind: 'text', text: 'without the bill', align: 'center', bold: false, size: 'normal' },
    ])
    expect(narrow.map((item) => (item.kind === 'text' ? item.text : ''))).toEqual(['Goods once sold are not taken', 'back or exchanged without the', 'bill'])
  })

  it('double-width text has half the columns', () => {
    const items = layoutDocument(doc(80, [{ kind: 'text', text: 'A shop name that is longer than 24', size: 'double', bold: true }]))
    expect(items.map((item) => (item.kind === 'text' ? item.text : ''))).toEqual(['A shop name that is', 'longer than 24'])
    for (const item of items) if (item.kind === 'text') expect(item.text.length).toBeLessThanOrEqual(24)
    const tall = layoutDocument(doc(80, [{ kind: 'text', text: 'A shop name that is longer than 24', size: 'tall' }]))
    expect(tall).toHaveLength(1)
  })

  it('"\\n" starts a new line', () => {
    expect(layoutDocument(doc(80, [{ kind: 'text', text: 'Line one\nLine two' }])).map((item) => (item.kind === 'text' ? item.text : ''))).toEqual(['Line one', 'Line two'])
  })

  it('a rupee sign alone does not make a line an image: it prints as "Rs."', () => {
    expect(layoutDocument(doc(80, [{ kind: 'row', cells: [{ text: 'Total' }, { text: '₹470.00', width: 'auto', align: 'right' }], bold: true }]))).toEqual([
      { kind: 'text', text: `Total${' '.repeat(34)}Rs.470.00`, align: 'left', bold: true, size: 'normal' },
    ])
  })

  it('a line with Malayalam becomes a raster line across the whole paper, keeping its style', () => {
    expect(layoutDocument(doc(80, [{ kind: 'text', text: 'നന്ദി, വീണ്ടും വരിക!', align: 'center', bold: true }]))).toEqual([
      { kind: 'raster', line: { cells: [{ text: 'നന്ദി, വീണ്ടും വരിക!', align: 'center', x: 0, width: 576 }], bold: true, size: 'normal' } },
    ])
    expect(layoutDocument(doc(58, [{ kind: 'text', text: 'മുളക്' }]))).toEqual([
      { kind: 'raster', line: { cells: [{ text: 'മുളക്', align: 'left', x: 0, width: 384 }], bold: false, size: 'normal' } },
    ])
  })

  it('a row with Malayalam keeps its columns as boxes in dots (12 dots per character)', () => {
    const items = layoutDocument(doc(80, [{ kind: 'row', cells: [{ text: '1', width: 3 }, { text: 'മുളക്' }, { text: '0.5 kg', width: 8, align: 'right' }, { text: '240.00', width: 8, align: 'right' }, { text: '₹120.00', width: 9, align: 'right' }] }]))
    expect(items).toEqual([{
      kind: 'raster',
      line: {
        bold: false,
        size: 'normal',
        cells: [
          { text: '1', align: 'left', x: 0, width: 36 },
          { text: 'മുളക്', align: 'left', x: 36, width: 240 },
          { text: '0.5 kg', align: 'right', x: 276, width: 96 },
          { text: '240.00', align: 'right', x: 372, width: 96 },
          // A drawn line keeps the rupee sign.
          { text: '₹120.00', align: 'right', x: 468, width: 108 },
        ],
      },
    }])
  })

  it('raster boxes stay inside the paper on both widths', () => {
    for (const paperWidth of [58, 80] as const) {
      const dots = paperWidth === 58 ? 384 : 576
      const items = layoutDocument(doc(paperWidth, [
        { kind: 'row', cells: [{ text: 'ആകെ / Total' }, { text: '₹1,23,456.00', width: 'auto', align: 'right' }], size: 'tall' },
        { kind: 'row', cells: [{ text: '', width: 3 }, { text: 'മട്ട അരി 5 കി.ഗ്രാം '.repeat(5) }, { text: '9'.repeat(30), width: 'auto', align: 'right' }] },
        { kind: 'row', cells: [{ text: 'കട' }, { text: 'x', width: 'auto' }], size: 'double' },
      ]))
      const lines = items.filter((item) => item.kind === 'raster')
      expect(lines.length).toBeGreaterThanOrEqual(3)
      for (const item of lines) if (item.kind === 'raster') for (const cell of item.line.cells) {
        expect(cell.x).toBeGreaterThanOrEqual(0)
        expect(cell.x + cell.width).toBeLessThanOrEqual(dots)
      }
    }
  })

  it('rasterAll turns ASCII lines into raster lines too (for the whole-image mode)', () => {
    const items = layoutDocument(doc(80, [{ kind: 'text', text: 'Hello' }, { kind: 'row', cells: [{ text: 'Total' }, { text: '470.00', width: 'auto', align: 'right' }] }]), { rasterAll: true })
    expect(items.map((item) => item.kind)).toEqual(['raster', 'raster'])
    expect(items[1]).toEqual({ kind: 'raster', line: { bold: false, size: 'normal', cells: [{ text: 'Total', align: 'left', x: 0, width: 504 }, { text: '470.00', align: 'right', x: 504, width: 72 }] } })
  })

  it('passes rules, QR (6 dots a square on 80 mm, 5 on 58 mm), images, feed, cut and drawer through', () => {
    const image = { width: 8, height: 1, data: Uint8Array.of(0xff) }
    const blocks: PrintDocument['blocks'] = [{ kind: 'rule' }, { kind: 'qr', data: 'abc' }, { kind: 'image', image }, { kind: 'feed', lines: 2 }, { kind: 'drawer' }, { kind: 'cut' }]
    expect(layoutDocument(doc(80, blocks))).toEqual([{ kind: 'rule' }, { kind: 'qr', data: 'abc', moduleSize: 6 }, { kind: 'image', image, align: 'center' }, { kind: 'feed', lines: 2 }, { kind: 'drawer' }, { kind: 'cut' }])
    expect(layoutDocument(doc(58, blocks))[1]).toEqual({ kind: 'qr', data: 'abc', moduleSize: 5 })
  })

  it('previews a document as plain text', () => {
    const lines = documentToText(doc(58, [{ kind: 'text', text: 'SHOP', align: 'center' }, { kind: 'rule' }, { kind: 'text', text: 'മുളക്' }, { kind: 'qr', data: 'abc' }, { kind: 'feed', lines: 1 }, { kind: 'cut' }]))
    expect(lines).toEqual([`${' '.repeat(14)}SHOP`, '-'.repeat(32), 'മുളക്', '[QR abc]', ''])
  })
})
