import { describe, expect, it } from 'vitest'
import {
  blankRaster, getRasterPixel, packBits, placeOnPaper, QR_QUIET_SQUARES, qrMatrix, qrSvg, qrToRaster, rasterRowBytes,
  rgbaToRaster, ruleRaster, stackRasters, trimBlankRows,
} from '../src/raster'

/** RGBA pixels from rows of '#' (black) and '.' (white). */
function rgba(rows: string[], alpha = 255) {
  const width = rows[0].length
  const pixels = new Uint8ClampedArray(width * rows.length * 4)
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const v = ch === '#' ? 0 : 255
    pixels.set([v, v, v, alpha], (y * width + x) * 4)
  }))
  return { pixels, width, height: rows.length }
}
const draw = (rows: string[]) => packBits(rows[0].length, rows.length, (x, y) => rows[y][x] === '#')
const show = (image: { width: number; height: number; data: Uint8Array }) =>
  Array.from({ length: image.height }, (_, y) => Array.from({ length: image.width }, (_, x) => (getRasterPixel(image, x, y) ? '#' : '.')).join(''))

describe('packing bits', () => {
  it('one bit per pixel, row by row, most significant bit first, rows padded to whole bytes', () => {
    const image = draw(['#.........#', '.#########.'])
    expect(rasterRowBytes(11)).toBe(2)
    expect([...image.data]).toEqual([0b10000000, 0b00100000, 0b01111111, 0b11000000])
    expect(getRasterPixel(image, 10, 0)).toBe(true)
    expect(getRasterPixel(image, 11, 0)).toBe(false)
    expect(getRasterPixel(image, -1, 0)).toBe(false)
  })
  it('a blank image is all zero bytes', () => {
    expect([...blankRaster(9, 2).data]).toEqual([0, 0, 0, 0])
  })
})

describe('canvas pixels -> 1 bit', () => {
  it('black pixels become set bits', () => {
    const { pixels, width, height } = rgba(['#.........#', '.#########.'])
    expect([...rgbaToRaster(pixels, width, height).data]).toEqual([0b10000000, 0b00100000, 0b01111111, 0b11000000])
  })
  it('treats transparent pixels as white', () => {
    const { pixels, width, height } = rgba(['#.', '##'], 0)
    expect([...rgbaToRaster(pixels, width, height).data]).toEqual([0, 0])
  })
  it('grey anti-aliased edges below the threshold print black', () => {
    const pixels = [100, 100, 100, 255, 200, 200, 200, 255]
    expect(rgbaToRaster(pixels, 2, 1).data[0]).toBe(0b10000000)
    expect(rgbaToRaster(pixels, 2, 1, 210).data[0]).toBe(0b11000000)
    expect(rgbaToRaster(pixels, 2, 1, 50).data[0]).toBe(0)
  })
  it('weighs colours by how bright they look (red is darker than green)', () => {
    // Pure red has luminance 76, pure green 150: with the threshold at 100 only red prints.
    expect(rgbaToRaster([255, 0, 0, 255, 0, 255, 0, 255], 2, 1, 100).data[0]).toBe(0b10000000)
  })
  it('rejects empty or truncated images', () => {
    expect(() => rgbaToRaster([], 0, 0)).toThrow(/empty/)
    expect(() => rgbaToRaster([0, 0, 0, 255], 2, 2)).toThrow(/incomplete/)
  })
})

describe('trimming and placing', () => {
  it('trims blank rows at the top and bottom to save paper, and keeps blank rows inside', () => {
    expect(show(trimBlankRows(draw(['........', '...#....', '........', '#.......', '........'])))).toEqual(['...#....', '........', '#.......'])
  })
  it('a blank image trims to no rows', () => {
    expect(trimBlankRows(draw(['....', '....'])).height).toBe(0)
  })
  it('places an image left, centre or right on the paper', () => {
    const dot = draw(['##'])
    expect(show(placeOnPaper(dot, 8))).toEqual(['##......'])
    expect(show(placeOnPaper(dot, 8, 'center'))).toEqual(['...##...'])
    expect(show(placeOnPaper(dot, 8, 'right'))).toEqual(['......##'])
  })
  it('cuts an image wider than the paper at the edge, so a row is never too long', () => {
    const placed = placeOnPaper(draw(['#.#.#.#.#.#.']), 8)
    expect(placed.width).toBe(8)
    expect(show(placed)).toEqual(['#.#.#.#.'])
  })
  it('stacks images one under the other at the paper width', () => {
    const stacked = stackRasters([draw(['#...']), draw(['.#......', '..#.....'])], 8)
    expect(show(stacked)).toEqual(['#.......', '.#......', '..#.....'])
  })
  it('a rule is a black band with white above and below', () => {
    expect(show(ruleRaster(4, 1, 1))).toEqual(['....', '####', '....'])
  })
})

describe('QR code as an image', () => {
  const link = 'upi://pay?pa=shop%40okaxis&pn=Shop&am=100.00&cu=INR&tn=INV-1'
  it('is square: (modules + quiet zone) x dots per module', () => {
    const { size } = qrMatrix(link)
    const image = qrToRaster(link, 6, 576)
    expect(image.width).toBe((size + QR_QUIET_SQUARES * 2) * 6)
    expect(image.height).toBe(image.width)
  })
  it('draws each module as a block of dots, with a white border', () => {
    const { size, dark } = qrMatrix(link)
    const image = qrToRaster(link, 4, 576)
    for (const [row, col] of [[0, 0], [1, 1], [3, 3], [size - 1, 0], [7, 7], [10, 12]]) {
      const x = (col + QR_QUIET_SQUARES) * 4
      const y = (row + QR_QUIET_SQUARES) * 4
      expect(getRasterPixel(image, x, y)).toBe(dark(row, col))
      expect(getRasterPixel(image, x + 3, y + 3)).toBe(dark(row, col))
    }
    // Finder pattern corner is dark; the quiet zone is white.
    expect(getRasterPixel(image, QR_QUIET_SQUARES * 4, QR_QUIET_SQUARES * 4)).toBe(true)
    expect(getRasterPixel(image, 0, 0)).toBe(false)
    expect(getRasterPixel(image, image.width - 1, image.height - 1)).toBe(false)
  })
  it('uses smaller squares rather than run off narrow paper', () => {
    const image = qrToRaster(link, 12, 384)
    expect(image.width).toBeLessThanOrEqual(384)
    expect(image.width % (qrMatrix(link).size + QR_QUIET_SQUARES * 2)).toBe(0)
  })
  it('makes a QR as SVG for the screen', () => {
    const svg = qrSvg('upi://pay?pa=shop@okaxis&am=100.00')
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 \d+ \d+"/)
    expect(svg).toContain('<path d="M')
  })
})
