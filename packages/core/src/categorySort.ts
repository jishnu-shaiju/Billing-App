/*
 * Categories page: suggest a category for each uncategorized product, from
 * products with similar names that already have a proper category, or from a
 * category whose name appears in the product name. The user confirms each one.
 */
import { nameWords, suggestFromSimilar, type SuggestSource } from './productSuggest'

export interface SortCategory {
  id: number
  name: string
}

export interface CategoryGuess {
  productId: number
  categoryId: number | null
  /** Why: "like Amul Milk 500ml, Milma Milk" or "name has “Milk”". Empty when there is no guess. */
  reason: string
}

/** At most this many products are sorted in one go. */
export const SORT_MAX = 500

export function categoryGuesses(
  uncategorized: Array<{ id: number; name: string }>,
  products: SuggestSource[],
  categories: SortCategory[],
  isUncategorized: (name: string) => boolean,
): CategoryGuess[] {
  const usable = new Map(categories.filter((category) => !isUncategorized(category.name)).map((category) => [category.id, category]))
  const sources = products.filter((product) => product.categoryId != null && usable.has(Number(product.categoryId)))
  const categoryWords = [...usable.values()].map((category) => ({ id: category.id, name: category.name, words: nameWords(category.name) }))
  return uncategorized.slice(0, SORT_MAX).map((product) => {
    const similar = suggestFromSimilar(product.name, sources, product.id)
    if (similar?.categoryId != null && usable.has(similar.categoryId)) {
      return { productId: product.id, categoryId: similar.categoryId, reason: `like ${similar.basedOn.slice(0, 2).join(', ')}` }
    }
    const words = new Set(nameWords(product.name))
    const byName = categoryWords.find((category) => category.words.some((word) => words.has(word) || words.has(`${word}s`) || (word.endsWith('s') && words.has(word.slice(0, -1)))))
    if (byName) return { productId: product.id, categoryId: byName.id, reason: `name matches “${byName.name}”` }
    return { productId: product.id, categoryId: null, reason: '' }
  })
}
