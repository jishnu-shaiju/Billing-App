import { describe, expect, it } from 'vitest'
import {
  alignBytes, boldBytes, concatBytes, drawerKickBytes, ESC_INIT, escPosQr, feedBytes, FEED_AND_CUT, isPrintableAscii,
  OPEN_CASH_DRAWER, rasterToEscPos, sizeBytes, sizeWidthScale, textLineBytes,
} from '../src/escpos'
import { packBits } from '../src/raster'
import { paperColumns, paperDots, normalizePaperWidth, CHAR_WIDTH_DOTS } from '../src/paper'

describe('paper sizes', () => {
  it('80 mm is 576 dots and 48 columns; 58 mm is 384 dots and 32 columns', () => {
    expect([paperDots(80), paperDots(58), paperDots()]).toEqual([576, 384, 576])
    expect([paperColumns(80), paperColumns(58), paperColumns()]).toEqual([48, 32, 48])
    expect(paperDots(80) / paperColumns(80)).toBe(CHAR_WIDTH_DOTS)
    expect(paperDots(58) / paperColumns(58)).toBe(CHAR_WIDTH_DOTS)
  })
  it('anything that is not 58 is 80', () => {
    expect([normalizePaperWidth(58), normalizePaperWidth('58'), normalizePaperWidth(80), normalizePaperWidth(undefined), normalizePaperWidth(72)]).toEqual([58, 58, 80, 80, 80])
  })
})

describe('ESC/POS commands', () => {
  it('init, align, bold, size and feed are the standard bytes', () => {
    expect([...ESC_INIT]).toEqual([0x1b, 0x40])
    expect([...alignBytes('left'), ...alignBytes('center'), ...alignBytes('right')]).toEqual([0x1b, 0x61, 0, 0x1b, 0x61, 1, 0x1b, 0x61, 2])
    expect([...boldBytes(true), ...boldBytes(false)]).toEqual([0x1b, 0x45, 1, 0x1b, 0x45, 0])
    expect([...sizeBytes('normal')]).toEqual([0x1d, 0x21, 0x00])
    expect([...sizeBytes('tall')]).toEqual([0x1d, 0x21, 0x01])
    expect([...sizeBytes('wide')]).toEqual([0x1d, 0x21, 0x10])
    expect([...sizeBytes('double')]).toEqual([0x1d, 0x21, 0x11])
    expect([...feedBytes(3)]).toEqual([0x1b, 0x64, 3])
    expect([...feedBytes(999)]).toEqual([0x1b, 0x64, 255])
  })

  it('cut feeds 4 lines past the cutter, then cuts (ESC d 4, GS V 0)', () => {
    expect([...FEED_AND_CUT]).toEqual([0x1b, 0x64, 4, 0x1d, 0x56, 0x00])
  })

  it('pulses drawer pin 2 (ESC p 0 25 250)', () => {
    expect([...OPEN_CASH_DRAWER]).toEqual([0x1b, 0x70, 0x00, 25, 250])
    expect([...drawerKickBytes()]).toEqual([0x1b, 0x40, 0x1b, 0x70, 0x00, 25, 250])
  })

  it('wide and double text takes two columns per character', () => {
    expect([sizeWidthScale('normal'), sizeWidthScale('tall'), sizeWidthScale('wide'), sizeWidthScale('double'), sizeWidthScale(undefined)]).toEqual([1, 1, 2, 2, 1])
  })

  it('a text line is its ASCII bytes and a line feed', () => {
    expect([...textLineBytes('SHOP')]).toEqual([0x53, 0x48, 0x4f, 0x50, 0x0a])
    expect([...textLineBytes('')]).toEqual([0x0a])
  })

  it('replaces characters the printer font cannot show', () => {
    expect(String.fromCharCode(...textLineBytes('മുളക് x'))).toBe('????? x\n')
    expect(isPrintableAscii('Total 470.00 ~')).toBe(true)
    expect(isPrintableAscii('₹470')).toBe(false)
    expect(isPrintableAscii('മുളക്')).toBe(false)
    expect(isPrintableAscii('a\tb')).toBe(false)
  })

  it('joins byte parts', () => {
    expect([...concatBytes([[1, 2], Uint8Array.of(3), []])]).toEqual([1, 2, 3])
  })
})

describe('image -> GS v 0 raster command', () => {
  it('sends the header (bytes per row, rows; low byte first) and the rows as they are', () => {
    const image = packBits(11, 2, (x, y) => (y === 0 ? x === 0 || x === 10 : x > 0 && x < 10))
    expect([...rasterToEscPos(image)]).toEqual([
      0x1d, 0x76, 0x30, 0x00, 2, 0, 2, 0, // GS v 0, 2 bytes x 2 rows
      0b10000000, 0b00100000,
      0b01111111, 0b11000000,
    ])
  })

  it('a full-width receipt row is 72 bytes (576 dots); 48 bytes on 58 mm', () => {
    expect([...rasterToEscPos(packBits(576, 1, (x) => x === 0)).subarray(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0, 72, 0, 1, 0])
    expect([...rasterToEscPos(packBits(384, 1, (x) => x === 0)).subarray(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0, 48, 0, 1, 0])
  })

  it('splits tall images into bands', () => {
    const out = rasterToEscPos(packBits(8, 5, () => true), { bandHeight: 2 })
    const heights = [...out].reduce<number[]>((acc, byte, i) => (byte === 0x1d && out[i + 1] === 0x76 ? [...acc, out[i + 6]] : acc), [])
    expect(heights).toEqual([2, 2, 1])
    expect(out).toHaveLength(3 * 8 + 5)
  })

  it('a height above 255 rows uses the high byte', () => {
    const out = rasterToEscPos(packBits(8, 300, () => true), { bandHeight: 2047 })
    expect([...out.subarray(4, 8)]).toEqual([1, 0, 300 & 0xff, 300 >> 8])
  })

  it('an image with no rows sends nothing; a truncated one is refused', () => {
    expect(rasterToEscPos({ width: 8, height: 0, data: new Uint8Array(0) })).toHaveLength(0)
    expect(() => rasterToEscPos({ width: 16, height: 2, data: new Uint8Array(3) })).toThrow(/incomplete/)
    expect(() => rasterToEscPos({ width: 0, height: 2, data: new Uint8Array(3) })).toThrow(/empty/)
  })
})

describe('QR made by the printer (GS ( k)', () => {
  it('model 2, square size, error correction M, store, print', () => {
    expect([...escPosQr('abc')]).toEqual([
      0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00,
      0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, 6,
      0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31,
      0x1d, 0x28, 0x6b, 6, 0, 0x31, 0x50, 0x30, 0x61, 0x62, 0x63,
      0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30,
      0x0a,
    ])
    expect(escPosQr('abc', 4)[16]).toBe(4)
  })
  it('refuses text the printer cannot encode', () => {
    expect(() => escPosQr('')).toThrow()
    expect(() => escPosQr('മുളക്')).toThrow()
  })
})
