import { describe, expect, it } from 'vitest'
import { categoryGuesses } from '../src/categorySort'

const isUncat = (name: string) => name.trim().toLowerCase() === 'uncategorized'
const categories = [
  { id: 1, name: 'Uncategorized' },
  { id: 2, name: 'Dairy' },
  { id: 3, name: 'Biscuits' },
  { id: 4, name: 'Rice' },
]
const products = [
  { id: 10, name: 'Amul Milk 500ml', categoryId: 2 },
  { id: 11, name: 'Milma Milk 1L', categoryId: 2 },
  { id: 12, name: 'Parle G Biscuit', categoryId: 3 },
  { id: 13, name: 'Loose Sugar', categoryId: 1 },
]

describe('category guesses for uncategorized products', () => {
  it('uses products with similar names', () => {
    const [guess] = categoryGuesses([{ id: 20, name: 'Nandini Milk 500ml' }], products, categories, isUncat)
    expect(guess.categoryId).toBe(2)
    expect(guess.reason).toContain('Amul Milk')
  })

  it('falls back to a category whose name is in the product name, singular or plural', () => {
    expect(categoryGuesses([{ id: 21, name: 'Matta Rice 5kg' }], products, categories, isUncat)[0]).toMatchObject({ categoryId: 4, reason: 'name matches “Rice”' })
    expect(categoryGuesses([{ id: 22, name: 'Good Day Biscuit' }], products, categories, isUncat)[0].categoryId).toBe(3)
  })

  it('never suggests Uncategorized itself, and gives no guess when nothing matches', () => {
    const [sugar, soap] = categoryGuesses([{ id: 23, name: 'Brown Sugar' }, { id: 24, name: 'Lux Soap' }], products, categories, isUncat)
    expect(sugar.categoryId).toBeNull()
    expect(soap).toEqual({ productId: 24, categoryId: null, reason: '' })
  })
})
