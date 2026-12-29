import { describe, expect, it } from 'vitest'
import { categoryOptions, categoryPath, parentError, treeOrder } from '../src/categoryTree'

const all = [
  { id: 1, name: 'Dairy', parentId: null },
  { id: 2, name: 'Milk', parentId: 1 },
  { id: 3, name: 'Bakery', parentId: null },
  { id: 4, name: 'Curd', parentId: 1 },
]

describe('sub-categories', () => {
  it('allows only one level', () => {
    expect(parentError(all, 3, 1)).toBeNull()
    expect(parentError(all, null, 1)).toBeNull()
    expect(parentError(all, 3, null)).toBeNull()
    expect(parentError(all, 1, 1)).toMatch(/inside itself/)
    expect(parentError(all, 3, 2)).toMatch(/itself a sub-category/)
    expect(parentError(all, 1, 3)).toMatch(/has sub-categories/)
    expect(parentError(all, 3, 99)).toMatch(/no longer exists/)
  })

  it('names and orders them under their parent', () => {
    expect(categoryPath(all[1], all)).toBe('Dairy › Milk')
    expect(categoryPath(all[0], all)).toBe('Dairy')
    expect(treeOrder([all[2], all[3], all[1], all[0]]).map((c) => c.name)).toEqual(['Bakery', 'Dairy', 'Curd', 'Milk'])
    // A sub-category whose parent is filtered out stays where it is.
    expect(treeOrder([all[1], all[2]]).map((c) => c.name)).toEqual(['Milk', 'Bakery'])
    expect(categoryOptions(all).map((option) => option.label)).toEqual(['Bakery', 'Dairy', 'Dairy › Curd', 'Dairy › Milk'])
  })
})
