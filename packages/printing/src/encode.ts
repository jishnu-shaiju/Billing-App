/*
 * A laid-out document as ESC/POS bytes.
 *
 * Two ways to print:
 * - 'lines' (the default): each ASCII line goes out as printer text; each
 *   line with Malayalam is drawn by the rasterizer and sent as an image
 *   (GS v 0) in its place.
 * - 'image': when the document has at least one line that must be drawn, the
 *   whole document is drawn and sent as one image, so every line is in the
 *   same font. A document that is ASCII only is still printed as text.
 */
import {
  alignBytes, boldBytes, concatBytes, ESC_INIT, escPosQr, feedBytes, FEED_AND_CUT, OPEN_CASH_DRAWER,
  rasterToEscPos, sizeBytes, sizeWidthScale, textLineBytes, type TextAlign, type TextSize,
} from './escpos'
import { asciiFallback, fitColumns, layoutDocument, type LaidItem, type PrintDocument, type RasterLine } from './layout'
import { CHAR_WIDTH_DOTS, LINE_HEIGHT_DOTS, paperColumns, paperDots } from './paper'
import { blankRaster, checkRaster, placeOnPaper, qrToRaster, ruleRaster, stackRasters, type RasterImage } from './raster'

/**
 * Draws one line as a 1-bit image `widthDots` wide (576 on 80 mm, 384 on
 * 58 mm) and as tall as the text needs. The app supplies it; in the browser
 * and on Android use createCanvasRasterizer() from canvasRaster.ts.
 */
export type Rasterizer = (line: RasterLine, widthDots: number) => RasterImage | Promise<RasterImage>

export interface EncodeOptions {
  /** Needed for Malayalam. Without it such lines are printed as text with "?" for each letter the printer lacks. */
  rasterize?: Rasterizer
  /** 'lines' unless set; see the top of this file. */
  mode?: 'lines' | 'image'
  /**
   * 'raster' (default): the QR is sent as an image, which works on every
   * printer that prints images. 'native': the printer makes the QR itself (GS ( k).
   */
  qr?: 'raster' | 'native'
  /** Rows per image command; 256 unless set. */
  bandHeight?: number
}

export interface EncodedDocument {
  bytes: Uint8Array
  /** 'text' = printer font only; 'mixed' = text with some lines as images; 'image' = one image. */
  layout: 'text' | 'mixed' | 'image'
  /** Lines that were drawn as images. */
  rasterLines: number
  /** Lines that needed drawing but had no rasterizer: printed with "?" in place of the letters. 0 on a good print. */
  unprintableLines: number
}

/** A raster line as text in the printer font, "?" for what it cannot print. */
function fallbackText(line: RasterLine, columns: number): string[] {
  const charDots = CHAR_WIDTH_DOTS * sizeWidthScale(line.size)
  const cells: Array<{ text: string; width: number; align: TextAlign }> = []
  let x = 0
  for (const cell of line.cells) {
    const start = Math.round(cell.x / charDots)
    if (start > x) cells.push({ text: '', width: start - x, align: 'left' })
    const width = Math.round(cell.width / charDots)
    // The amount is printed without the rupee sign rather than with a "?".
    cells.push({ text: [...asciiFallback(cell.text.replace(/₹\s*/g, ''))].map((char) => (/[\x20-\x7e]/.test(char) ? char : '?')).join(''), width, align: cell.align })
    x = start + width
  }
  // One cell: wrap it; several: keep the columns (cut to their widths).
  if (cells.length === 1) return fitColumns([{ text: cells[0].text, align: cells[0].align }], columns)
  return fitColumns(cells, columns)
}

/** ESC/POS bytes for a document. Never throws for missing Malayalam support; see `unprintableLines`. */
export async function encodeDocument(doc: PrintDocument, options: EncodeOptions = {}): Promise<EncodedDocument> {
  const dots = paperDots(doc.paperWidth)
  const columns = paperColumns(doc.paperWidth)
  const lineItems = layoutDocument(doc)
  const needsDrawing = lineItems.some((item) => item.kind === 'raster')
  const asImage = options.mode === 'image' && needsDrawing && Boolean(options.rasterize)
  const items = asImage ? layoutDocument(doc, { rasterAll: true }) : lineItems
  const raster = { bandHeight: options.bandHeight }

  const parts: ArrayLike<number>[] = [ESC_INIT]
  let align: TextAlign = 'left'
  let bold = false
  let size: TextSize = 'normal'
  const style = (nextAlign: TextAlign, nextBold: boolean, nextSize: TextSize) => {
    if (nextAlign !== align) parts.push(alignBytes((align = nextAlign)))
    if (nextBold !== bold) parts.push(boldBytes((bold = nextBold)))
    if (nextSize !== size) parts.push(sizeBytes((size = nextSize)))
  }
  let rasterLines = 0
  let unprintableLines = 0

  const draw = async (line: RasterLine): Promise<RasterImage> => {
    const image = checkRaster(await (options.rasterize as Rasterizer)(line, dots))
    rasterLines += 1
    return placeOnPaper(image, dots)
  }
  const qrImage = (item: Extract<LaidItem, { kind: 'qr' }>) => placeOnPaper(qrToRaster(item.data, item.moduleSize, dots), dots, 'center')

  // Whole-image mode: pictures are collected and sent together at a cut, a drawer pulse or the end.
  const pending: RasterImage[] = []
  const flush = () => {
    if (!pending.length) return
    style('left', false, 'normal')
    parts.push(rasterToEscPos(stackRasters(pending.splice(0), dots), raster))
  }
  const image = (picture: RasterImage) => {
    if (asImage) pending.push(picture)
    else if (picture.height > 0) {
      style('left', false, 'normal')
      parts.push(rasterToEscPos(picture, raster))
    }
  }

  for (const item of items) {
    if (item.kind === 'text') {
      style(item.align, item.bold, item.size)
      parts.push(textLineBytes(item.text))
    } else if (item.kind === 'raster') {
      if (options.rasterize) image(await draw(item.line))
      else {
        unprintableLines += 1
        const only = item.line.cells.length === 1 ? item.line.cells[0].align : 'left'
        style(only, item.line.bold, item.line.size)
        for (const text of fallbackText(item.line, columns / sizeWidthScale(item.line.size))) parts.push(textLineBytes(text))
      }
    } else if (item.kind === 'rule') {
      if (asImage) pending.push(ruleRaster(dots))
      else {
        style('left', false, 'normal')
        parts.push(textLineBytes('-'.repeat(columns)))
      }
    } else if (item.kind === 'qr') {
      if (options.qr === 'native' && !asImage) {
        style('center', false, 'normal')
        parts.push(escPosQr(item.data, item.moduleSize))
      } else image(qrImage(item))
    } else if (item.kind === 'image') {
      image(placeOnPaper(checkRaster(item.image), dots, item.align))
    } else if (item.kind === 'feed') {
      if (asImage) pending.push(blankRaster(dots, item.lines * LINE_HEIGHT_DOTS))
      else if (item.lines > 0) parts.push(feedBytes(item.lines))
    } else if (item.kind === 'cut') {
      flush()
      style('left', false, 'normal')
      parts.push(FEED_AND_CUT)
    } else {
      flush()
      parts.push(OPEN_CASH_DRAWER)
    }
  }
  flush()
  style('left', false, 'normal')
  return { bytes: concatBytes(parts), layout: asImage ? 'image' : rasterLines > 0 ? 'mixed' : 'text', rasterLines, unprintableLines }
}
