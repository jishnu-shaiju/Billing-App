import { describe, expect, it } from 'vitest'
import { autoScale, formatMeasure, parseMeasure, quantityInScale, weightPresets } from '../src/quickWeight'

describe('quick key weight box', () => {
  it('offers 100 g to 10 kg in the product unit', () => {
    expect(weightPresets('Kg')).toEqual([0.1, 0.25, 0.5, 1, 5, 10])
    expect(weightPresets('Gram')).toEqual([100, 250, 500, 1000, 5000, 10000])
    expect(weightPresets('Litre')).toEqual([0.1, 0.25, 0.5, 1, 5, 10])
    expect(weightPresets('Nos')).toEqual([])
  })

  it('reads a plain number in the chosen scale', () => {
    expect(parseMeasure('500', 'Kg', 'small')).toEqual({ value: 0.5 })
    expect(parseMeasure('10', 'Kg', 'big')).toEqual({ value: 10 })
    expect(parseMeasure('1.25', 'Kg', 'big')).toEqual({ value: 1.25 })
    expect(parseMeasure('.5', 'Kg', 'big')).toEqual({ value: 0.5 })
    expect(parseMeasure('250', 'Gram', 'small')).toEqual({ value: 250 })
    expect(parseMeasure('2', 'Gram', 'big')).toEqual({ value: 2000 })
  })

  it('lets a typed unit override the switch', () => {
    expect(parseMeasure('500g', 'Kg', 'big')).toEqual({ value: 0.5 })
    expect(parseMeasure('500 gm', 'Kg', 'big')).toEqual({ value: 0.5 })
    expect(parseMeasure('10kg', 'Kg', 'small')).toEqual({ value: 10 })
    expect(parseMeasure('1.5 KG', 'Kg', 'small')).toEqual({ value: 1.5 })
    expect(parseMeasure('750ml', 'Litre', 'big')).toEqual({ value: 0.75 })
    expect(parseMeasure('2l', 'Litre', 'small')).toEqual({ value: 2 })
  })

  it('refuses empty, zero, too much, part grams and the wrong unit', () => {
    expect(parseMeasure('', 'Kg', 'big')).toHaveProperty('error')
    expect(parseMeasure('0', 'Kg', 'big')).toHaveProperty('error')
    expect(parseMeasure('abc', 'Kg', 'big')).toHaveProperty('error')
    expect(parseMeasure('1001', 'Kg', 'big')).toHaveProperty('error')
    expect(parseMeasure('1.2345', 'Kg', 'big')).toHaveProperty('error')
    expect(parseMeasure('250.5', 'Kg', 'small')).toHaveProperty('error')
    expect(parseMeasure('500ml', 'Kg', 'big')).toHaveProperty('error')
    expect(parseMeasure('2kg', 'Nos', 'big')).toHaveProperty('error')
  })

  it('shows quantities readably', () => {
    expect(formatMeasure(0.5, 'Kg')).toBe('500 g')
    expect(formatMeasure(0.25, 'Kg')).toBe('250 g')
    expect(formatMeasure(10, 'Kg')).toBe('10 kg')
    expect(formatMeasure(1.25, 'Kg')).toBe('1.25 kg')
    expect(formatMeasure(1500, 'Gram')).toBe('1.5 kg')
    expect(formatMeasure(0.75, 'Litre')).toBe('750 ml')
    expect(formatMeasure(3, 'Nos')).toBe('3 Nos')
    expect(formatMeasure(2, undefined)).toBe('2 Nos')
  })

  it('picks and converts the scale', () => {
    expect(autoScale(0.5, 'Kg')).toBe('small')
    expect(autoScale(1, 'Kg')).toBe('big')
    expect(quantityInScale(0.5, 'Kg', 'small')).toBe(500)
    expect(quantityInScale(1.25, 'Kg', 'big')).toBe(1.25)
  })
})
