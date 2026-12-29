/**
 * Stock page helpers that do not touch the database: totals for the tiles,
 * grouping by category, the count-mode differences and the optional columns.
 */
import { effectiveLowStock } from './stockLevel'

export interface StockProduct {
  id: number
  name: string
  stockQty: number
  purchasePrice?: number | null
  sellingPrice?: number | null
  price?: number | null
  lowStockThreshold?: number | null
  categoryId?: number | null
  categoryName?: string | null
  shelf_location?: string | null
}

export type StockStatus = 'in' | 'low' | 'out'

export function stockStatus(product: Pick<StockProduct, 'stockQty' | 'lowStockThreshold'>, shopLow: number): StockStatus {
  if (!(Number(product.stockQty) > 0)) return 'out'
  if (Number(product.stockQty) <= effectiveLowStock(product.lowStockThreshold ?? undefined, shopLow)) return 'low'
  return 'in'
}

const sell = (product: StockProduct) => Number(product.sellingPrice ?? product.price ?? 0) || 0
const cost = (product: StockProduct) => Number(product.purchasePrice) || 0
const round2 = (value: number) => Math.round(value * 100) / 100

export interface StockTotals {
  products: number
  inStock: number
  low: number
  out: number
  /** Stock (above 0) × purchase price, and × selling price. */
  valueCost: number
  valueSell: number
  /** Products with stock but no purchase price (left out of valueCost). */
  noCost: number
}

export function stockTotals(products: StockProduct[], shopLow: number): StockTotals {
  const totals: StockTotals = { products: products.length, inStock: 0, low: 0, out: 0, valueCost: 0, valueSell: 0, noCost: 0 }
  for (const product of products) {
    const state = stockStatus(product, shopLow)
    if (state === 'in') totals.inStock += 1
    else if (state === 'low') totals.low += 1
    else totals.out += 1
    const qty = Math.max(0, Number(product.stockQty) || 0)
    if (qty > 0 && !(cost(product) > 0)) totals.noCost += 1
    totals.valueCost += qty * cost(product)
    totals.valueSell += qty * sell(product)
  }
  totals.valueCost = round2(totals.valueCost)
  totals.valueSell = round2(totals.valueSell)
  return totals
}

export interface CategoryGroup<T> {
  key: string
  name: string
  products: T[]
  /** Stock value at purchase price. */
  valueCost: number
}

/** Products by category (in the order given within each), categories A–Z, "No category" last. */
export function groupByCategory<T extends StockProduct>(products: T[]): Array<CategoryGroup<T>> {
  const groups = new Map<string, CategoryGroup<T>>()
  for (const product of products) {
    const name = product.categoryName?.trim() || 'No category'
    const key = product.categoryId ? String(product.categoryId) : 'none'
    const group = groups.get(key) ?? { key, name, products: [], valueCost: 0 }
    group.products.push(product)
    group.valueCost += Math.max(0, Number(product.stockQty) || 0) * cost(product)
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => ({ ...group, valueCost: round2(group.valueCost) }))
    .sort((a, b) => (a.key === 'none' ? 1 : b.key === 'none' ? -1 : a.name.localeCompare(b.name)))
}

export interface CountLine {
  expected: number
  counted: number | null
  cost: number
}

export interface CountSummary {
  /** Lines with a count typed or ticked. */
  counted: number
  total: number
  /** Lines counted more / less than expected. */
  over: number
  short: number
  /** Sum of counted − expected, in units and at purchase price. */
  units: number
  value: number
}

export function countSummary(lines: CountLine[]): CountSummary {
  const summary: CountSummary = { counted: 0, total: lines.length, over: 0, short: 0, units: 0, value: 0 }
  for (const line of lines) {
    if (line.counted === null || !Number.isFinite(line.counted)) continue
    summary.counted += 1
    const diff = Math.round((line.counted - line.expected) * 1000) / 1000
    if (diff > 0) summary.over += 1
    if (diff < 0) summary.short += 1
    summary.units += diff
    summary.value += diff * (Number(line.cost) || 0)
  }
  summary.units = Math.round(summary.units * 1000) / 1000
  summary.value = round2(summary.value)
  return summary
}

export type StockColumn = 'cost' | 'margin' | 'value' | 'shelf' | 'lastSold' | 'daysLeft' | 'mrp' | 'lowAt'

export const STOCK_COLUMNS: Array<{ key: StockColumn; label: string }> = [
  { key: 'daysLeft', label: 'Days left' },
  { key: 'lowAt', label: 'Low at' },
  { key: 'mrp', label: 'MRP' },
  { key: 'cost', label: 'Purchase price' },
  { key: 'margin', label: 'Margin %' },
  { key: 'value', label: 'Stock value' },
  { key: 'shelf', label: 'Shelf' },
  { key: 'lastSold', label: 'Last sold' },
]

export const DEFAULT_STOCK_COLUMNS: StockColumn[] = ['daysLeft', 'lowAt', 'mrp']

/** Saved column choice, keeping only known columns; the default when nothing usable is saved. */
export function parseStockColumns(saved: string | null | undefined): StockColumn[] {
  try {
    const list = JSON.parse(String(saved ?? ''))
    if (!Array.isArray(list)) return DEFAULT_STOCK_COLUMNS
    const known = new Set(STOCK_COLUMNS.map((column) => column.key))
    return list.filter((key): key is StockColumn => known.has(key))
  } catch {
    return DEFAULT_STOCK_COLUMNS
  }
}

/** Shelves in use, A–Z, for the count-mode picker. */
export function shelvesOf(products: StockProduct[]): string[] {
  return [...new Set(products.map((product) => product.shelf_location?.trim()).filter((shelf): shelf is string => !!shelf))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}
