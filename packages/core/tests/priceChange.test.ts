import { describe, expect, it } from 'vitest'
import { costChange, costChangeText } from '../src/priceChange'

describe('cost changes', () => {
  it('compares with the last cost', () => {
    expect(costChange(25, 28)).toEqual({ pct: 12, previous: 25, tone: 'up-big' })
    expect(costChange(25, 26)).toEqual({ pct: 4, previous: 25, tone: 'up' })
    expect(costChange(25, 24)).toEqual({ pct: -4, previous: 25, tone: 'down' })
    expect(costChange(25, 25.1)).toBeNull()
    expect(costChange(0, 25)).toBeNull()
    expect(costChange(25, '')).toBeNull()
    expect(costChangeText({ pct: 12, previous: 25, tone: 'up-big' })).toBe('▲ 12% vs last ₹25.00')
  })
})
