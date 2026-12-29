import { describe, expect, it } from 'vitest'
import { fitWithin, photoError } from '../src/productPhoto'

describe('product photos', () => {
  it('accepts small image data URLs only', () => {
    expect(photoError('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBeNull()
    expect(photoError('data:image/svg+xml;base64,PHN2Zz4=')).toMatch(/JPEG, PNG or WebP/)
    expect(photoError('data:image/png;base64,abc"onerror=')).toMatch(/JPEG, PNG or WebP/)
    expect(photoError('javascript:alert(1)')).toMatch(/JPEG/)
    expect(photoError(`data:image/png;base64,${'A'.repeat(200_001)}`)).toMatch(/too large/)
    expect(photoError(null)).toMatch(/Choose/)
  })
  it('scales the longer side down, never up', () => {
    expect(fitWithin(1280, 720)).toEqual({ width: 320, height: 180 })
    expect(fitWithin(600, 1200)).toEqual({ width: 160, height: 320 })
    expect(fitWithin(100, 80)).toEqual({ width: 100, height: 80 })
  })
})
