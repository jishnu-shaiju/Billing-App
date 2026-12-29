/**
 * Products page helpers that do not touch the database: the optional columns,
 * the price preview in the form, in-shop barcodes, category chips and paging.
 */
import { t } from './i18n'

export type ProductColumn = 'barcode' | 'category' | 'mrp' | 'cost' | 'margin' | 'sales' | 'stock' | 'status' | 'shelf'

export const PRODUCT_COLUMNS: Array<{ key: ProductColumn; label: string }> = [
  { key: 'barcode', label: 'Barcode' },
  { key: 'category', label: 'Category' },
  { key: 'mrp', label: 'MRP' },
  { key: 'cost', label: 'Cost' },
  { key: 'margin', label: 'Margin' },
  { key: 'sales', label: 'Sold, 30 days' },
  { key: 'stock', label: 'Stock' },
  { key: 'status', label: 'Status' },
  { key: 'shelf', label: 'Shelf' },
]

export const DEFAULT_PRODUCT_COLUMNS: ProductColumn[] = ['barcode', 'category', 'mrp', 'cost', 'margin', 'sales', 'stock', 'status']

/** Saved column choice, keeping only known columns; the default when nothing usable is saved. */
export function parseProductColumns(saved: string | null | undefined): ProductColumn[] {
  try {
    const list = JSON.parse(String(saved ?? ''))
    if (!Array.isArray(list)) return DEFAULT_PRODUCT_COLUMNS
    const known = new Set(PRODUCT_COLUMNS.map((column) => column.key))
    return list.filter((key): key is ProductColumn => known.has(key))
  } catch {
    return DEFAULT_PRODUCT_COLUMNS
  }
}

export interface PricePreview {
  /** Selling price − cost, per unit; null without both prices. */
  profit: number | null
  /** Profit as a percent of the selling price. */
  marginPct: number | null
  /** Selling prices include GST: the GST part of the price, and the price before it. */
  gstAmount: number
  beforeGst: number
  tone: 'ok' | 'warn' | 'bad' | 'muted'
}

const round2 = (value: number) => Math.round(value * 100) / 100

/** Live figures under the price boxes. Prices are GST-inclusive (see shared/billing.ts). */
export function pricePreview(costInput: unknown, sellingInput: unknown, gstSlab: unknown): PricePreview {
  const cost = Number(costInput) || 0
  const selling = Number(sellingInput) || 0
  const gst = Math.max(0, Number(gstSlab) || 0)
  const beforeGst = selling > 0 ? round2(selling / (1 + gst / 100)) : 0
  const gstAmount = selling > 0 ? round2(selling - beforeGst) : 0
  if (!(cost > 0) || !(selling > 0)) return { profit: null, marginPct: null, gstAmount, beforeGst, tone: 'muted' }
  const profit = round2(selling - cost)
  const marginPct = Math.round((profit / selling) * 1000) / 10
  const tone = profit < 0 ? 'bad' : marginPct < 5 ? 'warn' : 'ok'
  return { profit, marginPct, gstAmount, beforeGst, tone }
}

/** EAN-13 check digit for the first 12 digits. */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new Error('Need exactly 12 digits.')
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10
}

/**
 * A new in-shop barcode for loose items: EAN-13 starting with "2" (the range
 * kept for in-store codes), so scanners and label printers read it. Not one in `taken`.
 */
export function newShopBarcode(taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(Array.from(taken, (code) => String(code).trim()))
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let body = '2'
    for (let i = 0; i < 11; i += 1) body += String(Math.floor(random() * 10) % 10)
    const code = body + String(ean13CheckDigit(body))
    if (!used.has(code)) return code
  }
  throw new Error('Could not make a new barcode. Try again.')
}

export interface CategoryChip {
  id: number
  name: string
  count: number
}

/** Categories that have products, most products first (name for ties). */
export function categoryChips(products: Array<{ categoryId?: number | null; categoryName?: string | null }>): CategoryChip[] {
  const map = new Map<number, CategoryChip>()
  for (const product of products) {
    const id = Number(product.categoryId) || 0
    if (!id) continue
    const chip = map.get(id) ?? { id, name: product.categoryName?.trim() || 'Category', count: 0 }
    chip.count += 1
    map.set(id, chip)
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** Rows shown at a time; "Show more" adds this many again. */
export const PRODUCT_PAGE_SIZE = 100

export function showingText(shown: number, total: number, all: number): string {
  if (!total) return all ? t('No products match · {all} in all', { all }) : t('No products yet')
  const end = Math.min(shown, total)
  return total !== all ? t('Showing 1–{end} of {total} ({all} in all)', { end, total, all }) : t('Showing 1–{end} of {total}', { end, total })
}

/** Name for a copied product: "Rice 5 kg (copy)", then "(copy 2)" and so on if taken. */
export function copyName(name: string, existing: Iterable<string>): string {
  const base = name.replace(/\s*\(copy(?: \d+)?\)\s*$/i, '').trim()
  const taken = new Set(Array.from(existing, (value) => value.trim().toLowerCase()))
  let candidate = `${base} (copy)`
  for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) candidate = `${base} (copy ${n})`
  return candidate
}

/**
 * The second line shown under a product's name: its Malayalam name, else its short name,
 * else its item code or barcode.
 */
export function productSecondName(product: { name_ml?: string | null; short_name?: string | null; itemcode?: string | null; barcode?: string | null } | null | undefined): string {
  return product?.name_ml?.trim() || product?.short_name?.trim() || product?.itemcode?.trim() || product?.barcode?.trim() || ''
}

/** True when the second line is the Malayalam name (it is then set in Malayalam type). */
export const secondNameIsMalayalam = (product: { name_ml?: string | null } | null | undefined): boolean => Boolean(product?.name_ml?.trim())
