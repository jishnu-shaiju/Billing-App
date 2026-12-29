import { describe, expect, it } from 'vitest'
import { cleanTillLayout, isCategoryColor, moveInOrder } from '../src/tillLayout'

describe('till layout for categories', () => {
  it('accepts palette colours and orders 1 to 999 only', () => {
    expect(cleanTillLayout([{ id: 1, color: '#2ECC8A', tillOrder: 1 }, { id: 2, color: '', tillOrder: null }])).toEqual([
      { id: 1, color: '#2ecc8a', tillOrder: 1 },
      { id: 2, color: null, tillOrder: null },
    ])
    expect(() => cleanTillLayout([{ id: 1, color: 'red' }])).toThrow(/colours shown/)
    expect(() => cleanTillLayout([{ id: 1, color: 'url(javascript:x)' }])).toThrow(/colours shown/)
    expect(() => cleanTillLayout([{ id: 1, tillOrder: 0 }])).toThrow(/1 to 999/)
    expect(() => cleanTillLayout([{ id: 1 }, { id: 1 }])).toThrow(/once/)
    expect(() => cleanTillLayout([])).toThrow(/Nothing/)
    expect(isCategoryColor('#7c5cff')).toBe(true)
  })

  it('moves entries up and down, not past the ends', () => {
    const list = [{ id: 1 }, { id: 2 }, { id: 3 }]
    expect(moveInOrder(list, 2, -1).map((entry) => entry.id)).toEqual([1, 3, 2])
    expect(moveInOrder(list, 0, -1)).toBe(list)
  })
})
