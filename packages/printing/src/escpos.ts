/*
 * ESC/POS commands as bytes. Taken from the old app's src/main/escpos.ts,
 * with Uint8Array in place of Node's Buffer so it runs on the phone.
 */
import { checkRaster, rasterRowBytes, type RasterImage } from './raster'

const ESC = 0x1b
const GS = 0x1d

export type TextAlign = 'left' | 'center' | 'right'
/** normal = Font A; tall = double height; wide = double width; double = both. */
export type TextSize = 'normal' | 'tall' | 'wide' | 'double'

/** ESC @: reset the printer to its defaults. */
export const ESC_INIT: Uint8Array = Uint8Array.of(ESC, 0x40)

/**
 * ESC p 0 25 250: pulse drawer pin 2 for 50 ms (on 25 x 2 ms, off 250 x 2 ms).
 * Cash drawers plugged into the receipt printer's RJ11 port open on this.
 */
export const OPEN_CASH_DRAWER: Uint8Array = Uint8Array.of(ESC, 0x70, 0x00, 25, 250)

/** Feed 4 lines so the last printed line clears the cutter, then full cut. */
export const FEED_AND_CUT: Uint8Array = Uint8Array.of(ESC, 0x64, 4, GS, 0x56, 0x00)

export function concatBytes(parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** ESC a n: left, centre or right. */
export const alignBytes = (align: TextAlign): Uint8Array => Uint8Array.of(ESC, 0x61, align === 'center' ? 1 : align === 'right' ? 2 : 0)
/** ESC E n: bold on or off. */
export const boldBytes = (bold: boolean): Uint8Array => Uint8Array.of(ESC, 0x45, bold ? 1 : 0)
/** GS ! n: character size (bit 4 = double width, bit 0 = double height). */
export const sizeBytes = (size: TextSize): Uint8Array =>
  Uint8Array.of(GS, 0x21, (size === 'wide' || size === 'double' ? 0x10 : 0) | (size === 'tall' || size === 'double' ? 0x01 : 0))
/** ESC d n: print and feed n lines. */
export const feedBytes = (lines: number): Uint8Array => Uint8Array.of(ESC, 0x64, Math.max(0, Math.min(255, Math.floor(lines))))

/** How many normal characters one character of this size takes across. */
export const sizeWidthScale = (size: TextSize | undefined): 1 | 2 => (size === 'wide' || size === 'double' ? 2 : 1)

/** True when every character is one the printer's own font has (space to ~). */
export const isPrintableAscii = (text: string): boolean => /^[\x20-\x7e]*$/.test(text)

/**
 * One line of text and a line feed. The printer's fonts only cover ASCII
 * here, so any other character is sent as "?" (callers send such lines as an
 * image instead; see encode.ts).
 */
export function textLineBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length + 1)
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    out[i] = code >= 0x20 && code <= 0x7e ? code : 0x3f
  }
  out[text.length] = 0x0a
  return out
}

/** The command that opens the cash drawer, ready to send on its own. */
export function drawerKickBytes(): Uint8Array {
  return concatBytes([ESC_INIT, OPEN_CASH_DRAWER])
}

export interface RasterCommandOptions {
  /** Rows per GS v 0 command; small bands suit printers with small buffers. 256 unless set. */
  bandHeight?: number
}

/**
 * An image as GS v 0 commands (raster bit image, normal size), in bands of
 * `bandHeight` rows. The paper moves on by exactly the image's height. An
 * image 0 rows tall gives no bytes.
 */
export function rasterToEscPos(image: RasterImage, options: RasterCommandOptions = {}): Uint8Array {
  checkRaster(image)
  const rowBytes = rasterRowBytes(image.width)
  if (rowBytes > 0xffff) throw new Error('Print image is too wide.')
  const bandHeight = Math.max(1, Math.min(Math.floor(options.bandHeight ?? 256), 2047))
  const parts: Uint8Array[] = []
  for (let start = 0; start < image.height; start += bandHeight) {
    const rows = Math.min(bandHeight, image.height - start)
    parts.push(Uint8Array.of(GS, 0x76, 0x30, 0x00, rowBytes & 0xff, rowBytes >> 8, rows & 0xff, rows >> 8))
    parts.push(image.data.subarray(start * rowBytes, (start + rows) * rowBytes))
  }
  return concatBytes(parts)
}

/**
 * ESC/POS QR code (GS ( k): model 2, module size 6 dots, error correction M,
 * then store the data and print it. Most 58/80 mm receipt printers support it.
 * Only for ASCII text of 1 to 700 characters.
 */
export function escPosQr(text: string, moduleSize = 6): Uint8Array {
  if (!/^[\x20-\x7e]{1,700}$/.test(text)) throw new Error('The printer can only make a QR code from 1 to 700 plain characters.')
  const data = textLineBytes(text).subarray(0, text.length)
  const length = data.length + 3
  return concatBytes([
    [GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00], // model 2
    [GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, Math.max(1, Math.min(16, Math.floor(moduleSize)))], // size of a square
    [GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31], // error correction M
    [GS, 0x28, 0x6b, length & 0xff, length >> 8, 0x31, 0x50, 0x30], data, // store
    [GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30], // print
    [0x0a],
  ])
}
