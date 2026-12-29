import { describe, expect, it } from 'vitest'
import { weightForUnit } from '../src/scaleWeight'

describe('weight in the product unit', () => {
  it('gives kilograms, grams, or nothing for a unit a scale does not weigh', () => {
    expect(weightForUnit(1.25, 'Kg')).toBe(1.25)
    expect(weightForUnit(0.25, 'g')).toBe(250)
    expect(weightForUnit(1, 'Nos')).toBeNull()
  })
})
