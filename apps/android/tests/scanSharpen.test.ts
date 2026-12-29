import { describe, expect, it } from 'vitest'
import { SHARPEN_RADII, sharpen, toGrey, toRgba, type GreyPicture } from '../src/scan/scanSharpen'

/** Bars 4 points wide with 2-point gaps, blurred the way a close camera blurs them. */
function softBars(): GreyPicture {
  const width = 120
  const height = 12
  const crisp = Array.from({ length: width }, (_, x) => (x < 12 || x >= 108 ? 220 : (x - 12) % 6 < 4 ? 30 : 220))
  const soft = crisp.map((_, x) => {
    let sum = 0
    let count = 0
    for (let d = -2; d <= 2; d += 1) if (crisp[x + d] !== undefined) { sum += crisp[x + d]; count += 1 }
    return Math.round(sum / count)
  })
  const data = new Uint8ClampedArray(width * height)
  for (let y = 0; y < height; y += 1) data.set(soft, y * width)
  return { width, height, data }
}

describe('scanSharpen', () => {
  it('turns colour points into brightness and back', () => {
    const grey = toGrey(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]), 3, 1)
    expect(Array.from(grey.data)).toEqual([255, 0, 76])
    expect(Array.from(toRgba(grey).slice(8))).toEqual([76, 76, 76, 255])
  })

  it('opens the grey gaps between soft bars', () => {
    const before = softBars()
    const middle = 6 * before.width
    // In the soft picture a gap between two bars is dark grey: nearer the bars than the paper.
    const gap = 12 + 6 * 5 + 4
    const bar = 12 + 6 * 5 + 1
    expect(before.data[middle + gap]).toBeLessThan(125)
    const after = sharpen(before, 3)
    expect(after.data[middle + gap] - after.data[middle + bar]).toBeGreaterThan((before.data[middle + gap] - before.data[middle + bar]) * 1.5)
    expect(after.data[middle + bar]).toBeLessThan(20)
    expect(after.data[middle + 2]).toBeGreaterThan(235)
  })

  it('leaves a flat picture flat and keeps its size', () => {
    const flat: GreyPicture = { width: 8, height: 5, data: new Uint8ClampedArray(40).fill(128) }
    const after = sharpen(flat, 6)
    expect(after.width).toBe(8)
    expect(after.height).toBe(5)
    expect(new Set(after.data).size).toBe(1)
  })

  it('tries several sizes, each at least one point', () => {
    expect(SHARPEN_RADII.length).toBeGreaterThan(1)
    for (const radius of SHARPEN_RADII) expect(radius).toBeGreaterThanOrEqual(1)
  })
})
