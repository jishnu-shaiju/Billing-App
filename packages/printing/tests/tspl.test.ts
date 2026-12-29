import { describe, expect, it, vi } from 'vitest'
import type { Rasterizer } from '../src/encode'
import { buildLabelJob, buildTestLabelJob, LABEL_FONTS, type LabelFont, type LabelProduct } from '../src/labels'
import { blankRaster, getRasterPixel, packBits } from '../src/raster'
import { barcodeRaster, createTsplLabelDriver, cropToInk, encodeTspl, shrinkToFit, tsplBarcode, tsplBitmap, tsplBox, tsplCls, tsplDirection, tsplGap, tsplPrint, tsplSize, tsplText } from '../src/tspl'

const KURTI: LabelProduct = { name: 'Kurti Blue', nameMl: 'കുർത്തി', barcode: 'K100', sellingPrice: 450, mrp: 500, size: 'M', colour: 'Blue' }
const str = (bytes: ArrayLike<number>) => String.fromCharCode(...Array.from(bytes))
/** A rasterizer that draws a solid block 10 dots wide and 6 tall at the left of the line. */
const blockRasterizer = () => vi.fn<Rasterizer>((_line, widthDots) => packBits(widthDots, 30, (x, y) => x < 10 && y >= 4 && y < 10))

type Command = { text: string; data?: Uint8Array }
/** Splits the bytes into commands; a BITMAP's picture is kept apart from its text. */
function commands(bytes: Uint8Array): Command[] {
  const out: Command[] = []
  let at = 0
  while (at < bytes.length) {
    if (str(bytes.subarray(at, at + 7)) === 'BITMAP ') {
      let commas = 0
      let end = at
      while (commas < 5) { if (bytes[end] === 0x2c) commas += 1; end += 1 }
      const text = str(bytes.subarray(at, end))
      const [, , rowBytes, height] = text.slice(7).split(',').map(Number)
      const data = bytes.subarray(end, end + rowBytes * height)
      expect(str(bytes.subarray(end + data.length, end + data.length + 2))).toBe('\r\n')
      out.push({ text, data })
      at = end + data.length + 2
    } else {
      let end = at
      while (!(bytes[end] === 0x0d && bytes[end + 1] === 0x0a)) end += 1
      out.push({ text: str(bytes.subarray(at, end)) })
      at = end + 2
    }
  }
  return out
}

describe('TSPL commands', () => {
  it('are plain text lines ending in CR LF', () => {
    expect(str(tsplSize(50, 25))).toBe('SIZE 50 mm,25 mm\r\n')
    expect(str(tsplSize(50.8, 25.4))).toBe('SIZE 50.8 mm,25.4 mm\r\n')
    expect(str(tsplGap(2))).toBe('GAP 2 mm,0 mm\r\n')
    expect(str(tsplDirection(1))).toBe('DIRECTION 1\r\n')
    expect(str(tsplDirection(0))).toBe('DIRECTION 0\r\n')
    expect(str(tsplCls())).toBe('CLS\r\n')
    expect(str(tsplText(120, 8, 'normal', 'Kurti Blue'))).toBe('TEXT 120,8,"3",0,1,1,"Kurti Blue"\r\n')
    expect(str(tsplBarcode(81, 82, 'code128', 40, 3, 'K100'))).toBe('BARCODE 81,82,"128",40,0,0,3,3,"K100"\r\n')
    expect(str(tsplBarcode(57, 82, 'ean13', 40, 3, '4006381333931'))).toBe('BARCODE 57,82,"EAN13",40,0,0,3,3,"4006381333931"\r\n')
    expect(str(tsplBox(4, 4, 396, 196, 2))).toBe('BOX 4,4,396,196,2\r\n')
    expect(str(tsplPrint(3))).toBe('PRINT 3\r\n')
    expect(str(tsplPrint(0))).toBe('PRINT 1\r\n')
  })

  it('uses the built-in fonts 1 to 5, whose letter boxes are the label’s sizes', () => {
    const fonts: LabelFont[] = ['tiny', 'small', 'normal', 'large', 'huge']
    expect(fonts.map((font) => str(tsplText(0, 0, font, 'a')).split('"')[1])).toEqual(['1', '2', '3', '4', '5'])
    expect(fonts.map((font) => LABEL_FONTS[font])).toEqual([{ width: 8, height: 12 }, { width: 12, height: 20 }, { width: 16, height: 24 }, { width: 24, height: 32 }, { width: 32, height: 48 }])
  })

  it('never lets a quote or an odd letter end the text early', () => {
    expect(str(tsplText(0, 0, 'small', '5" pipe ₹'))).toBe('TEXT 0,0,"2",0,1,1,"5\' pipe ?"\r\n')
  })
})

describe('BITMAP', () => {
  // 10 dots wide, 2 rows; only the first dot of the first row is black.
  const image = packBits(10, 2, (x, y) => x === 0 && y === 0)

  it('sends 0 for a black dot and 1 for white, as TSPL wants, unused bits white', () => {
    const bytes = tsplBitmap(5, 6, image)
    expect(str(bytes.subarray(0, 17))).toBe('BITMAP 5,6,2,2,0,')
    expect([...bytes.subarray(17)]).toEqual([0x7f, 0xff, 0xff, 0xff, 0x0d, 0x0a])
  })

  it('sends 1 for black when the printer reads pictures the other way round', () => {
    expect([...tsplBitmap(5, 6, image, true).subarray(17)]).toEqual([0x80, 0x00, 0x00, 0x00, 0x0d, 0x0a])
  })

  it('does not change the image it was given', () => {
    tsplBitmap(0, 0, image)
    expect([...image.data]).toEqual([0x80, 0x00, 0x00, 0x00])
  })
})

describe('pictures', () => {
  it('cuts an image down to its black part', () => {
    const ink = cropToInk(packBits(40, 30, (x, y) => x >= 5 && x < 15 && y >= 4 && y < 10))
    expect([ink.width, ink.height]).toEqual([10, 6])
    expect(getRasterPixel(ink, 0, 0) && getRasterPixel(ink, 9, 5)).toBe(true)
    expect(cropToInk(blankRaster(40, 30))).toMatchObject({ width: 0, height: 0 })
  })

  it('shrinks an image that is too large for its box, keeping its shape, and never enlarges', () => {
    const big = packBits(40, 20, () => true)
    const small = shrinkToFit(big, 100, 10)
    expect([small.width, small.height]).toEqual([20, 10])
    expect(getRasterPixel(small, 0, 0) && getRasterPixel(small, 19, 9)).toBe(true)
    expect(shrinkToFit(big, 100, 100)).toBe(big)
    // A thin line is still there at half size.
    const line = shrinkToFit(packBits(40, 20, (x) => x === 7), 20, 10)
    expect(getRasterPixel(line, 3, 5)).toBe(true)
  })

  it('draws the bars a whole number of dots wide', () => {
    const image = barcodeRaster({ bars: [2, 1, 1], module: 3, width: 12, height: 4 })
    const row = Array.from({ length: 12 }, (_, x) => (getRasterPixel(image, x, 3) ? '#' : '.')).join('')
    expect(row).toBe('######...###')
  })
})

describe('a label in the printer’s own letters', () => {
  it('is SIZE, GAP, DIRECTION, then CLS, the lines, the barcode and PRINT with the copies', async () => {
    const job = buildLabelJob([{ product: KURTI, copies: 3 }], { shopName: 'Sneha Dresses' })
    const result = await encodeTspl(job)
    expect(str(result.bytes)).toBe([
      'SIZE 50 mm,25 mm',
      'GAP 2 mm,0 mm',
      'DIRECTION 1',
      'REFERENCE 0,0',
      'CLS',
      'TEXT 120,8,"3",0,1,1,"Kurti Blue"',
      // The Malayalam name cannot be printed without a rasterizer: it is left off, not printed as "???????".
      'TEXT 152,60,"2",0,1,1,"M / Blue"',
      'BARCODE 81,82,"128",40,0,0,3,3,"K100"',
      'TEXT 176,124,"2",0,1,1,"K100"',
      'TEXT 12,158,"2",0,1,1,"MRP Rs.500"',
      'TEXT 244,146,"4",0,1,1,"Rs.450"',
      'TEXT 148,180,"1",0,1,1,"Sneha Dresses"',
      'PRINT 3',
      '',
    ].join('\r\n'))
    // Only the Malayalam name lost its letters; "Rs." for "₹" loses nothing.
    expect(result).toMatchObject({ layout: 'text', bitmaps: 0, unprintable: 1 })
  })

  it('prints each product’s label with its own copies', async () => {
    const job = buildLabelJob([{ product: { name: 'Soap', barcode: 'S1', sellingPrice: 30 }, copies: 2 }, { product: { name: 'Rice', barcode: '4006381333931', sellingPrice: 60 }, copies: 5 }])
    const lines = commands((await encodeTspl(job)).bytes).map((c) => c.text)
    expect(lines.filter((line) => /^(SIZE|GAP|DIRECTION)/.test(line)).length).toBe(3)
    expect(lines.filter((line) => /^(CLS|PRINT|BARCODE)/.test(line))).toEqual([
      'CLS', 'BARCODE 86,34,"128",102,0,0,4,4,"S1"', 'PRINT 2',
      'CLS', 'BARCODE 57,34,"EAN13",102,0,0,3,3,"4006381333931"', 'PRINT 5',
    ])
  })

  it('sends nothing for a job with no labels', async () => {
    expect((await encodeTspl(buildLabelJob([]))).bytes.length).toBe(0)
  })

  it('never draws in text mode, even with a rasterizer', async () => {
    const rasterize = blockRasterizer()
    const result = await encodeTspl(buildLabelJob([{ product: KURTI }]), { rasterize, mode: 'text' })
    expect(rasterize).not.toHaveBeenCalled()
    expect(result).toMatchObject({ layout: 'text', bitmaps: 0, unprintable: 1 })
  })

  it('follows the direction, shift and darkness options', async () => {
    const lines = commands((await encodeTspl(buildLabelJob([{ product: { name: 'Soap', barcode: 'S1', sellingPrice: 30 } }]), { direction: 0, shiftMm: { x: 1, y: -0.5 }, density: 20 })).bytes).map((c) => c.text)
    expect(lines.slice(0, 5)).toEqual(['SIZE 50 mm,25 mm', 'GAP 2 mm,0 mm', 'DIRECTION 0', 'REFERENCE 0,0', 'DENSITY 15'])
    expect(lines).toContain('TEXT 176,4,"3",0,1,1,"Soap"')
    expect(lines).toContain('BARCODE 94,30,"128",102,0,0,4,4,"S1"')
  })
})

describe('Malayalam and the rupee sign go out as pictures', () => {
  it('draws only the lines that need it; the rest stay text and the barcode stays a barcode', async () => {
    const rasterize = blockRasterizer()
    const result = await encodeTspl(buildLabelJob([{ product: KURTI }]), { rasterize })
    expect(result).toMatchObject({ layout: 'mixed', bitmaps: 3, unprintable: 0 })
    expect(rasterize.mock.calls.map(([line, width]) => [line.cells[0].text, line.size, width])).toEqual([['കുർത്തി', 'normal', 376], ['MRP ₹500', 'normal', 120], ['₹450', 'double', 240]])
    expect(commands(result.bytes).map((c) => c.text)).toEqual([
      'SIZE 50 mm,25 mm', 'GAP 2 mm,0 mm', 'DIRECTION 1', 'REFERENCE 0,0', 'CLS',
      'TEXT 120,8,"3",0,1,1,"Kurti Blue"',
      'BITMAP 12,34,47,24,0,',
      'TEXT 152,60,"2",0,1,1,"M / Blue"',
      'BARCODE 81,82,"128",54,0,0,3,3,"K100"',
      'TEXT 176,138,"2",0,1,1,"K100"',
      'BITMAP 12,172,15,20,0,',
      'BITMAP 144,160,30,32,0,',
      'PRINT 1',
    ])
  })

  it('places the drawing in its box: centred, to the left or to the right, black as 0 bits', async () => {
    const result = await encodeTspl(buildLabelJob([{ product: KURTI }]), { rasterize: blockRasterizer() })
    const [ml, mrp, price] = commands(result.bytes).filter((c) => c.data)
    const black = (c: Command, rowBytes: number, x: number, y: number) => (c.data![y * rowBytes + (x >> 3)] & (0x80 >> (x & 7))) === 0
    // The 10 × 6 block: centred in 376 × 24 …
    expect([black(ml, 47, 182, 9), black(ml, 47, 183, 9), black(ml, 47, 192, 14), black(ml, 47, 193, 14), black(ml, 47, 183, 8), black(ml, 47, 0, 0)]).toEqual([false, true, true, false, false, false])
    // … at the left of the MRP box, at the right of the price box.
    expect([black(mrp, 15, 0, 7), black(mrp, 15, 9, 12), black(mrp, 15, 10, 12)]).toEqual([true, true, false])
    expect([black(price, 30, 229, 13), black(price, 30, 230, 13), black(price, 30, 239, 18)]).toEqual([false, true, true])
    expect(ml.data!.filter((byte) => byte !== 0xff).length).toBeGreaterThan(0)
  })

  it('sends 1 bits for black with invertBitmap', async () => {
    const result = await encodeTspl(buildLabelJob([{ product: KURTI }]), { rasterize: blockRasterizer(), invertBitmap: true })
    const [ml] = commands(result.bytes).filter((c) => c.data)
    expect(ml.data![0]).toBe(0x00)
    expect((ml.data![9 * 47 + (183 >> 3)] & (0x80 >> (183 & 7))) !== 0).toBe(true)
  })

  it('sends the barcode as a picture when asked, or when the code has a quote in it', async () => {
    const asked = commands((await encodeTspl(buildLabelJob([{ product: { name: 'Soap', barcode: 'S1', sellingPrice: 30 } }]), { barcode: 'bitmap', mode: 'text' })).bytes)
    expect(asked.some((c) => c.text.startsWith('BARCODE'))).toBe(false)
    const picture = asked.find((c) => c.data)!
    // 57 modules of 4 dots = 228 dots, sent in 29 whole bytes; the first bar is 2 modules wide.
    expect(picture.text).toBe('BITMAP 86,34,29,102,0,')
    expect([picture.data![0], picture.data![1]]).toEqual([0x00, 0xf0])
    const quoted = commands((await encodeTspl(buildLabelJob([{ product: { name: 'Pipe', barcode: '5"P', sellingPrice: 30 } }]))).bytes)
    expect(quoted.some((c) => c.text.startsWith('BARCODE'))).toBe(false)
    expect(quoted.filter((c) => c.data).length).toBe(1)
  })
})

describe('the whole label as one picture', () => {
  it('is a single BITMAP the size of the sticker, with the bars drawn in it', async () => {
    const rasterize = blockRasterizer()
    const job = buildLabelJob([{ product: KURTI, copies: 2 }])
    const result = await encodeTspl(job, { rasterize, mode: 'image' })
    expect(result).toMatchObject({ layout: 'image', bitmaps: 1, unprintable: 0 })
    const all = commands(result.bytes)
    expect(all.map((c) => c.text)).toEqual(['SIZE 50 mm,25 mm', 'GAP 2 mm,0 mm', 'DIRECTION 1', 'REFERENCE 0,0', 'CLS', 'BITMAP 0,0,50,200,0,', 'PRINT 2'])
    expect(all[5].data!.length).toBe(50 * 200)
    // Every line was drawn, the plain ones too.
    expect(rasterize.mock.calls.map(([line]) => line.cells[0].text)).toEqual(['Kurti Blue', 'കുർത്തി', 'M / Blue', 'K100', 'MRP ₹500', '₹450'])
    const black = (x: number, y: number) => (all[5].data![y * 50 + (x >> 3)] & (0x80 >> (x & 7))) === 0
    // The barcode starts at x 81 with a bar 2 modules (6 dots) wide, then 1 module of white.
    expect([black(80, 100), black(81, 100), black(86, 100), black(87, 100), black(90, 100)]).toEqual([false, true, true, false, true])
  })

  it('is never wider than a sticker whose width is not a whole number of bytes', async () => {
    const job = buildLabelJob([{ product: KURTI }], { size: { width: 50.8, height: 25.4 } })
    expect(job.widthDots).toBe(406)
    const all = commands((await encodeTspl(job, { rasterize: blockRasterizer(), mode: 'image' })).bytes)
    expect(all.find((c) => c.data)!.text).toBe('BITMAP 0,0,50,203,0,')
  })

  it('falls back to lines when there is no rasterizer', async () => {
    const result = await encodeTspl(buildLabelJob([{ product: KURTI }]), { mode: 'image' })
    expect(result.layout).toBe('text')
    expect(str(result.bytes)).toContain('BARCODE 81,')
  })
})

describe('nothing is printed off the sticker', () => {
  const PRODUCTS: LabelProduct[] = [
    KURTI,
    { name: 'Cotton Kurti Blue Printed Full Sleeve Long With Embroidery Work', nameMl: 'നീല കോട്ടൺ കുർത്തി പ്രിന്റഡ് ഫുൾ സ്ലീവ്', barcode: '4006381333931', sellingPrice: 123456.5, mrp: 234567.75, size: 'XXXL', colour: 'Navy Blue With White' },
    { name: 'തക്കാളി', barcode: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', sellingPrice: 40 },
  ]
  const CELL: Record<string, number> = { '1': 8, '2': 12, '3': 16, '4': 24, '5': 32 }
  const CELL_HEIGHT: Record<string, number> = { '1': 12, '2': 20, '3': 24, '4': 32, '5': 48 }

  it('for 50×25, 40×30, 38×25 and odd sizes, in every mode', async () => {
    for (const [width, height] of [[50, 25], [40, 30], [38, 25], [50.8, 25.4], [25, 15], [15, 10]]) {
      for (const mode of ['elements', 'image', 'text'] as const) {
        for (const kind of ['barcode', 'shelf'] as const) {
          const job = buildLabelJob(PRODUCTS.map((product) => ({ product })), { kind, size: { width, height }, shopName: 'Sneha Dresses' })
          const test = buildTestLabelJob({ size: { width, height } })
          for (const each of [job, test]) {
            const result = await encodeTspl(each, { rasterize: blockRasterizer(), mode })
            const where = `${width}×${height} ${mode} ${kind}`
            for (const c of commands(result.bytes)) {
              const args = c.text.replace(/^\w+ /, '').split(',')
              if (c.text.startsWith('TEXT ')) {
                const font = args[2].replace(/"/g, '')
                const content = c.text.slice(c.text.indexOf('1,1,"') + 5, -1)
                expect(Number(args[0]) + content.length * CELL[font], `${where} ${c.text}`).toBeLessThanOrEqual(each.widthDots)
                expect(Number(args[1]) + CELL_HEIGHT[font], `${where} ${c.text}`).toBeLessThanOrEqual(each.heightDots)
              } else if (c.text.startsWith('BITMAP ')) {
                expect(Number(args[0]) + Number(args[2]) * 8, `${where} ${c.text}`).toBeLessThanOrEqual(each.widthDots)
                expect(Number(args[1]) + Number(args[3]), `${where} ${c.text}`).toBeLessThanOrEqual(each.heightDots)
              } else if (c.text.startsWith('BARCODE ')) {
                // Room for the printer's own Code 128 to be two symbols longer than the shortest form.
                const modules = args[2] === '"EAN13"' ? 95 : 11 * (args[8].length - 2 + 2 + 2) + 13
                expect(Number(args[0]) + modules * Number(args[6]), `${where} ${c.text}`).toBeLessThanOrEqual(each.widthDots)
                expect(Number(args[1]) + Number(args[3]), `${where} ${c.text}`).toBeLessThanOrEqual(each.heightDots)
              } else if (c.text.startsWith('BOX ')) {
                expect(Number(args[2]), where).toBeLessThanOrEqual(each.widthDots)
                expect(Number(args[3]), where).toBeLessThanOrEqual(each.heightDots)
              }
            }
          }
        }
      }
    }
  })
})

describe('the driver', () => {
  it('is a label driver that builds the same bytes', async () => {
    const driver = createTsplLabelDriver({ direction: 0 })
    expect(driver).toMatchObject({ kind: 'label', language: 'tspl', name: 'TSPL label printer' })
    const job = buildLabelJob([{ product: KURTI, copies: 4 }])
    expect(str(await driver.build(job))).toBe(str((await encodeTspl(job, { direction: 0 })).bytes))
    expect((await driver.encode(job)).layout).toBe('text')
    expect(createTsplLabelDriver({ name: 'Hirobot' }).name).toBe('Hirobot')
  })
})
