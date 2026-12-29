import { describe, expect, it } from 'vitest'
import { cashSuggestions } from '../src/cashTender'
import { createScanBuffer } from '../src/scanBuffer'

describe('cash buttons', () => {
  it('rounds the bill up to likely notes', () => {
    expect(cashSuggestions(1107)).toEqual([1110, 1150, 1200, 1500])
    expect(cashSuggestions(87.5)).toEqual([90, 100, 500, 2000])
    expect(cashSuggestions(240)).toEqual([250, 300, 500, 2000])
  })
  it('leaves out the bill itself and repeats', () => {
    expect(cashSuggestions(500)).toEqual([2000])
    expect(cashSuggestions(100)).toEqual([500, 2000])
    expect(cashSuggestions(2000)).toEqual([])
  })
  it('gives nothing for an empty bill', () => {
    expect(cashSuggestions(0)).toEqual([])
    expect(cashSuggestions(Number.NaN)).toEqual([])
  })
})

describe('scanner burst', () => {
  const type = (buffer: ReturnType<typeof createScanBuffer>, text: string, start: number, gap: number) => {
    let t = start
    for (const char of text) {
      buffer.push(char, t)
      t += gap
    }
    return t - gap
  }

  it('takes a fast burst ending in Enter as a scan', () => {
    const buffer = createScanBuffer()
    const last = type(buffer, '8901234567890', 1000, 8)
    expect(buffer.end(last + 10)).toBe('8901234567890')
  })

  it('ignores a person typing', () => {
    const buffer = createScanBuffer()
    const last = type(buffer, '12345', 1000, 180)
    expect(buffer.end(last + 150)).toBeNull()
  })

  it('ignores short bursts and starts again after a pause', () => {
    const buffer = createScanBuffer()
    expect(buffer.end(type(buffer, '12', 1000, 5) + 5)).toBeNull()
    type(buffer, 'abc', 2000, 5)
    const last = type(buffer, '4006381333931', 3000, 6)
    expect(buffer.end(last + 6)).toBe('4006381333931')
  })
})
