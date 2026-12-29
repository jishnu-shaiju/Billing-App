import { describe, expect, it } from 'vitest'
import { matchOrderText, parseOrderText, pastedQuantity, pastedResult, pastedRows, quantityForProduct } from '../src/orderText'

const products = [
  { id: 1, name: 'Sugar', unit: 'Kg', name_ml: 'പഞ്ചസാര' },
  { id: 2, name: 'MILMA MILK 500ML', unit: 'Nos' },
  { id: 3, name: 'Aashirvaad Atta 5kg', unit: 'Nos' },
  { id: 4, name: 'Tomato', unit: 'Kg', name_ml: 'തക്കാളി' },
  { id: 5, name: 'Onion', unit: 'Kg' },
  { id: 6, name: 'Egg', unit: 'Nos' },
  { id: 7, name: 'Coconut Oil', unit: 'Litre' },
  { id: 8, name: 'Bread', unit: 'Nos' },
  { id: 9, name: 'Marie Biscuit', unit: 'Packet' },
  { id: 10, name: '7UP 500ML', unit: 'Nos' },
]

describe('reading a pasted WhatsApp order', () => {
  it('splits lines and commas, drops greetings and bullets, reads amounts at either end', () => {
    const lines = parseOrderText('Hi chetta\n- 2 kg sugar, tomato 500g\n1. Bread x2\n3 packet biscuit\nThank you')
    expect(lines.map((line) => [line.name, line.amount, line.unit])).toEqual([
      ['sugar', 2, 'kg'],
      ['tomato', 500, 'g'],
      ['Bread', 2, ''],
      ['biscuit', 3, 'packet'],
    ])
  })

  it('reads half, fractions and Malayalam units', () => {
    expect(parseOrderText('half kg onion')[0]).toMatchObject({ name: 'onion', amount: 0.5, unit: 'kg' })
    expect(parseOrderText('onion 1/2 kg')[0]).toMatchObject({ name: 'onion', amount: 0.5, unit: 'kg' })
    expect(parseOrderText('അര കിലോ പഞ്ചസാര')[0]).toMatchObject({ name: 'പഞ്ചസാര', amount: 0.5, unit: 'kg' })
    expect(parseOrderText('7up')[0]).toMatchObject({ name: '7up', amount: null })
  })

  it('turns the amount into the product\'s unit', () => {
    expect(quantityForProduct({ amount: 500, unit: 'g' }, 'Kg')).toBe(0.5)
    expect(quantityForProduct({ amount: 2, unit: 'kg' }, 'Gram')).toBe(2000)
    expect(quantityForProduct({ amount: 500, unit: '' }, 'Kg')).toBe(0.5) // "sugar 500" = 500 g
    expect(quantityForProduct({ amount: 2, unit: '' }, 'Kg')).toBe(2)
    expect(quantityForProduct({ amount: 1, unit: 'dozen' }, 'Nos')).toBe(12)
    expect(quantityForProduct({ amount: 1, unit: 'l' }, 'Kg')).toBeNull() // litres of a Kg product
    expect(quantityForProduct({ amount: 2, unit: 'kg' }, 'Nos')).toBeNull()
  })

  it('matches products, with sizes kept as part of a packed product\'s name', () => {
    const text = '2 kg sugar\n1 Milma milk 500ml\natta 5kg\neggs 1 dozen\nCoconut oil 1 l\n7up\nsomething odd'
    const result = matchOrderText(text, products).map((match) => [match.line.raw, match.product?.id ?? null, match.quantity])
    expect(result).toEqual([
      ['2 kg sugar', 1, 2],
      ['1 Milma milk 500ml', 2, 1],
      ['atta 5kg', 3, 1],
      ['eggs 1 dozen', 6, 12],
      ['Coconut oil 1 l', 7, 1],
      ['7up', 10, 1],
      ['something odd', null, null],
    ])
  })

  it('finds Malayalam names, and offers other matches to choose from', () => {
    const [sugar] = matchOrderText('പഞ്ചസാര 1 kg', products)
    expect(sugar.product?.id).toBe(1)
    const [milk] = matchOrderText('milk', [...products, { id: 11, name: 'Milma Milk 1L', unit: 'Nos' }])
    expect(milk.options.map((option) => option.id)).toEqual([2, 11])
  })
})

describe('a pasted order on the Sales screens', () => {
  it('ticks the lines it found and leaves an unknown one unticked', () => {
    const rows = pastedRows('2 kg sugar\ntomato 500g\n3 eggs\ndragon fruit 1', products)
    expect(rows.map((row) => [row.productId, row.quantity, row.include])).toEqual([[1, '2', true], [4, '0.5', true], [6, '3', true], [0, '1', false]])
  })

  it('gives the lines for the bill and the names that were not found', () => {
    const result = pastedResult(pastedRows('2 kg sugar, 3 eggs, dragon fruit 1', products))
    expect(result.lines.map((line) => [line.product.id, line.quantity])).toEqual([[1, 2], [6, 3]])
    expect(result.missing).toEqual(['dragon fruit'])
    expect(result.wrong).toEqual([])
  })

  it('leaves out an unticked line and one set to none of these, without calling them missing', () => {
    const rows = pastedRows('2 kg sugar, 3 eggs', products)
    rows[0].include = false
    rows[1].productId = 0
    expect(pastedResult(rows)).toEqual({ lines: [], missing: [], wrong: [] })
  })

  it('refuses a quantity that cannot go on a bill', () => {
    expect(pastedQuantity('0.5', 'Kg')).toBe(0.5)
    expect(pastedQuantity('2', 'Nos')).toBe(2)
    expect(pastedQuantity('1.5', 'Nos')).toBeNull()
    expect(pastedQuantity('', 'Kg')).toBeNull()
    expect(pastedQuantity('0', 'Kg')).toBeNull()
    expect(pastedQuantity('abc', 'Nos')).toBeNull()
    expect(pastedQuantity('200000', 'Nos')).toBeNull()
    const rows = pastedRows('3 eggs', products)
    rows[0].quantity = '2.5'
    expect(pastedResult(rows).wrong).toEqual([rows[0].key])
  })
})
