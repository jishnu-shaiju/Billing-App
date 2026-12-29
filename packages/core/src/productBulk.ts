/**
 * Products page, "select many": one change applied to several products.
 * The plan is worked out here (pure, tested) and applied by the main process
 * in one transaction, so either every listed product changes or none does.
 */

export const BULK_GST_SLABS = [0, 5, 12, 18, 28] as const
export const BULK_MAX_PRODUCTS = 1000

export type BulkChange =
  | { kind: 'category'; categoryId: number }
  | { kind: 'gst'; gstSlab?: number | null; hsn?: string | null }
  | { kind: 'price'; percent: number; roundToRupee?: boolean }
  | { kind: 'active'; active: boolean }

export interface BulkProduct {
  id: number
  name: string
  sellingPrice: number
  purchasePrice?: number | null
  mrp?: number | null
  active?: boolean | number | null
}

export interface BulkPlanRow {
  id: number
  name: string
  /** Column → new value, only for what changes. */
  set: Partial<{ categoryId: number; gstSlab: number; hsn: string | null; sellingPrice: number; active: number }>
  before?: number
  after?: number
}

export interface BulkPlan {
  rows: BulkPlanRow[]
  skipped: Array<{ id: number; name: string; reason: string }>
}

/** HSN codes are 4, 6 or 8 digits. */
export const isValidHsn = (value: string) => /^(\d{4}|\d{6}|\d{8})$/.test(value)

/** Checks the change itself; returns an error message or null. */
export function bulkChangeError(change: BulkChange | null | undefined): string | null {
  if (!change || typeof change !== 'object') return 'Choose what to change.'
  switch (change.kind) {
    case 'category':
      return Number.isInteger(change.categoryId) && change.categoryId > 0 ? null : 'Choose a category.'
    case 'gst': {
      const hasSlab = change.gstSlab !== undefined && change.gstSlab !== null
      const hsn = String(change.hsn ?? '').trim()
      if (!hasSlab && !hsn) return 'Choose a GST slab or enter an HSN code.'
      if (hasSlab && !(BULK_GST_SLABS as readonly number[]).includes(Number(change.gstSlab))) return 'GST slab must be 0, 5, 12, 18 or 28%.'
      if (hsn && !isValidHsn(hsn)) return 'HSN code: 4, 6 or 8 digits.'
      return null
    }
    case 'price':
      if (!Number.isFinite(change.percent) || change.percent === 0) return 'Enter a percentage, e.g. 5 or -10.'
      if (change.percent < -50 || change.percent > 100) return 'Change prices by -50% to +100% at a time.'
      return null
    case 'active':
      return typeof change.active === 'boolean' ? null : 'Choose activate or deactivate.'
    default:
      return 'Unknown change.'
  }
}

const money = (value: number) => Math.round(value * 100) / 100

/** What the change does to each product, and which products it leaves alone (with why). */
export function planBulkChange(products: BulkProduct[], change: BulkChange): BulkPlan {
  const rows: BulkPlanRow[] = []
  const skipped: BulkPlan['skipped'] = []
  for (const product of products) {
    switch (change.kind) {
      case 'category':
        rows.push({ id: product.id, name: product.name, set: { categoryId: change.categoryId } })
        break
      case 'gst': {
        const set: BulkPlanRow['set'] = {}
        if (change.gstSlab !== undefined && change.gstSlab !== null) set.gstSlab = Number(change.gstSlab)
        const hsn = String(change.hsn ?? '').trim()
        if (hsn) set.hsn = hsn
        rows.push({ id: product.id, name: product.name, set })
        break
      }
      case 'price': {
        const before = money(Number(product.sellingPrice) || 0)
        let after = money(before * (1 + change.percent / 100))
        if (change.roundToRupee) after = Math.round(after)
        const mrp = Number(product.mrp) || 0
        const cost = Number(product.purchasePrice) || 0
        if (before <= 0) skipped.push({ id: product.id, name: product.name, reason: 'has no price yet' })
        else if (after <= 0) skipped.push({ id: product.id, name: product.name, reason: 'price would be ₹0' })
        else if (mrp > 0 && after > mrp + 0.004) skipped.push({ id: product.id, name: product.name, reason: `would be above the MRP ₹${mrp.toFixed(2)}` })
        else if (cost > 0 && after < cost - 0.004) skipped.push({ id: product.id, name: product.name, reason: `would be below the cost ₹${cost.toFixed(2)}` })
        else if (after === before) skipped.push({ id: product.id, name: product.name, reason: 'price does not change' })
        else rows.push({ id: product.id, name: product.name, set: { sellingPrice: after }, before, after })
        break
      }
      case 'active':
        rows.push({ id: product.id, name: product.name, set: { active: change.active ? 1 : 0 } })
        break
    }
  }
  return { rows, skipped }
}

/** "Price +5% for 12 products" — the line kept in the activity log and shown in the toast. */
export function bulkChangeLabel(change: BulkChange): string {
  switch (change.kind) {
    case 'category': return 'Category changed'
    case 'gst': return [change.gstSlab !== undefined && change.gstSlab !== null ? `GST set to ${change.gstSlab}%` : '', String(change.hsn ?? '').trim() ? `HSN set to ${String(change.hsn).trim()}` : ''].filter(Boolean).join(', ')
    case 'price': return `Price ${change.percent > 0 ? '+' : ''}${change.percent}%${change.roundToRupee ? ' (rounded to the rupee)' : ''}`
    case 'active': return change.active ? 'Activated' : 'Deactivated'
  }
}
