/*
 * The shop's logo for the thermal printer: colour pixels made small enough
 * for the top of a receipt and turned into black and white dots. No DOM here:
 * the phone only decodes the picture file (a canvas) and hands the pixels in.
 *
 * Black or white is decided by a brightness cut, not by dithering: a logo is
 * line art and lettering, and a cut keeps its edges solid on thermal paper,
 * where dithered dots turn into a grey smear. A photo used as a logo will
 * print as a rough silhouette; that is the price of crisp logos.
 */
import { placeOnPaper, rgbaToRaster, trimBlankRows, type RasterImage } from './raster'

/** A logo is never printed taller than this (25 mm at 203 dpi), so it does not eat the paper. */
export const LOGO_MAX_HEIGHT_DOTS = 200

/**
 * Pixels darker than this (0-255) print black. Above the middle, as for the
 * drawn text: mid colours (a red, a blue, a green) print solid and only pale
 * tints and the background drop out.
 */
export const LOGO_THRESHOLD = 160

/** The size to print a picture at: inside the box, in proportion, never made bigger. */
export function logoSize(width: number, height: number, maxWidth: number, maxHeight = LOGO_MAX_HEIGHT_DOTS): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) throw new Error('Print image is empty or incomplete.')
  const scale = Math.min(1, maxWidth / width, maxHeight / height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export interface LogoRasterOptions {
  /** The size in dots to print at (see logoSize); the picture's own size unless set. */
  width?: number
  height?: number
  /** LOGO_THRESHOLD unless set. */
  threshold?: number
  /** Set to the paper's dots (576 or 384) to get the logo centred on a full-width image. */
  paperDots?: number
}

/**
 * Canvas pixels (RGBA, 4 bytes per pixel) as a 1-bit image of the wanted
 * size. See-through pixels count as white paper. Each printed dot is the
 * average of the pixels it covers, so thin lines survive being made smaller.
 * Blank rows at the top and bottom are cut off; an all-white picture comes
 * back 0 rows tall (print nothing).
 */
export function logoToRaster(pixels: ArrayLike<number>, width: number, height: number, options: LogoRasterOptions = {}): RasterImage {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || pixels.length < width * height * 4) throw new Error('Print image is empty or incomplete.')
  const outWidth = Math.max(1, Math.floor(options.width ?? width))
  const outHeight = Math.max(1, Math.floor(options.height ?? height))
  const grey = new Uint8ClampedArray(outWidth * outHeight * 4)
  for (let y = 0; y < outHeight; y += 1) {
    const top = Math.floor((y * height) / outHeight)
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * height) / outHeight))
    for (let x = 0; x < outWidth; x += 1) {
      const left = Math.floor((x * width) / outWidth)
      const right = Math.max(left + 1, Math.floor(((x + 1) * width) / outWidth))
      let sum = 0
      let count = 0
      for (let sy = top; sy < bottom && sy < height; sy += 1) {
        for (let sx = left; sx < right && sx < width; sx += 1) {
          const i = (sy * width + sx) * 4
          const alpha = pixels[i + 3] / 255
          sum += (0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]) * alpha + 255 * (1 - alpha)
          count += 1
        }
      }
      const value = count ? sum / count : 255
      const o = (y * outWidth + x) * 4
      grey[o] = value
      grey[o + 1] = value
      grey[o + 2] = value
      grey[o + 3] = 255
    }
  }
  const image = trimBlankRows(rgbaToRaster(grey, outWidth, outHeight, options.threshold ?? LOGO_THRESHOLD))
  return options.paperDots ? placeOnPaper(image, Math.floor(options.paperDots), 'center') : image
}
