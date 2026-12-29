/**
 * Makes a soft camera picture of a barcode readable.
 *
 * A phone camera held near a barcode gives bars with soft edges: the dark bars
 * spread into the thin white gaps, which turn grey, and the reader then sees
 * two bars as one. Sharpening (the picture minus a blurred copy of itself)
 * pulls the gaps back to white, and stretching the result to full black and
 * white gives the reader clean bars. Measured on a real photo that the reader
 * could not read at all: readable after this step.
 */

export interface GreyPicture {
  width: number
  height: number
  /** One brightness per point, 0 (black) to 255 (white), row after row. */
  data: Uint8ClampedArray
}

/** The red-green-blue-alpha points of a canvas as brightness only. */
export function toGrey(rgba: Uint8ClampedArray, width: number, height: number): GreyPicture {
  const data = new Uint8ClampedArray(width * height)
  for (let i = 0, p = 0; i < data.length; i += 1, p += 4) {
    data[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8
  }
  return { width, height, data }
}

/** The average of the points up to `radius` away on each side, along rows then along columns. */
function boxBlur(source: Float32Array, width: number, height: number, radius: number): Float32Array {
  const across = new Float32Array(source.length)
  const out = new Float32Array(source.length)
  for (let y = 0; y < height; y += 1) {
    const row = y * width
    let sum = 0
    let count = 0
    for (let x = 0; x <= Math.min(radius, width - 1); x += 1) { sum += source[row + x]; count += 1 }
    for (let x = 0; x < width; x += 1) {
      across[row + x] = sum / count
      const add = x + radius + 1
      const drop = x - radius
      if (add < width) { sum += source[row + add]; count += 1 }
      if (drop >= 0) { sum -= source[row + drop]; count -= 1 }
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0
    let count = 0
    for (let y = 0; y <= Math.min(radius, height - 1); y += 1) { sum += across[y * width + x]; count += 1 }
    for (let y = 0; y < height; y += 1) {
      out[y * width + x] = sum / count
      const add = y + radius + 1
      const drop = y - radius
      if (add < height) { sum += across[add * width + x]; count += 1 }
      if (drop >= 0) { sum -= across[drop * width + x]; count -= 1 }
    }
  }
  return out
}

/**
 * The picture sharpened and stretched to full contrast.
 * `radius` is how far the blur reaches, in points: about the width of the
 * thinnest bar works best, so the camera tries a few sizes in turn.
 * `amount` is how strongly the edges are pulled apart (2 = the difference twice over).
 */
export function sharpen(picture: GreyPicture, radius: number, amount = 3): GreyPicture {
  const { width, height } = picture
  const size = width * height
  const reach = Math.max(1, Math.round(radius))
  const source = new Float32Array(size)
  for (let i = 0; i < size; i += 1) source[i] = picture.data[i]
  // Two passes of the box blur come close to a smooth (Gaussian) blur.
  const soft = boxBlur(boxBlur(source, width, height, reach), width, height, reach)

  // Where the dark and the light of this picture lie, leaving out the brightest and darkest 2%.
  const counts = new Uint32Array(256)
  for (let i = 0; i < size; i += 1) counts[picture.data[i]] += 1
  const edge = size * 0.02
  let low = 0
  let high = 255
  for (let seen = 0; low < 255; low += 1) { seen += counts[low]; if (seen > edge) break }
  for (let seen = 0; high > 0; high -= 1) { seen += counts[high]; if (seen > edge) break }
  const span = Math.max(1, high - low)

  const data = new Uint8ClampedArray(size)
  for (let i = 0; i < size; i += 1) {
    const sharp = source[i] + amount * (source[i] - soft[i])
    data[i] = ((sharp - low) * 255) / span
  }
  return { width, height, data }
}

/** A grey picture as the red-green-blue-alpha points a canvas and the barcode reader take. */
export function toRgba(picture: GreyPicture): Uint8ClampedArray {
  const out = new Uint8ClampedArray(picture.width * picture.height * 4)
  for (let i = 0, p = 0; i < picture.data.length; i += 1, p += 4) {
    const value = picture.data[i]
    out[p] = value
    out[p + 1] = value
    out[p + 2] = value
    out[p + 3] = 255
  }
  return out
}

/** The blur sizes tried in turn, one each look (6 read the test photo at every size tried; 3 and less did not). */
export const SHARPEN_RADII = [6, 4, 9, 12] as const
