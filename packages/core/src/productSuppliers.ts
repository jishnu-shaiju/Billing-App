/**
 * A product has one main supplier (products.purchasePlaceId) and may have other
 * suppliers it is also bought from (table product_suppliers).
 */

/** Most other suppliers one product can have. */
export const MAX_OTHER_SUPPLIERS = 10

/**
 * The other suppliers to store: whole positive ids, each once, in the order
 * given, without the main supplier. Throws when there are too many.
 */
export function cleanOtherSupplierIds(input: unknown, mainSupplierId: number | null | undefined): number[] {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) throw new Error('The other suppliers are not a list.')
  const main = Number(mainSupplierId) || 0
  const ids: number[] = []
  for (const raw of input) {
    const id = Number(raw)
    if (!Number.isInteger(id) || id <= 0) throw new Error('One of the other suppliers is not valid.')
    if (id === main || ids.includes(id)) continue
    ids.push(id)
  }
  if (ids.length > MAX_OTHER_SUPPLIERS) throw new Error(`A product can have at most ${MAX_OTHER_SUPPLIERS} other suppliers.`)
  return ids
}

/** Whether the product comes from this supplier (main or other). */
export function productHasSupplier(product: { purchasePlaceId?: number | null; otherSupplierIds?: number[] }, supplierId: number): boolean {
  return product.purchasePlaceId === supplierId || Boolean(product.otherSupplierIds?.includes(supplierId))
}

/**
 * Other suppliers written in an import file cell: names or ids separated by
 * ";" or "|". Returns the ids found and the words that matched no supplier.
 */
export function parseOtherSuppliersCell(cell: unknown, suppliers: Array<{ id: number; name: string }>): { ids: number[]; unknown: string[] } {
  const ids: number[] = []
  const unknown: string[] = []
  for (const part of String(cell ?? '').split(/[;|]/)) {
    const word = part.trim()
    if (!word) continue
    const byId = /^\d+$/.test(word) ? suppliers.find((s) => s.id === Number(word)) : undefined
    const found = byId ?? suppliers.find((s) => s.name.trim().toLowerCase() === word.toLowerCase())
    if (!found) unknown.push(word)
    else if (!ids.includes(found.id)) ids.push(found.id)
  }
  return { ids, unknown }
}
