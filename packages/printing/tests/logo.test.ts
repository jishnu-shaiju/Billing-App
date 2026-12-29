import { describe, expect, it } from 'vitest'
import { encodeDocument } from '../src/encode'
import { rasterToEscPos } from '../src/escpos'
import { LOGO_MAX_HEIGHT_DOTS, logoSize, logoToRaster } from '../src/logo'
import { getRasterPixel } from '../src/raster'
import { buildReceipt } from '../src/receipt'

/** RGBA pixels from rows of letters: '#' black, '.' white, ' ' see-through, 'r' red, 'y' yellow, 'g' mid grey. */
const COLOURS: Record<string, number[]> = { '#': [0, 0, 0, 255], '.': [255, 255, 255, 255], ' ': [0, 0, 0, 0], r: [220, 30, 30, 255], y: [255, 235, 60, 255], g: [128, 128, 128, 255] }
function rgba(rows: string[]) {
  const width = rows[0].length
  const pixels = new Uint8ClampedArray(width * rows.length * 4)
  rows.forEach((row, y) => [...row].forEach((ch, x) => pixels.set(COLOURS[ch], (y * width + x) * 4)))
  return { pixels, width, height: rows.length }
}
const show = (image: { width: number; height: number; data: Uint8Array }) =>
  Array.from({ length: image.height }, (_, y) => Array.from({ length: image.width }, (_, x) => (getRasterPixel(image, x, y) ? '#' : '.')).join(''))

describe('the size a logo is printed at', () => {
  it('fits the box in proportion', () => {
    expect(logoSize(384, 384, 384)).toEqual({ width: 200, height: 200 })
    expect(logoSize(384, 96, 384)).toEqual({ width: 384, height: 96 })
    expect(logoSize(384, 96, 256)).toEqual({ width: 256, height: 64 })
    expect(logoSize(100, 384, 384)).toEqual({ width: 52, height: LOGO_MAX_HEIGHT_DOTS })
  })
  it('never makes a small logo bigger', () => {
    expect(logoSize(60, 40, 384)).toEqual({ width: 60, height: 40 })
  })
  it('refuses a picture with no size', () => {
    expect(() => logoSize(0, 10, 384)).toThrow(/empty/)
  })
})

describe('logo pixels -> dots', () => {
  it('black prints, white and see-through pixels do not', () => {
    const { pixels, width, height } = rgba(['#.# ', ' ##.'])
    expect(show(logoToRaster(pixels, width, height))).toEqual(['#.#.', '.##.'])
  })
  it('a see-through pixel is white paper whatever colour is under it', () => {
    // Black with no opacity: an exported logo's empty corner.
    expect(show(logoToRaster([0, 0, 0, 0, 0, 0, 0, 255], 2, 1))).toEqual(['.#'])
    // Half see-through black is mid grey on white: it prints.
    expect(show(logoToRaster([0, 0, 0, 128, 0, 0, 0, 255], 2, 1))).toEqual(['##'])
  })
  it('mid colours print solid, pale ones drop out', () => {
    const { pixels, width, height } = rgba(['rgy#'])
    expect(show(logoToRaster(pixels, width, height))).toEqual(['##.#'])
    expect(show(logoToRaster(pixels, width, height, { threshold: 100 }))).toEqual(['#..#'])
  })
  it('makes it smaller by averaging, so a thin line is not lost', () => {
    // A 1-pixel line in a 4-pixel block: plain sampling of every 4th pixel would miss it.
    const { pixels, width, height } = rgba(['.##.....', '.##.....', '.##.....', '.##.....'])
    expect(show(logoToRaster(pixels, width, height, { width: 2, height: 1 }))).toEqual(['#.'])
  })
  it('cuts blank rows off the top and bottom', () => {
    const { pixels, width, height } = rgba(['....', '.##.', '....', '....'])
    const image = logoToRaster(pixels, width, height)
    expect(image.height).toBe(1)
    expect(show(image)).toEqual(['.##.'])
  })
  it('an all-white picture is 0 rows tall and prints nothing', () => {
    const { pixels, width, height } = rgba(['..', '  '])
    const image = logoToRaster(pixels, width, height)
    expect(image.height).toBe(0)
    expect(rasterToEscPos(image).length).toBe(0)
  })
  it('centres on the paper when given its width', () => {
    const { pixels, width, height } = rgba(['##'])
    const image = logoToRaster(pixels, width, height, { paperDots: 8 })
    expect(image.width).toBe(8)
    expect(show(image)).toEqual(['...##...'])
  })
  it('keeps to the size asked for and the bytes the raster command needs', () => {
    const size = logoSize(384, 384, 384)
    const pixels = new Uint8ClampedArray(384 * 384 * 4).fill(0)
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255
    const image = logoToRaster(pixels, 384, 384, size)
    expect([image.width, image.height]).toEqual([200, 200])
    expect(image.data.length).toBe(25 * 200)
    expect(image.data.every((byte) => byte === 0xff)).toBe(true)
    // GS v 0, 25 bytes a row, 200 rows.
    expect([...rasterToEscPos(image).subarray(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0x00, 25, 0, 200, 0])
  })
  it('rejects empty or cut-short pixels', () => {
    expect(() => logoToRaster([], 0, 0)).toThrow(/empty/)
    expect(() => logoToRaster([0, 0, 0, 255], 2, 2)).toThrow(/incomplete/)
  })
})

describe('a receipt with the logo', () => {
  const bill = { billNumber: 'A-1', date: '2026-12-29T10:00:00', lines: [{ name: 'Soap', quantity: 1, unitPrice: 30, total: 30 }], total: 30, amountReceived: 30, paymentMethod: 'cash' }
  it('is the same receipt with the picture sent first, in the middle of the paper', async () => {
    const { pixels, width, height } = rgba(['########', '########'])
    const logo = logoToRaster(pixels, width, height)
    const plain = await encodeDocument(buildReceipt(bill, { name: 'Sneha Dresses' }, { language: 'en' }))
    const withLogo = await encodeDocument(buildReceipt(bill, { name: 'Sneha Dresses' }, { language: 'en', logo }))
    // ESC @, then GS v 0 with 72 bytes a row (576 dots) and 2 rows, then the rows.
    expect([...withLogo.bytes.subarray(0, 10)]).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, 72, 0, 2, 0])
    const row = withLogo.bytes.subarray(10, 10 + 72)
    // 8 dots centred in 576: bytes 35 and 36 hold them (284..291).
    expect([row[34], row[35], row[36], row[37]]).toEqual([0, 0x0f, 0xf0, 0])
    expect(withLogo.bytes.length).toBe(plain.bytes.length + 8 + 72 * 2)
    expect(withLogo.unprintableLines).toBe(0)
  })
})
