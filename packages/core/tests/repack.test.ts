import { describe, expect, it } from 'vitest'
import { cleanRepack, expectedPacks, repackMath } from '../src/repack'

const base = { sourceCost: 40, targetCost: 0, targetStock: 0 }

describe('expectedPacks', () => {
  it('counts whole packs the bulk can fill', () => {
    expect(expectedPacks(50, 1)).toBe(50)
    expect(expectedPacks(50, 0.5)).toBe(100)
    expect(expectedPacks(10, 3)).toBe(3)
    expect(expectedPacks(0.3, 0.1)).toBe(3)
  })
  it('is unknown without a pack size', () => {
    expect(expectedPacks(50, null)).toBeNull()
    expect(expectedPacks(50, 0)).toBeNull()
  })
})

describe('repackMath', () => {
  it('shares the cost of the bulk used over the packs made, so loss is in the cost', () => {
    const math = repackMath({ ...base, sourceQty: 50, packsMade: 49, perPack: 1 })
    expect(math.lossQty).toBe(1)
    expect(math.lossPercent).toBe(2)
    expect(math.costPerPack).toBe(40.82)
    expect(math.newTargetCost).toBe(40.82)
    expect(math.problem).toBeNull()
  })

  it('averages the cost with packs already in stock', () => {
    const math = repackMath({ sourceQty: 10, packsMade: 10, perPack: 1, sourceCost: 50, targetCost: 40, targetStock: 10 })
    expect(math.costPerPack).toBe(50)
    expect(math.newTargetCost).toBe(45)
  })

  it('takes the new cost alone when the packs had no cost or the stock is below zero', () => {
    expect(repackMath({ sourceQty: 10, packsMade: 20, perPack: 0.5, sourceCost: 50, targetCost: 0, targetStock: 30 }).newTargetCost).toBe(25)
    expect(repackMath({ sourceQty: 10, packsMade: 20, perPack: 0.5, sourceCost: 50, targetCost: 99, targetStock: -4 }).newTargetCost).toBe(25)
  })

  it('works without a pack size: no loss is known', () => {
    const math = repackMath({ ...base, sourceQty: 1, packsMade: 24, perPack: null })
    expect(math.lossQty).toBe(0)
    expect(math.costPerPack).toBe(1.67)
  })

  it('refuses more packs than the bulk can fill, but lets a rounding difference pass', () => {
    expect(repackMath({ ...base, sourceQty: 50, packsMade: 60, perPack: 1 }).problem).toMatch(/more than/)
    const close = repackMath({ ...base, sourceQty: 50, packsMade: 50.5, perPack: 1 })
    expect(close.problem).toBeNull()
    expect(close.lossQty).toBe(0)
  })

  it('gives no cost when the bulk has none', () => {
    expect(repackMath({ sourceQty: 5, packsMade: 5, perPack: 1, sourceCost: 0, targetCost: 12, targetStock: 3 }).costPerPack).toBe(0)
  })
})

describe('cleanRepack', () => {
  const good = { sourceId: 1, targetId: 2, sourceQty: 50, packsMade: 49, perPack: 1 }
  it('accepts a full repack and trims the note', () => {
    expect(cleanRepack({ ...good, note: `  spilled ${'x'.repeat(300)}` })).toMatchObject({ sourceId: 1, targetId: 2, sourceQty: 50, packsMade: 49, perPack: 1, updateCost: true })
    expect(cleanRepack({ ...good, note: 'x'.repeat(300) }).note).toHaveLength(150)
    expect(cleanRepack({ ...good, perPack: '', updateCost: false })).toMatchObject({ perPack: null, updateCost: false, note: null })
  })
  it('refuses bad input', () => {
    expect(() => cleanRepack(null)).toThrow(/bulk product/)
    expect(() => cleanRepack({ ...good, targetId: 1 })).toThrow(/different/)
    expect(() => cleanRepack({ ...good, sourceQty: 0 })).toThrow(/how much/)
    expect(() => cleanRepack({ ...good, packsMade: -3 })).toThrow(/how many/)
    expect(() => cleanRepack({ ...good, packsMade: 1e9 })).toThrow(/how many/)
    expect(() => cleanRepack({ ...good, perPack: -1 })).toThrow(/pack size/)
    expect(() => cleanRepack({ ...good, sourceId: 1.5 })).toThrow(/bulk product/)
  })
})
