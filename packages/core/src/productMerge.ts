import { looseKey } from './productSearch'

/*
 * Products page: duplicates (same name once case, spaces and signs are
 * ignored, or the same barcode) and merging them into one product.
 */

export interface MergeProduct {
  id: number
  name: string
  barcode?: string | null
  itemcode?: string | null
  short_name?: string | null
  name_ml?: string | null
  hsn?: string | null
  mrp?: number | null
  purchasePrice?: number | null
  stockQty: number
  active?: boolean | number | null
  shelf_location?: string | null
  purchasePlaceId?: number | null
}

export interface DuplicateGroup {
  /** 'chosen' = ticked by the user on the page. */
  reason: 'name' | 'barcode' | 'chosen'
  products: MergeProduct[]
}

export const MERGE_MAX_PRODUCTS = 20

const isCustom = (product: MergeProduct) => String(product.barcode ?? '').startsWith('CUSTOM-')

/** Groups of two or more products that look like the same item. A product is in at most one group. */
export function findDuplicateProducts(products: MergeProduct[]): DuplicateGroup[] {
  const regular = products.filter((product) => !isCustom(product))
  const parent = new Map<number, number>()
  const find = (id: number): number => { let root = id; while (parent.get(root) !== root) root = parent.get(root)!; parent.set(id, root); return root }
  regular.forEach((product) => parent.set(product.id, product.id))
  const byBarcode = new Map<string, number>()
  const byName = new Map<string, number>()
  const barcodeLinked = new Set<number>()
  for (const product of regular) {
    const code = String(product.barcode ?? '').trim().toUpperCase()
    if (code) {
      const other = byBarcode.get(code)
      if (other !== undefined) { parent.set(find(product.id), find(other)); barcodeLinked.add(product.id); barcodeLinked.add(other) } else byBarcode.set(code, product.id)
    }
    const name = looseKey(product.name)
    if (name.length >= 3) {
      const other = byName.get(name)
      if (other !== undefined) parent.set(find(product.id), find(other)); else byName.set(name, product.id)
    }
  }
  const groups = new Map<number, MergeProduct[]>()
  for (const product of regular) {
    const root = find(product.id)
    groups.set(root, [...(groups.get(root) ?? []), product])
  }
  return Array.from(groups.values())
    .filter((list) => list.length > 1)
    .map((list) => ({ reason: list.some((product) => barcodeLinked.has(product.id)) ? 'barcode' as const : 'name' as const, products: list }))
    .sort((a, b) => a.products[0].name.localeCompare(b.products[0].name))
}

/** The one to keep by default: active, then most stock, then the oldest (lowest id). */
export function productToKeep(products: MergeProduct[]): MergeProduct {
  return products.slice().sort((a, b) =>
    Number(Boolean(b.active)) - Number(Boolean(a.active)) || (Number(b.stockQty) || 0) - (Number(a.stockQty) || 0) || a.id - b.id)[0]
}

export function productMergeError(keepId: number, ids: number[]): string | null {
  if (!Number.isInteger(keepId) || keepId <= 0) return 'Choose the product to keep.'
  const others = ids.filter((id) => id !== keepId)
  if (!others.length) return 'Choose at least two products to merge.'
  if (ids.length > MERGE_MAX_PRODUCTS) return `Merge at most ${MERGE_MAX_PRODUCTS} products at a time.`
  return null
}

export interface ProductMergePlan {
  keepId: number
  removeIds: number[]
  stockQty: number
  /** Empty fields of the kept product filled from the others. */
  fill: Partial<Pick<MergeProduct, 'itemcode' | 'short_name' | 'name_ml' | 'hsn' | 'mrp' | 'shelf_location' | 'purchasePlaceId'>>
  /** Barcodes of the removed products: they will not scan any more. */
  lostBarcodes: string[]
}

const FILL_FIELDS = ['itemcode', 'short_name', 'name_ml', 'hsn', 'mrp', 'shelf_location', 'purchasePlaceId'] as const
const isEmpty = (value: unknown) => value === null || value === undefined || (typeof value === 'string' && !value.trim()) || (typeof value === 'number' && value <= 0)

export function planProductMerge(keep: MergeProduct, others: MergeProduct[]): ProductMergePlan {
  const fill: ProductMergePlan['fill'] = {}
  for (const field of FILL_FIELDS) {
    if (!isEmpty(keep[field])) continue
    const source = others.find((product) => !isEmpty(product[field]))
    if (source) (fill as Record<string, unknown>)[field] = source[field]
  }
  const stock = [keep, ...others].reduce((sum, product) => sum + (Number(product.stockQty) || 0), 0)
  return {
    keepId: keep.id,
    removeIds: others.map((product) => product.id),
    stockQty: Math.round(stock * 1000) / 1000,
    fill,
    lostBarcodes: others.map((product) => String(product.barcode ?? '').trim()).filter((code) => code && code.toUpperCase() !== String(keep.barcode ?? '').trim().toUpperCase()),
  }
}
