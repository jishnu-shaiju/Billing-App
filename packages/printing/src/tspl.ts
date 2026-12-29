/*
 * A label job as TSPL (the TSC label printer language), for the shop's
 * Bluetooth label printer (sold as Hirobot, Windows driver "4BARCODE
 * 4B-2054N", 2 inch, 203 dpi).
 *
 * NOT YET TRIED ON THE REAL PRINTER. Printers of this family normally speak
 * TSPL, but the shop's printer has not printed its self-test page for us, so
 * its language is not confirmed. Everything here follows the TSPL manual from
 * memory; the choices that are known to differ between printers are options
 * (`invertBitmap`, `direction`, `barcode`, `mode`), so they can be changed
 * from the screen without touching the layout. A printer that turns out to
 * speak ZPL or ESC/POS needs a second driver beside this one, reading the
 * same LabelJob.
 *
 * Three ways to print, as for receipts:
 * - 'elements' (the default): each line in plain letters goes out as TEXT in
 *   the printer's own font, the barcode as BARCODE; a line with Malayalam or
 *   "₹" is drawn by the rasterizer and sent as a BITMAP in its place.
 * - 'image': the whole label is drawn and sent as one BITMAP (needs the
 *   rasterizer; without it the label is printed as 'elements').
 * - 'text': nothing is drawn; "₹" becomes "Rs." and a Malayalam line is left
 *   off. For a printer whose pictures come out wrong.
 */
import type { PrinterDriver } from './driver'
import type { Rasterizer } from './encode'
import { concatBytes } from './escpos'
import { LABEL_FONTS, type LabelBarcodeElement, type LabelBoxElement, type LabelFont, type LabelJob, type LabelTextElement } from './labels'
import type { RasterLine } from './layout'
import { blankRaster, checkRaster, getRasterPixel, rasterRowBytes, setRasterPixel, type RasterImage } from './raster'

/** TSPL's built-in fonts with the same letter boxes as the label's sizes. */
const TSPL_FONT: Record<LabelFont, string> = { tiny: '1', small: '2', normal: '3', large: '4', huge: '5' }

export interface TsplOptions {
  /** Needed for Malayalam and "₹". The app passes the phone's. */
  rasterize?: Rasterizer
  /** 'elements' unless set; see the top of this file. */
  mode?: 'elements' | 'image' | 'text'
  /**
   * The polarity of BITMAP data. In TSPL a 0 bit prints a black dot and a 1
   * bit leaves the paper white (the opposite of receipt printers), and that
   * is what is sent unless this is set. Some printers of other makes read it
   * the other way round and print white letters on a black block: set this to
   * true for them, and a 1 bit is sent for black.
   */
  invertBitmap?: boolean
  /**
   * 'native' (default): the printer makes the bars itself (BARCODE).
   * 'bitmap': the bars are sent as a picture, exactly as in the preview.
   */
  barcode?: 'native' | 'bitmap'
  /** DIRECTION 1 unless set. If labels come out upside down, use the other. */
  direction?: 0 | 1
  /** Moves the print on the sticker, in millimetres: x to the right, y down. */
  shiftMm?: { x: number; y: number }
  /** Darkness 0 to 15 (DENSITY); the printer's own setting unless given. */
  density?: number
  name?: string
}

export interface EncodedLabels {
  bytes: Uint8Array
  /** 'text' = printer letters only; 'mixed' = some lines as pictures; 'image' = each label one picture. */
  layout: 'text' | 'mixed' | 'image'
  /** Pictures sent. */
  bitmaps: number
  /** Lines whose letters could not be drawn: printed with "?" for them, or left off. 0 on a good print. */
  unprintable: number
}

export interface TsplLabelDriver extends PrinterDriver<LabelJob> {
  readonly kind: 'label'
  readonly language: 'tspl'
  /** Like build(), with how the labels were printed. */
  encode(job: LabelJob): Promise<EncodedLabels>
}

// ---------- commands ----------

const LINE_END = '\r\n'
const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0) & 0x7f)
const command = (text: string): number[] => ascii(text + LINE_END)
const mm = (value: number): string => String(Math.round(value * 10) / 10)
const dots = (value: number): number => Math.max(0, Math.round(value))
/** Text between TSPL's quotes: plain letters only, and no quote inside (it would end the text). */
const quoted = (text: string): string => `"${[...text].map((char) => (char === '"' ? "'" : /[\x20-\x7e]/.test(char) ? char : '?')).join('')}"`

/** SIZE: the sticker's width and height. */
export const tsplSize = (widthMm: number, heightMm: number): number[] => command(`SIZE ${mm(widthMm)} mm,${mm(heightMm)} mm`)
/** GAP: the space between stickers, which the printer's sensor looks for. */
export const tsplGap = (gapMm: number): number[] => command(`GAP ${mm(gapMm)} mm,0 mm`)
export const tsplDirection = (direction: 0 | 1): number[] => command(`DIRECTION ${direction === 0 ? 0 : 1}`)
/** CLS: empties the printer's picture of the label. Must come after SIZE. */
export const tsplCls = (): number[] => command('CLS')
/** TEXT in a built-in font, upright, at its own size. */
export const tsplText = (x: number, y: number, font: LabelFont, text: string): number[] => command(`TEXT ${dots(x)},${dots(y)},"${TSPL_FONT[font]}",0,1,1,${quoted(text)}`)
/** BARCODE without the printer's own digits under it (the label prints the code itself). */
export function tsplBarcode(x: number, y: number, symbology: 'code128' | 'ean13', height: number, narrow: number, data: string): number[] {
  return command(`BARCODE ${dots(x)},${dots(y)},"${symbology === 'ean13' ? 'EAN13' : '128'}",${dots(height)},0,0,${dots(narrow)},${dots(narrow)},"${data}"`)
}
/** BOX: a frame from (x, y) to (xEnd, yEnd). */
export const tsplBox = (x: number, y: number, xEnd: number, yEnd: number, thickness: number): number[] => command(`BOX ${dots(x)},${dots(y)},${dots(xEnd)},${dots(yEnd)},${dots(thickness)}`)
/** PRINT n: feeds and prints the label n times. */
export const tsplPrint = (copies: number): number[] => command(`PRINT ${Math.max(1, Math.floor(copies))}`)

/**
 * BITMAP x,y,width in bytes,height,0 (overwrite),data. The image's rows are
 * sent as they are packed (leftmost dot = highest bit). TSPL wants 0 for a
 * black dot, so the bits are turned over unless `invert` is set; the unused
 * bits at the end of a row then come out as 1 (white).
 */
export function tsplBitmap(x: number, y: number, image: RasterImage, invert = false): Uint8Array {
  const rowBytes = rasterRowBytes(image.width)
  const data = image.data.subarray(0, rowBytes * image.height)
  const sent = invert ? data : data.map((byte) => ~byte & 0xff)
  return concatBytes([ascii(`BITMAP ${dots(x)},${dots(y)},${rowBytes},${image.height},0,`), sent, ascii(LINE_END)])
}

// ---------- pictures ----------

/** The part of the image that has black in it; 0 × 0 when it is all white. */
export function cropToInk(image: RasterImage): RasterImage {
  let left = image.width
  let right = -1
  let top = image.height
  let bottom = -1
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      if (!getRasterPixel(image, x, y)) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  if (right < 0) return { width: 0, height: 0, data: new Uint8Array(0) }
  const out = blankRaster(right - left + 1, bottom - top + 1)
  for (let y = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1) if (getRasterPixel(image, x + left, y + top)) setRasterPixel(out, x, y)
  return out
}

/**
 * The image made smaller (never larger) to fit a box, keeping its shape. A
 * dot of the result is black when at least a third of the dots it stands for
 * were, so thin strokes of small letters survive.
 */
export function shrinkToFit(image: RasterImage, maxWidth: number, maxHeight: number): RasterImage {
  if (image.width <= maxWidth && image.height <= maxHeight) return image
  if (image.width < 1 || image.height < 1 || maxWidth < 1 || maxHeight < 1) return { width: 0, height: 0, data: new Uint8Array(0) }
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height)
  const out = blankRaster(Math.max(1, Math.floor(image.width * scale)), Math.max(1, Math.floor(image.height * scale)))
  for (let y = 0; y < out.height; y += 1) {
    const y0 = Math.floor(y / scale)
    const y1 = Math.max(y0 + 1, Math.min(image.height, Math.floor((y + 1) / scale)))
    for (let x = 0; x < out.width; x += 1) {
      const x0 = Math.floor(x / scale)
      const x1 = Math.max(x0 + 1, Math.min(image.width, Math.floor((x + 1) / scale)))
      let black = 0
      for (let sy = y0; sy < y1; sy += 1) for (let sx = x0; sx < x1; sx += 1) if (getRasterPixel(image, sx, sy)) black += 1
      if (black * 3 >= (y1 - y0) * (x1 - x0)) setRasterPixel(out, x, y)
    }
  }
  return out
}

function paint(onto: RasterImage, image: RasterImage, left: number, top: number): void {
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) if (getRasterPixel(image, x, y)) setRasterPixel(onto, x + left, y + top)
}

function fill(onto: RasterImage, left: number, top: number, width: number, height: number): void {
  for (let y = top; y < top + height; y += 1) for (let x = left; x < left + width; x += 1) setRasterPixel(onto, x, y)
}

/** The bars as a picture `element.width` wide and `element.height` tall. */
export function barcodeRaster(element: Pick<LabelBarcodeElement, 'bars' | 'module' | 'width' | 'height'>): RasterImage {
  const image = blankRaster(Math.max(1, element.width), Math.max(0, element.height))
  let x = 0
  element.bars.forEach((run, index) => {
    if (index % 2 === 0) fill(image, x, 0, run * element.module, image.height)
    x += run * element.module
  })
  return image
}

/** A text element drawn by the rasterizer and fitted into a picture of exactly `width` × the element's height. */
async function drawText(element: LabelTextElement, width: number, rasterize: Rasterizer): Promise<RasterImage> {
  // Large letters are asked for at the rasterizer's double size, so they are not blown up from small ones.
  const line: RasterLine = { cells: [{ text: element.text, align: element.align, x: 0, width }], bold: element.bold, size: element.height >= 32 ? 'double' : 'normal' }
  const ink = shrinkToFit(cropToInk(checkRaster(await rasterize(line, width))), width, element.height)
  const box = blankRaster(width, element.height)
  const left = element.align === 'center' ? Math.floor((width - ink.width) / 2) : element.align === 'right' ? width - ink.width : 0
  paint(box, ink, left, Math.floor((element.height - ink.height) / 2))
  return box
}

/** Where each plain line of a text element starts. */
function textLines(element: LabelTextElement): Array<{ x: number; y: number; text: string }> {
  const cell = LABEL_FONTS[element.font]
  const top = element.y + Math.max(0, Math.floor((element.height - element.lines.length * cell.height) / 2))
  return element.lines.map((text, index) => {
    const space = Math.max(0, element.width - text.length * cell.width)
    return { x: element.x + (element.align === 'center' ? Math.floor(space / 2) : element.align === 'right' ? space : 0), y: top + index * cell.height, text }
  })
}

const frameRects = (box: LabelBoxElement): Array<[number, number, number, number]> => [
  [box.x, box.y, box.width, box.thickness],
  [box.x, box.y + box.height - box.thickness, box.width, box.thickness],
  [box.x, box.y, box.thickness, box.height],
  [box.x + box.width - box.thickness, box.y, box.thickness, box.height],
]

/** TSPL bytes for a label job. Never throws for missing Malayalam support; see `unprintable`. */
export async function encodeTspl(job: LabelJob, options: TsplOptions = {}): Promise<EncodedLabels> {
  if (!job.labels.length) return { bytes: new Uint8Array(0), layout: 'text', bitmaps: 0, unprintable: 0 }
  const rasterize = options.mode === 'text' ? undefined : options.rasterize
  const asImage = options.mode === 'image' && Boolean(rasterize)
  const invert = Boolean(options.invertBitmap)
  const shiftX = Math.round((Number(options.shiftMm?.x) || 0) * job.dotsPerMm)
  const shiftY = Math.round((Number(options.shiftMm?.y) || 0) * job.dotsPerMm)
  let bitmaps = 0
  let unprintable = 0

  const parts: ArrayLike<number>[] = [tsplSize(job.widthMm, job.heightMm), tsplGap(job.gapMm), tsplDirection(options.direction ?? 1), command('REFERENCE 0,0')]
  if (options.density !== undefined && Number.isFinite(Number(options.density))) parts.push(command(`DENSITY ${Math.min(15, Math.max(0, Math.round(Number(options.density))))}`))

  for (const label of job.labels) {
    parts.push(tsplCls())
    if (asImage) {
      // Whole bytes across, so the picture is never wider than the sticker.
      const page = blankRaster(Math.max(8, Math.floor(job.widthDots / 8) * 8), job.heightDots)
      for (const element of label.elements) {
        if (element.kind === 'text') paint(page, await drawText(element, element.width, rasterize as Rasterizer), element.x, element.y)
        else if (element.kind === 'barcode') paint(page, barcodeRaster(element), element.x, element.y)
        else for (const [x, y, width, height] of frameRects(element)) fill(page, x, y, width, height)
      }
      parts.push(tsplBitmap(shiftX, shiftY, page, invert))
      bitmaps += 1
    } else {
      for (const element of label.elements) {
        if (element.kind === 'text') {
          // A picture is sent in whole bytes; it is kept inside the element's box.
          const width = Math.floor(element.width / 8) * 8
          if (element.draw && rasterize && width >= 8 && element.height > 0) {
            parts.push(tsplBitmap(element.x + shiftX, element.y + shiftY, await drawText(element, width, rasterize), invert))
            bitmaps += 1
            continue
          }
          // "₹" printed as "Rs." loses nothing; letters printed as "?" do.
          if (element.draw && element.lines.join('').includes('?') && !element.text.includes('?')) unprintable += 1
          // A line that is only "?" says nothing (a Malayalam name): it is left off.
          if (element.draw && !/[A-Za-z0-9]/.test(element.lines.join(''))) continue
          for (const line of textLines(element)) if (line.text.trim()) parts.push(tsplText(line.x + shiftX, line.y + shiftY, element.font, line.text))
        } else if (element.kind === 'barcode') {
          // A quote in the code would end the command's text: such a code is always sent as a picture.
          if (options.barcode === 'bitmap' || element.data.includes('"')) {
            const width = Math.ceil(element.width / 8) * 8
            const image = blankRaster(width, element.height)
            paint(image, barcodeRaster(element), 0, 0)
            parts.push(tsplBitmap(element.x + shiftX, element.y + shiftY, image, invert))
            bitmaps += 1
          } else parts.push(tsplBarcode(element.x + shiftX, element.y + shiftY, element.symbology, element.height, element.module, element.data))
        } else {
          parts.push(tsplBox(element.x + shiftX, element.y + shiftY, element.x + element.width + shiftX, element.y + element.height + shiftY, element.thickness))
        }
      }
    }
    parts.push(tsplPrint(label.copies))
  }
  return { bytes: concatBytes(parts), layout: asImage ? 'image' : bitmaps > 0 ? 'mixed' : 'text', bitmaps, unprintable }
}

/** The driver for a TSPL label printer. Unverified on the shop's printer: see the top of this file. */
export function createTsplLabelDriver(options: TsplOptions = {}): TsplLabelDriver {
  const encode = (job: LabelJob) => encodeTspl(job, options)
  return {
    kind: 'label',
    language: 'tspl',
    name: options.name ?? 'TSPL label printer',
    encode,
    build: async (job) => (await encode(job)).bytes,
  }
}
