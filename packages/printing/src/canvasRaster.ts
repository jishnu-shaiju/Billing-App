/*
 * The rasterizer for the phone and the browser: draws a line with the system
 * font on a canvas (Android shapes Malayalam correctly) and thresholds it to
 * one bit. DOM only, so it is not unit-tested; the pure steps it uses
 * (wrapMeasured, rgbaToRaster) are.
 */
import type { Rasterizer } from './encode'
import { wrapMeasured, type RasterLine } from './layout'
import { rgbaToRaster, type RasterImage } from './raster'

export interface CanvasRasterOptions {
  /** CSS font family list. The system's Malayalam font is used for Malayalam letters. */
  fontFamily?: string
  /** Text height in dots for normal size (24 = about 3 mm on a 203 dpi printer). */
  fontPx?: number
  /** Height of one row of text in dots, for normal size. */
  lineHeight?: number
  /** Pixels darker than this (0-255) print black. */
  threshold?: number
  /** Makes the canvas; document.createElement('canvas') unless set (e.g. an OffscreenCanvas in a worker). */
  createCanvas?: (width: number, height: number) => HTMLCanvasElement | OffscreenCanvas
}

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * A Rasterizer that draws on a canvas. Each cell's text is drawn in its box,
 * wrapped onto more rows if too long; 'wide', 'tall' and 'double' lines are
 * stretched like the printer's own sizes. Pass 576 dots for 80 mm paper and
 * 384 for 58 mm (encodeDocument does).
 */
export function createCanvasRasterizer(options: CanvasRasterOptions = {}): Rasterizer {
  const family = options.fontFamily ?? '"Noto Sans Malayalam", "Noto Sans", Roboto, Arial, sans-serif'
  const fontPx = options.fontPx ?? 24
  const lineHeight = options.lineHeight ?? Math.round(fontPx * 1.35)
  const make = options.createCanvas ?? ((width, height) => Object.assign(document.createElement('canvas'), { width, height }))

  return (line: RasterLine, widthDots: number): RasterImage => {
    const scaleX = line.size === 'wide' || line.size === 'double' ? 2 : 1
    const scaleY = line.size === 'tall' || line.size === 'double' ? 2 : 1
    const font = `${line.bold ? 'bold ' : ''}${fontPx}px ${family}`

    const probe = make(1, 1).getContext('2d') as Context2D | null
    if (!probe) throw new Error('This device cannot draw the receipt (no canvas).')
    probe.font = font
    const cells = line.cells.map((cell) => {
      const width = Math.max(1, cell.width / scaleX)
      return { ...cell, x: cell.x / scaleX, width, rows: wrapMeasured(cell.text, width, (text) => probe.measureText(text).width) }
    })
    const rows = Math.max(1, ...cells.map((cell) => cell.rows.length))
    const height = rows * lineHeight * scaleY

    const canvas = make(widthDots, height)
    const context = canvas.getContext('2d', { willReadFrequently: true }) as Context2D | null
    if (!context) throw new Error('This device cannot draw the receipt (no canvas).')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, widthDots, height)
    context.scale(scaleX, scaleY)
    context.fillStyle = '#000'
    context.font = font
    context.textBaseline = 'middle'
    for (const cell of cells) {
      context.textAlign = cell.align
      const x = cell.align === 'center' ? cell.x + cell.width / 2 : cell.align === 'right' ? cell.x + cell.width : cell.x
      // The fourth argument squeezes a word that is wider than its box.
      cell.rows.forEach((text, row) => context.fillText(text, x, row * lineHeight + lineHeight / 2, cell.width))
    }
    return rgbaToRaster(context.getImageData(0, 0, widthDots, height).data, widthDots, height, options.threshold ?? 160)
  }
}

/**
 * A picture (the shop's logo, already loaded) as a 1-bit image at most
 * `maxWidthDots` wide, for an 'image' block.
 */
export function imageToRaster(source: CanvasImageSource & { width: number; height: number }, maxWidthDots: number, threshold = 160): RasterImage {
  const scale = Math.min(1, maxWidthDots / Math.max(1, source.width))
  const width = Math.max(1, Math.round(source.width * scale))
  const height = Math.max(1, Math.round(source.height * scale))
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('This device cannot draw the picture (no canvas).')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  context.drawImage(source, 0, 0, width, height)
  return rgbaToRaster(context.getImageData(0, 0, width, height).data, width, height, threshold)
}
