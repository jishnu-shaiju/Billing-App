/**
 * Category defaults: values filled in on a new product when its category is
 * chosen (GST slab, HSN code, unit, low-stock level, usual supplier). Each one
 * is optional; null means "no default".
 */
import { BULK_GST_SLABS, isValidHsn } from './productBulk'

export interface CategoryDefaults {
  defaultGst: number | null
  defaultHsn: string | null
  defaultUnit: string | null
  defaultLowStock: number | null
  defaultSupplierId: number | null
}

const blank = (value: unknown) => value === undefined || value === null || String(value).trim() === ''

/** Checks and tidies defaults typed on the Categories page. Throws with a message the user can act on. */
export function cleanCategoryDefaults(input: Partial<Record<keyof CategoryDefaults, unknown>> | null | undefined): CategoryDefaults {
  const raw = input ?? {}
  const gst = blank(raw.defaultGst) ? null : Number(raw.defaultGst)
  if (gst !== null && !(BULK_GST_SLABS as readonly number[]).includes(gst)) throw new Error('Default GST must be 0, 5, 12, 18 or 28%.')
  const hsn = blank(raw.defaultHsn) ? null : String(raw.defaultHsn).trim()
  if (hsn !== null && !isValidHsn(hsn)) throw new Error('Default HSN code: 4, 6 or 8 digits.')
  const unit = blank(raw.defaultUnit) ? null : String(raw.defaultUnit).trim()
  if (unit !== null && unit.length > 20) throw new Error('Default unit: at most 20 characters.')
  const low = blank(raw.defaultLowStock) ? null : Number(raw.defaultLowStock)
  if (low !== null && (!Number.isInteger(low) || low < 0 || low > 100000)) throw new Error('Default low-stock level: a whole number, 0 or more.')
  const supplier = blank(raw.defaultSupplierId) ? null : Number(raw.defaultSupplierId)
  if (supplier !== null && (!Number.isInteger(supplier) || supplier <= 0)) throw new Error('Choose a supplier from the list.')
  return { defaultGst: gst, defaultHsn: hsn, defaultUnit: unit, defaultLowStock: low, defaultSupplierId: supplier }
}

/** "GST 5% · HSN 0401 · Kg · low at 10 · Fresh Farms" for the table, or '' when none are set. */
export function defaultsSummary(defaults: Partial<CategoryDefaults>, supplierName?: string | null): string {
  return [
    defaults.defaultGst !== null && defaults.defaultGst !== undefined ? `GST ${defaults.defaultGst}%` : '',
    defaults.defaultHsn ? `HSN ${defaults.defaultHsn}` : '',
    defaults.defaultUnit ?? '',
    defaults.defaultLowStock ? `low at ${defaults.defaultLowStock}` : '',
    defaults.defaultSupplierId ? (supplierName || 'supplier set') : '',
  ].filter(Boolean).join(' · ')
}
