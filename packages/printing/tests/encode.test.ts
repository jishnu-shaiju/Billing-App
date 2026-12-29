import { describe, expect, it, vi } from 'vitest'
import { encodeDocument, type Rasterizer } from '../src/encode'
import { escPosQr } from '../src/escpos'
import type { PrintDocument, RasterLine } from '../src/layout'
import { packBits, placeOnPaper, qrToRaster, ruleRaster } from '../src/raster'
import { createEscPosDriver, printJob, receiptCopies } from '../src/driver'

const INIT = [0x1b, 0x40]
const FEED_AND_CUT = [0x1b, 0x64, 4, 0x1d, 0x56, 0x00]
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))
const includes = (bytes: Uint8Array, part: ArrayLike<number>) => {
  outer: for (let i = 0; i + part.length <= bytes.length; i += 1) {
    for (let j = 0; j < part.length; j += 1) if (bytes[i + j] !== part[j]) continue outer
    return true
  }
  return false
}
/** A rasterizer that returns a full-width image 2 rows tall with the first dot black. */
const fakeRasterizer = () => vi.fn<Rasterizer>((_line, widthDots) => packBits(widthDots, 2, (x, y) => x === 0 && y === 0))

describe('ASCII documents print as text', () => {
  it('sets alignment, bold and size only when they change, and ends with feed + cut', async () => {
    const doc: PrintDocument = { paperWidth: 80, blocks: [
      { kind: 'text', text: 'SHOP', align: 'center', bold: true, size: 'double' },
      { kind: 'text', text: 'Main Road', align: 'center' },
      { kind: 'text', text: 'a' },
      { kind: 'cut' },
    ] }
    const result = await encodeDocument(doc)
    expect([...result.bytes]).toEqual([
      ...INIT,
      0x1b, 0x61, 1, 0x1b, 0x45, 1, 0x1d, 0x21, 0x11, ...ascii('SHOP\n'),
      0x1b, 0x45, 0, 0x1d, 0x21, 0x00, ...ascii('Main Road\n'),
      0x1b, 0x61, 0, ...ascii('a\n'),
      ...FEED_AND_CUT,
    ])
    expect(result).toMatchObject({ layout: 'text', rasterLines: 0, unprintableLines: 0 })
  })

  it('never calls the rasterizer for an ASCII document, in either mode', async () => {
    const rasterize = fakeRasterizer()
    const doc: PrintDocument = { paperWidth: 80, blocks: [{ kind: 'text', text: 'Total ₹470.00' }, { kind: 'rule' }, { kind: 'cut' }] }
    const lines = await encodeDocument(doc, { rasterize })
    const image = await encodeDocument(doc, { rasterize, mode: 'image' })
    expect(rasterize).not.toHaveBeenCalled()
    expect(image.layout).toBe('text')
    expect([...image.bytes]).toEqual([...lines.bytes])
    expect([...lines.bytes]).toEqual([...INIT, ...ascii('Total Rs.470.00\n'), ...ascii(`${'-'.repeat(48)}\n`), ...FEED_AND_CUT])
  })

  it('a rule is as wide as the paper: 48 dashes on 80 mm, 32 on 58 mm', async () => {
    const { bytes } = await encodeDocument({ paperWidth: 58, blocks: [{ kind: 'rule' }] })
    expect([...bytes]).toEqual([...INIT, ...ascii(`${'-'.repeat(32)}\n`)])
  })

  it('feeds lines and resets the style at the end', async () => {
    const { bytes } = await encodeDocument({ paperWidth: 80, blocks: [{ kind: 'text', text: 'x', bold: true }, { kind: 'feed', lines: 2 }] })
    expect([...bytes]).toEqual([...INIT, 0x1b, 0x45, 1, ...ascii('x\n'), 0x1b, 0x64, 2, 0x1b, 0x45, 0])
  })

  it('opens the drawer where the document says', async () => {
    const { bytes } = await encodeDocument({ paperWidth: 80, blocks: [{ kind: 'drawer' }, { kind: 'text', text: 'x' }] })
    expect([...bytes]).toEqual([...INIT, 0x1b, 0x70, 0x00, 25, 250, ...ascii('x\n')])
  })
})

describe('Malayalam lines go through the rasterizer', () => {
  const doc = (paperWidth: 58 | 80): PrintDocument => ({ paperWidth, blocks: [
    { kind: 'text', text: 'SHOP', align: 'center', bold: true },
    { kind: 'text', text: 'മുളക്', align: 'center', bold: true },
    { kind: 'row', cells: [{ text: 'Total / ആകെ' }, { text: '₹470.00', width: 'auto', align: 'right' }] },
    { kind: 'text', text: 'Thank you' },
    { kind: 'cut' },
  ] })

  it('calls it once per such line with the line and the paper width in dots (576 / 384)', async () => {
    for (const [paperWidth, dots] of [[80, 576], [58, 384]] as const) {
      const rasterize = fakeRasterizer()
      const result = await encodeDocument(doc(paperWidth), { rasterize })
      expect(rasterize).toHaveBeenCalledTimes(2)
      expect(rasterize.mock.calls[0]).toEqual([{ cells: [{ text: 'മുളക്', align: 'center', x: 0, width: dots }], bold: true, size: 'normal' } satisfies RasterLine, dots])
      expect(rasterize.mock.calls[1][0].cells.map((cell) => cell.text)).toEqual(['Total / ആകെ', '₹470.00'])
      expect(rasterize.mock.calls[1][1]).toBe(dots)
      expect(result).toMatchObject({ layout: 'mixed', rasterLines: 2, unprintableLines: 0 })
    }
  })

  it('sends the image as GS v 0 in the line\'s place, between the text lines', async () => {
    const { bytes } = await encodeDocument(doc(80), { rasterize: fakeRasterizer() })
    const image = [0x1d, 0x76, 0x30, 0x00, 72, 0, 2, 0, 0x80, ...new Array(143).fill(0)]
    expect([...bytes]).toEqual([
      ...INIT,
      0x1b, 0x61, 1, 0x1b, 0x45, 1, ...ascii('SHOP\n'),
      0x1b, 0x61, 0, 0x1b, 0x45, 0, ...image,
      ...image,
      ...ascii('Thank you\n'),
      ...FEED_AND_CUT,
    ])
  })

  it('waits for a rasterizer that answers later', async () => {
    const rasterize: Rasterizer = async (_line, widthDots) => packBits(widthDots, 1, () => true)
    const { bytes, rasterLines } = await encodeDocument({ paperWidth: 58, blocks: [{ kind: 'text', text: 'മുളക്' }] }, { rasterize })
    expect(rasterLines).toBe(1)
    expect([...bytes]).toEqual([...INIT, 0x1d, 0x76, 0x30, 0x00, 48, 0, 1, 0, ...new Array(48).fill(0xff)])
  })

  it('an image narrower or wider than the paper is fitted to it', async () => {
    const narrow = await encodeDocument({ paperWidth: 80, blocks: [{ kind: 'text', text: 'മുളക്' }] }, { rasterize: () => packBits(8, 1, () => true) })
    expect([...narrow.bytes.subarray(2, 10)]).toEqual([0x1d, 0x76, 0x30, 0x00, 72, 0, 1, 0])
    const wide = await encodeDocument({ paperWidth: 58, blocks: [{ kind: 'text', text: 'മുളക്' }] }, { rasterize: () => packBits(1000, 1, () => true) })
    expect([...wide.bytes.subarray(2, 10)]).toEqual([0x1d, 0x76, 0x30, 0x00, 48, 0, 1, 0])
    expect(wide.bytes).toHaveLength(2 + 8 + 48)
  })

  it('refuses a broken image from the rasterizer', async () => {
    await expect(encodeDocument({ paperWidth: 80, blocks: [{ kind: 'text', text: 'മുളക്' }] }, { rasterize: () => ({ width: 576, height: 4, data: new Uint8Array(10) }) })).rejects.toThrow(/incomplete/)
  })

  it('without a rasterizer the line is printed with "?" (and no rupee sign) and counted, so the app can warn', async () => {
    const result = await encodeDocument({ paperWidth: 58, blocks: [{ kind: 'text', text: 'മുളക് x' }, { kind: 'row', cells: [{ text: 'ആകെ' }, { text: '₹470.00', width: 'auto', align: 'right' }] }] })
    expect(result).toMatchObject({ layout: 'text', rasterLines: 0, unprintableLines: 2 })
    expect([...result.bytes]).toEqual([...INIT, ...ascii('????? x\n'), ...ascii(`???${' '.repeat(23)}470.00\n`)])
  })
})

describe('whole receipt as one image', () => {
  const doc: PrintDocument = { paperWidth: 58, blocks: [
    { kind: 'text', text: 'SHOP', align: 'center' },
    { kind: 'rule' },
    { kind: 'text', text: 'മുളക്' },
    { kind: 'feed', lines: 1 },
    { kind: 'cut' },
  ] }

  it('draws every text line (ASCII too) and sends one image, then the cut', async () => {
    const rasterize = fakeRasterizer()
    const result = await encodeDocument(doc, { rasterize, mode: 'image' })
    expect(rasterize).toHaveBeenCalledTimes(2)
    expect(rasterize.mock.calls[0][0].cells[0]).toEqual({ text: 'SHOP', align: 'center', x: 0, width: 384 })
    expect(result).toMatchObject({ layout: 'image', rasterLines: 2 })
    const rows = 2 + ruleRaster(384).height + 2 + 30
    expect([...result.bytes.subarray(0, 10)]).toEqual([...INIT, 0x1d, 0x76, 0x30, 0x00, 48, 0, rows, 0])
    expect(result.bytes).toHaveLength(2 + 8 + rows * 48 + FEED_AND_CUT.length)
    expect([...result.bytes.subarray(-6)]).toEqual(FEED_AND_CUT)
    // No printer text in between.
    expect(includes(result.bytes, ascii('SHOP'))).toBe(false)
  })

  it('falls back to lines when there is no rasterizer', async () => {
    const result = await encodeDocument(doc, { mode: 'image' })
    expect(result).toMatchObject({ layout: 'text', unprintableLines: 1 })
    expect(includes(result.bytes, ascii('SHOP\n'))).toBe(true)
  })
})

describe('QR, images, cut', () => {
  const link = 'upi://pay?pa=shop%40okaxis&pn=Shop&am=4.00&cu=INR&tn=INV-1'

  it('prints the QR as a centred image by default', async () => {
    for (const [paperWidth, dots, squareDots] of [[80, 576, 6], [58, 384, 5]] as const) {
      const { bytes } = await encodeDocument({ paperWidth, blocks: [{ kind: 'qr', data: link }] })
      const qr = placeOnPaper(qrToRaster(link, squareDots, dots), dots, 'center')
      expect([...bytes.subarray(2, 10)]).toEqual([0x1d, 0x76, 0x30, 0x00, dots / 8, 0, qr.height & 0xff, qr.height >> 8])
      expect([...bytes.subarray(10)]).toEqual([...qr.data])
    }
  })

  it('can ask the printer to make the QR itself', async () => {
    const { bytes } = await encodeDocument({ paperWidth: 80, blocks: [{ kind: 'qr', data: link }] }, { qr: 'native' })
    expect([...bytes]).toEqual([...INIT, 0x1b, 0x61, 1, ...escPosQr(link, 6), 0x1b, 0x61, 0])
  })

  it('prints a logo image centred', async () => {
    const logo = packBits(16, 1, () => true)
    const { bytes } = await encodeDocument({ paperWidth: 58, blocks: [{ kind: 'image', image: logo }] })
    const row = new Array(48).fill(0)
    row[23] = 0xff
    row[24] = 0xff
    expect([...bytes]).toEqual([...INIT, 0x1d, 0x76, 0x30, 0x00, 48, 0, 1, 0, ...row])
  })

  it('images are sent in bands when asked', async () => {
    const { bytes } = await encodeDocument({ paperWidth: 58, blocks: [{ kind: 'image', image: packBits(384, 5, () => true) }] }, { bandHeight: 2 })
    expect(bytes).toHaveLength(2 + 3 * 8 + 5 * 48)
  })

  it('each cut feeds and cuts', async () => {
    const { bytes } = await encodeDocument({ paperWidth: 80, blocks: [{ kind: 'text', text: 'a' }, { kind: 'cut' }, { kind: 'text', text: 'b' }, { kind: 'cut' }] })
    expect([...bytes]).toEqual([...INIT, ...ascii('a\n'), ...FEED_AND_CUT, ...ascii('b\n'), ...FEED_AND_CUT])
  })
})

describe('printer driver and transport', () => {
  it('the ESC/POS driver builds bytes for its own paper width', async () => {
    const driver = createEscPosDriver({ paperWidth: 58 })
    expect(driver).toMatchObject({ kind: 'receipt', name: 'ESC/POS 58 mm', paperWidth: 58, widthDots: 384 })
    // A document made for 80 mm is laid out again for the driver's 58 mm.
    const bytes = await driver.build({ paperWidth: 80, blocks: [{ kind: 'rule' }] })
    expect([...bytes]).toEqual([...INIT, ...ascii(`${'-'.repeat(32)}\n`)])
    expect([...driver.drawerKick()]).toEqual([0x1b, 0x40, 0x1b, 0x70, 0x00, 25, 250])
    expect(createEscPosDriver().paperWidth).toBe(80)
  })

  it('passes the rasterizer on and reports how the document was printed', async () => {
    const rasterize = fakeRasterizer()
    const result = await createEscPosDriver({ rasterize }).encode({ paperWidth: 80, blocks: [{ kind: 'text', text: 'മുളക്' }] })
    expect(rasterize).toHaveBeenCalledWith(expect.anything(), 576)
    expect(result.layout).toBe('mixed')
  })

  it('sends the same bytes once per copy', async () => {
    const sent: Uint8Array[] = []
    const transport = { send: async (bytes: Uint8Array) => void sent.push(bytes) }
    const bytes = await printJob(transport, createEscPosDriver(), { paperWidth: 80, blocks: [{ kind: 'text', text: 'a' }, { kind: 'cut' }] }, 2)
    expect(sent).toHaveLength(2)
    expect(sent[0]).toBe(bytes)
    expect([...sent[1]]).toEqual([...INIT, ...ascii('a\n'), ...FEED_AND_CUT])
  })

  it('a failed send is reported, not swallowed', async () => {
    const transport = { send: async () => { throw new Error('Printer is off') } }
    await expect(printJob(transport, createEscPosDriver(), { paperWidth: 80, blocks: [{ kind: 'cut' }] })).rejects.toThrow('Printer is off')
  })

  it('copies are 1 to 3', () => {
    expect([receiptCopies(2), receiptCopies(0), receiptCopies(9), receiptCopies('3'), receiptCopies(undefined), receiptCopies('x')]).toEqual([2, 1, 3, 3, 1, 1])
  })
})
