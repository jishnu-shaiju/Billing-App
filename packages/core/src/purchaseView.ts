/** Purchases page helpers: steps, margin warning, saved draft, history filters. No React, no IPC. */

export interface PurchaseStep {
  label: string
  done: boolean
}

/** The three steps of a purchase and, while Complete cannot be pressed, the reason why. */
export function purchaseSteps(input: { hasSupplier: boolean; items: number; badLines: number; paidTooMuch: boolean }): { steps: PurchaseStep[]; blocked: string | null } {
  const itemsDone = input.items > 0 && input.badLines === 0
  const steps: PurchaseStep[] = [
    { label: 'Supplier', done: input.hasSupplier },
    { label: 'Items', done: itemsDone },
    { label: 'Payment', done: input.hasSupplier && itemsDone && !input.paidTooMuch },
  ]
  let blocked: string | null = null
  if (!input.hasSupplier) blocked = 'Pick a supplier first.'
  else if (input.items === 0) blocked = 'Add at least one item.'
  else if (input.badLines) blocked = `${input.badLines} item${input.badLines === 1 ? ' has' : 's have'} no quantity.`
  else if (input.paidTooMuch) blocked = 'Paid now is more than the total.'
  return { steps, blocked }
}

/**
 * Margin left after this cost. Cost is before GST; the selling price includes GST.
 * tone: bad = sells at a loss, warn = under 5%, null = fine or unknown.
 */
export function purchaseMargin(cost: number, gstSlab: number, sellingPrice: number | undefined): { pct: number; tone: 'bad' | 'warn' | null } | null {
  if (!(sellingPrice && sellingPrice > 0) || !(cost >= 0)) return null
  const beforeGst = sellingPrice / (1 + (gstSlab || 0) / 100)
  const pct = Math.round(((beforeGst - cost) / beforeGst) * 1000) / 10
  return { pct, tone: pct < 0 ? 'bad' : pct < 5 ? 'warn' : null }
}

export interface DraftLine {
  productId: number
  quantity: number
  purchasePrice: number
  batchNo?: string
  expiryDate?: string
}

export interface PurchaseDraft {
  supplierId: number | null
  paymentTerms: string
  paidNow: string
  supplierBillNo: string
  notes: string
  lines: DraftLine[]
  savedAt: string
}

export const PURCHASE_DRAFT_KEY = 'purchases.draft'
const TERMS = ['cash', 'credit', 'cheque', 'online']
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')

/** Reads a saved draft; anything malformed is dropped rather than trusted. */
export function parseDraft(raw: string | null): PurchaseDraft | null {
  if (!raw) return null
  let data: unknown
  try { data = JSON.parse(raw) } catch { return null }
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  const lines = Array.isArray(d.lines) ? d.lines.flatMap((entry): DraftLine[] => {
    if (!entry || typeof entry !== 'object') return []
    const l = entry as Record<string, unknown>
    const productId = Number(l.productId)
    const quantity = Number(l.quantity)
    const purchasePrice = Number(l.purchasePrice)
    if (!Number.isInteger(productId) || productId <= 0 || !(quantity > 0) || !(purchasePrice >= 0) || !Number.isFinite(purchasePrice)) return []
    const expiry = text(l.expiryDate, 10)
    return [{ productId, quantity, purchasePrice, batchNo: text(l.batchNo, 40) || undefined, expiryDate: /^\d{4}-\d{2}-\d{2}$/.test(expiry) ? expiry : undefined }]
  }) : []
  if (!lines.length) return null
  const supplierId = Number(d.supplierId)
  return {
    supplierId: Number.isInteger(supplierId) && supplierId > 0 ? supplierId : null,
    paymentTerms: TERMS.includes(String(d.paymentTerms)) ? String(d.paymentTerms) : 'cash',
    paidNow: /^\d*(\.\d{0,2})?$/.test(text(d.paidNow, 15)) ? text(d.paidNow, 15) : '',
    supplierBillNo: text(d.supplierBillNo, 40),
    notes: text(d.notes, 500),
    lines,
    savedAt: text(d.savedAt, 40),
  }
}

export type HistoryRange = '7' | '30' | '90' | 'all'

/** Completed purchases matching a supplier, a period and a search word, newest first. */
export function filterPurchases<T extends { supplierId: number; supplierName?: string; invoiceNumber: string; supplierBillNo?: string | null; purchaseDate: string; createdAt: string }>(
  rows: T[], filter: { supplierId: number | null; range: HistoryRange; search: string }, today: Date,
): T[] {
  const word = filter.search.trim().toLowerCase()
  let from = ''
  if (filter.range !== 'all') {
    const start = new Date(today)
    start.setDate(start.getDate() - Number(filter.range) + 1)
    from = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`
  }
  return rows
    .filter((row) => (filter.supplierId === null || row.supplierId === filter.supplierId)
      && (!from || (row.purchaseDate || row.createdAt).slice(0, 10) >= from)
      && (!word || `${row.invoiceNumber} ${row.supplierName ?? ''} ${row.supplierBillNo ?? ''}`.toLowerCase().includes(word)))
    .sort((a, b) => (b.purchaseDate || b.createdAt).localeCompare(a.purchaseDate || a.createdAt) || b.createdAt.localeCompare(a.createdAt))
}
