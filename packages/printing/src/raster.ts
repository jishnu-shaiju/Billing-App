/*
 * One-bit images for the thermal printer: packing pixels into bits, trimming,
 * placing on the paper, stacking, and drawing a QR code. No DOM here; the
 * canvas part is in canvasRaster.ts.
 */
import QRCode from 'qrcode'

/**
 * A black-and-white image. `data` holds `height` rows of `ceil(width / 8)`
 * bytes; in each byte the leftmost pixel is the most significant bit and
 * 1 = black (a printed dot).
 */
export interface RasterImage {
  width: number
  height: number
  data: Uint8Array
}

export const rasterRowBytes = (width: number): number => Math.ceil(width / 8)

/** An all-white image. */
export function blankRaster(width: number, height: number): RasterImage {
  return { width, height, data: new Uint8Array(rasterRowBytes(width) * Math.max(height, 0)) }
}

/** Throws unless the image has the bytes its size says. */
export function checkRaster(image: RasterImage): RasterImage {
  const ok = Number.isInteger(image.width) && Number.isInteger(image.height) && image.width > 0 && image.height >= 0
  if (!ok || image.data.length < rasterRowBytes(image.width) * image.height) throw new Error('Print image is empty or incomplete.')
  return image
}

export function getRasterPixel(image: RasterImage, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return false
  return (image.data[y * rasterRowBytes(image.width) + (x >> 3)] & (0x80 >> (x & 7))) !== 0
}

export function setRasterPixel(image: RasterImage, x: number, y: number): void {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return
  image.data[y * rasterRowBytes(image.width) + (x >> 3)] |= 0x80 >> (x & 7)
}

/** Packs a grid of booleans (true = black) into bits. For tests and small drawings. */
export function packBits(width: number, height: number, isBlack: (x: number, y: number) => boolean): RasterImage {
  const image = blankRaster(width, height)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (isBlack(x, y)) setRasterPixel(image, x, y)
  return image
}

/**
 * Canvas pixels (RGBA, 4 bytes per pixel, as getImageData returns) to one bit
 * per pixel. A pixel darker than `threshold` (0-255) prints black; slightly
 * above 128 keeps the grey edges of smoothed text solid. Transparent pixels
 * count as white.
 */
export function rgbaToRaster(pixels: ArrayLike<number>, width: number, height: number, threshold = 160): RasterImage {
  if (!(width > 0) || !(height > 0) || pixels.length < width * height * 4) throw new Error('Print image is empty or incomplete.')
  const image = blankRaster(width, height)
  const rowBytes = rasterRowBytes(width)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const alpha = pixels[i + 3] / 255
      const luminance = (0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]) * alpha + 255 * (1 - alpha)
      if (luminance < threshold) image.data[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7)
    }
  }
  return image
}

/** Without the blank rows at the top and bottom (saves paper). A blank image comes back 0 rows tall. */
export function trimBlankRows(image: RasterImage): RasterImage {
  const rowBytes = rasterRowBytes(image.width)
  const blank = (y: number) => {
    for (let i = y * rowBytes; i < (y + 1) * rowBytes; i += 1) if (image.data[i] !== 0) return false
    return true
  }
  let first = 0
  let last = image.height - 1
  while (first <= last && blank(first)) first += 1
  while (last >= first && blank(last)) last -= 1
  if (first > last) return blankRaster(image.width, 0)
  return { width: image.width, height: last - first + 1, data: image.data.slice(first * rowBytes, (last + 1) * rowBytes) }
}

/**
 * The image on paper `widthDots` wide: placed left, centre or right, and cut
 * off at the paper's edge if it is wider. The result is exactly `widthDots` wide.
 */
export function placeOnPaper(image: RasterImage, widthDots: number, align: 'left' | 'center' | 'right' = 'left'): RasterImage {
  if (image.width === widthDots && align === 'left') return image
  const shown = Math.min(image.width, widthDots)
  const offset = align === 'center' ? Math.floor((widthDots - shown) / 2) : align === 'right' ? widthDots - shown : 0
  const out = blankRaster(widthDots, image.height)
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < shown; x += 1) if (getRasterPixel(image, x, y)) setRasterPixel(out, x + offset, y)
  return out
}

/** Images one under the other, each from the left edge; the result is as wide as `widthDots`. */
export function stackRasters(images: RasterImage[], widthDots: number): RasterImage {
  const placed = images.map((image) => placeOnPaper(image, widthDots))
  const out = blankRaster(widthDots, placed.reduce((sum, image) => sum + image.height, 0))
  let offset = 0
  for (const image of placed) {
    out.data.set(image.data.subarray(0, rasterRowBytes(widthDots) * image.height), offset)
    offset += rasterRowBytes(widthDots) * image.height
  }
  return out
}

/** A horizontal line across the paper, `thickness` dots thick with white above and below. */
export function ruleRaster(widthDots: number, thickness = 2, margin = 8): RasterImage {
  return packBits(widthDots, thickness + margin * 2, (_x, y) => y >= margin && y < margin + thickness)
}

/** The QR's squares: size × size, dark(row, col) for a black square. Error correction M, as on the old receipts. */
export function qrMatrix(text: string): { size: number; dark: (row: number, col: number) => boolean } {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
  return { size: modules.size, dark: (row, col) => Boolean(modules.data[row * modules.size + col]) }
}

/** White border around a printed QR, in squares, so the phone camera finds it. */
export const QR_QUIET_SQUARES = 2

/**
 * A QR code as an image: each square `moduleSize` dots, made smaller if the
 * code would not fit in `maxWidthDots`.
 */
export function qrToRaster(text: string, moduleSize = 6, maxWidthDots = 576): RasterImage {
  const { size, dark } = qrMatrix(text)
  const squares = size + QR_QUIET_SQUARES * 2
  const dots = Math.max(1, Math.min(Math.floor(moduleSize), Math.floor(maxWidthDots / squares)))
  if (squares > maxWidthDots) throw new Error('The QR code is too large for the paper.')
  return packBits(squares * dots, squares * dots, (x, y) => {
    const col = Math.floor(x / dots) - QR_QUIET_SQUARES
    const row = Math.floor(y / dots) - QR_QUIET_SQUARES
    return col >= 0 && row >= 0 && col < size && row < size && dark(row, col)
  })
}

/**
 * SVG of a QR code, for showing the same code on screen (receipt preview).
 * Black squares on white, 1-module margin.
 */
export function qrSvg(text: string): string {
  const { size, dark } = qrMatrix(text)
  const margin = 1
  const parts: string[] = []
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (dark(row, col)) parts.push(`M${col + margin} ${row + margin}h1v1h-1z`)
    }
  }
  const total = size + margin * 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${parts.join('')}" fill="#000"/></svg>`
}
