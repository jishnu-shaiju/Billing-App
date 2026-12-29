import { roundMoney, roundQty } from './billing'

/*
 * Wastage: stock that left the shop without being sold. It is read from the
 * stock history, so everything already recorded counts: Adjust on the Stock
 * page (damaged, expired, lost, used in the shop), returns and delivery
 * complaints written off, and shortfalls found when counting.
 */

export type WasteKind = 'damaged' | 'expired' | 'lost' | 'used' | 'return' | 'count' | 'other'

export const WASTE_KINDS: WasteKind[] = ['damaged', 'expired', 'lost', 'used', 'return', 'count', 'other']

export const WASTE_LABELS: Record<WasteKind, string> = {
  damaged: 'Damaged',
  expired: 'Expired',
  lost: 'Lost or stolen',
  used: 'Used in the shop',
  return: 'Returned damaged',
  count: 'Short in count',
  other: 'Other',
}

/** Reasons offered when stock is removed by hand; each starts the saved reason text. */
export const REMOVE_REASONS = ['Damaged', 'Expired', 'Lost or stolen', 'Used in the shop', 'Other']
/** Reasons offered when stock is put back without a purchase. */
export const ADD_REASONS = ['Found during count', 'Returned (not billed)', 'Other']

/** Stock taken out by the app itself for something that is not a loss. */
const NOT_WASTE = /^(Sale|SaleRestore|SaleCancel|Return|Purchase|Repack|RepackUndo|Merge)[: ]/i

/**
 * What kind of loss a stock movement is; null if it is not a loss (a sale, a
 * purchase, a repack, stock added, a count that found more).
 */
export function wasteKind(type: string, reason: string | null | undefined, changeQty: number): WasteKind | null {
  if (!(changeQty < 0)) return null
  const text = (reason ?? '').trim()
  if (NOT_WASTE.test(text)) return null
  if (type === 'correction') return /^Stock page: counted/i.test(text) ? 'count' : null
  if (type !== 'remove') return null
  if (/^Damaged return:/i.test(text)) return 'return'
  // "Damaged: torn in delivery" (by hand) or "Damaged:CN-0007" / "Poor quality:CN-0007" (delivery complaint).
  if (/^(Damaged|Poor quality)\b/i.test(text)) return /:\s*CN-/i.test(text) ? 'return' : 'damaged'
  if (/^Expired\b/i.test(text)) return 'expired'
  if (/^Lost or stolen\b/i.test(text)) return 'lost'
  if (/^Used in the shop\b/i.test(text)) return 'used'
  return 'other'
}

/** The note typed after the reason ("Damaged: 3 packets torn" → "3 packets torn"). */
export function wasteNote(kind: WasteKind, reason: string | null | undefined): string {
  const text = (reason ?? '').trim()
  if (kind === 'count') return text.replace(/^Stock page:\s*/i, '')
  const cut = text.indexOf(':')
  return cut >= 0 ? text.slice(cut + 1).trim() : ''
}

export interface WasteRow {
  id: number
  /** When, as stored (UTC "YYYY-MM-DD HH:MM:SS"). */
  at: string
  /** Local day, YYYY-MM-DD. */
  day: string
  productId: number
  productName: string
  categoryName: string
  unit: string
  quantity: number
  kind: WasteKind
  note: string
  /** Quantity at today's cost price; 0 when the product has no cost. */
  value: number
  by: string | null
}

export interface WasteSummary {
  value: number
  entries: number
  /** Loss as a share of sales in the same days, 0–100; null without sales. */
  percentOfSales: number | null
  byKind: Array<{ kind: WasteKind; label: string; value: number; entries: number }>
  /** Products losing the most money, biggest first. */
  topProducts: Array<{ productId: number; productName: string; unit: string; quantity: number; value: number; entries: number }>
  /** Entries whose product has no cost price, so their loss shows as ₹0. */
  noCost: number
}

export function summarizeWastage(rows: WasteRow[], sales: number, top = 5): WasteSummary {
  const kinds = new Map<WasteKind, { value: number; entries: number }>()
  const products = new Map<number, { productId: number; productName: string; unit: string; quantity: number; value: number; entries: number }>()
  let value = 0
  let noCost = 0
  for (const row of rows) {
    value += row.value
    if (!(row.value > 0)) noCost += 1
    const kind = kinds.get(row.kind) ?? { value: 0, entries: 0 }
    kind.value += row.value
    kind.entries += 1
    kinds.set(row.kind, kind)
    const product = products.get(row.productId) ?? { productId: row.productId, productName: row.productName, unit: row.unit, quantity: 0, value: 0, entries: 0 }
    product.quantity += row.quantity
    product.value += row.value
    product.entries += 1
    products.set(row.productId, product)
  }
  const total = roundMoney(value)
  return {
    value: total,
    entries: rows.length,
    percentOfSales: sales > 0 ? Math.round((total / sales) * 1000) / 10 : null,
    byKind: WASTE_KINDS
      .filter((kind) => kinds.has(kind))
      .map((kind) => ({ kind, label: WASTE_LABELS[kind], value: roundMoney(kinds.get(kind)!.value), entries: kinds.get(kind)!.entries }))
      .sort((a, b) => b.value - a.value || b.entries - a.entries),
    topProducts: [...products.values()]
      .map((product) => ({ ...product, quantity: roundQty(product.quantity), value: roundMoney(product.value) }))
      .sort((a, b) => b.value - a.value || b.quantity - a.quantity)
      .slice(0, top),
    noCost,
  }
}
