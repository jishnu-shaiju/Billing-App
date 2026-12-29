/*
 * Sub-categories, one level deep: a category may sit inside a top-level
 * category ("Dairy › Milk"). A sub-category cannot have sub-categories of its
 * own, and a category that has sub-categories cannot itself be moved inside another.
 */

export interface TreeCategory {
  id: number
  name: string
  parentId?: number | null
}

/** Why `parentId` cannot be the parent of category `id` (null for a new category), or null when it can. */
export function parentError(categories: TreeCategory[], id: number | null, parentId: number | null): string | null {
  if (parentId === null) return null
  if (!Number.isInteger(parentId) || parentId <= 0) return 'Choose a category to put it in.'
  if (id !== null && parentId === id) return 'A category cannot be inside itself.'
  const parent = categories.find((category) => category.id === parentId)
  if (!parent) return 'That category no longer exists.'
  if (parent.parentId) return `“${parent.name}” is itself a sub-category. Choose a main category.`
  if (id !== null && categories.some((category) => category.parentId === id)) return 'This category has sub-categories of its own, so it cannot go inside another.'
  return null
}

/** "Dairy › Milk" for a sub-category, the plain name otherwise. */
export function categoryPath(category: TreeCategory, all: TreeCategory[]): string {
  const parent = category.parentId ? all.find((entry) => entry.id === category.parentId) : undefined
  return parent ? `${parent.name} › ${category.name}` : category.name
}

/** Keeps the given order, but moves each sub-category right after its parent when the parent is in the list. */
export function treeOrder<T extends TreeCategory>(sorted: T[]): T[] {
  const present = new Set(sorted.map((category) => category.id))
  const children = new Map<number, T[]>()
  for (const category of sorted) {
    if (category.parentId && present.has(category.parentId)) {
      const list = children.get(category.parentId) ?? []
      list.push(category)
      children.set(category.parentId, list)
    }
  }
  const out: T[] = []
  for (const category of sorted) {
    if (category.parentId && present.has(category.parentId)) continue
    out.push(category, ...(children.get(category.id) ?? []))
  }
  return out
}

/** Options for a category select: tree order, sub-categories labelled "Parent › Child". */
export function categoryOptions(categories: TreeCategory[]): Array<{ id: number; label: string; isChild: boolean }> {
  const sorted = [...categories].sort((a, b) => a.name.localeCompare(b.name))
  return treeOrder(sorted).map((category) => ({ id: category.id, label: categoryPath(category, categories), isChild: Boolean(category.parentId && categories.some((entry) => entry.id === category.parentId)) }))
}
