/*
 * Categories on the till: a colour for each category (a stripe on its quick
 * keys) and the order its quick keys come in. Colours come from a fixed
 * palette that reads well on the dark sales screen.
 */

export const CATEGORY_COLORS: Array<{ value: string; label: string }> = [
  { value: '#2ecc8a', label: 'Green' },
  { value: '#4cc3ff', label: 'Blue' },
  { value: '#7c5cff', label: 'Purple' },
  { value: '#ff6bb5', label: 'Pink' },
  { value: '#ff6b6b', label: 'Red' },
  { value: '#ff9f43', label: 'Orange' },
  { value: '#f2d541', label: 'Yellow' },
  { value: '#a0a9be', label: 'Grey' },
]

const VALID = new Set(CATEGORY_COLORS.map((color) => color.value))
export const isCategoryColor = (value: unknown): value is string => typeof value === 'string' && VALID.has(value.toLowerCase())

export interface TillLayoutEntry {
  id: number
  color: string | null
  /** 1 comes first on the till; null = after the ordered ones, by sales. */
  tillOrder: number | null
}

/** Checks the layout sent from the Categories page. Throws a message for the user. */
export function cleanTillLayout(input: unknown): TillLayoutEntry[] {
  if (!Array.isArray(input) || !input.length) throw new Error('Nothing to save.')
  if (input.length > 500) throw new Error('At most 500 categories at a time.')
  const seen = new Set<number>()
  return input.map((raw) => {
    const entry = (raw ?? {}) as Record<string, unknown>
    const id = Number(entry.id)
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) throw new Error('Each category must appear once.')
    seen.add(id)
    const color = entry.color === null || entry.color === undefined || entry.color === '' ? null : entry.color
    if (color !== null && !isCategoryColor(color)) throw new Error('Choose one of the colours shown.')
    const order = entry.tillOrder === null || entry.tillOrder === undefined || entry.tillOrder === '' ? null : Number(entry.tillOrder)
    if (order !== null && (!Number.isInteger(order) || order < 1 || order > 999)) throw new Error('The till order must be a whole number from 1 to 999.')
    return { id, color: color === null ? null : String(color).toLowerCase(), tillOrder: order }
  })
}

/** Moves the entry at `index` up (-1) or down (+1) and numbers the ordered ones 1, 2, 3… */
export function moveInOrder<T extends { id: number }>(list: T[], index: number, step: -1 | 1): T[] {
  const target = index + step
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list
  const next = [...list]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}
