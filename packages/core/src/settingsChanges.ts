import type { Settings } from './types'

/** One setting that changed on a save, in words, e.g. Round off: on → off. */
export interface SettingsChange {
  field: string
  label: string
  from: string
  to: string
  /**
   * The value before the save as it was stored, so the History tab can put it back.
   * null = it was empty. Absent on saves made before this was recorded, and for the logo.
   */
  was?: string | number | boolean | null
}

/** Settings that are tracked, in the order they appear on the Settings page. */
const LABELS: Array<[keyof Settings, string]> = [
  ['storeName', 'Store name'],
  ['phone', 'Phone'],
  ['address', 'Address'],
  ['gstNumber', 'GST number'],
  ['logoPath', 'Logo'],
  ['defaultGstSlab', 'Default GST slab'],
  ['invoicePrefix', 'Bill number prefix'],
  ['roundOff', 'Round off'],
  ['lowStockThresholdDefault', 'Low stock threshold'],
  ['sellWhenShort', 'Sell when stock is short'],
  ['printerName', 'Printer'],
  ['receiptLanguage', 'Receipt language'],
  ['receiptProductNameMode', 'Product names on receipts'],
  ['receiptFooter', 'Receipt footer'],
  ['paperWidth', 'Paper width (mm)'],
  ['receiptCopies', 'Copies of each receipt'],
  ['receiptUpiQr', 'UPI QR on bills (money due or paid by UPI)'],
  ['receiptComingOffers', 'Coming offers on bills'],
  ['cashDrawer', 'Cash drawer'],
  ['scaleBarcode', 'Scale barcodes'],
  ['scalePrefix', 'Scale label prefix'],
  ['scaleCodeLength', 'Scale item code digits'],
  ['scaleValueKind', 'Scale label value'],
  ['expiryAlertDays', 'Warn before expiry (days)'],
  ['loyaltyEnabled', 'Loyalty points'],
  ['loyaltyEarnPer100', 'Points per ₹100'],
  ['loyaltyPointValue', 'Value of a point (₹)'],
  ['loyaltyMinRedeem', 'Fewest points per bill'],
  ['autoLockMinutes', 'Auto lock (minutes)'],
  ['backupReminderDays', 'Backup reminder (days)'],
  ['discountApprovalPercent', 'Discount needing approval (%)'],
  ['voidApprovalAmount', 'Removed items needing approval (₹)'],
  ['cashDifferenceLimit', 'Cash difference needing a reason (₹)'],
  ['ownerWhatsApp', "Owner's WhatsApp"],
  ['drawerCashLimit', 'Drawer cash limit (₹)'],
  ['closeReminderTime', 'Close-day reminder time'],
  ['theme', 'Theme'],
]

const WORDS: Record<string, Record<string, string>> = {
  receiptLanguage: { en: 'English', ml: 'Malayalam', both: 'English + Malayalam' },
  receiptProductNameMode: { name: 'English name', name_ml: 'Malayalam name', short_name: 'Short name' },
  scaleValueKind: { weight: 'Weight', price: 'Price' },
}

const MAX_TEXT = 60
/** A stored old value longer than this is not kept (nothing in Settings is that long). */
const MAX_WAS = 2000

function words(field: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return '(empty)'
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (field === 'logoPath') return 'a logo'
  const text = WORDS[field]?.[String(value)] ?? String(value).replace(/\s+/g, ' ').trim()
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text
}

/** Missing, null and '' are the same; a number and its text are the same. */
function same(a: unknown, b: unknown): boolean {
  const blank = (value: unknown) => value === undefined || value === null || value === ''
  if (blank(a) || blank(b)) return blank(a) && blank(b)
  return String(a) === String(b)
}

/** What changed between the settings before and after a save. */
export function describeSettingsChanges(before: Partial<Settings> | null | undefined, after: Partial<Settings> | null | undefined): SettingsChange[] {
  const a = before ?? {}
  const b = after ?? {}
  const changes: SettingsChange[] = []
  for (const [field, label] of LABELS) {
    if (same(a[field], b[field])) continue
    if (field === 'logoPath') {
      changes.push({ field, label, from: a[field] ? 'a logo' : '(none)', to: b[field] ? 'a new logo' : 'removed' })
      continue
    }
    const old = a[field]
    const was = old === undefined || old === null || old === '' ? null : typeof old === 'string' || typeof old === 'number' || typeof old === 'boolean' ? old : undefined
    const change: SettingsChange = { field, label, from: words(field, old), to: words(field, b[field]) }
    if (was !== undefined && !(typeof was === 'string' && was.length > MAX_WAS)) change.was = was
    changes.push(change)
  }
  return changes
}

/** The change list saved in the activity log, read back. Old entries (before changes were recorded) give null. */
export function parseSettingsChanges(details: string): SettingsChange[] | null {
  try {
    const parsed = JSON.parse(details) as { changes?: unknown }
    if (!Array.isArray(parsed?.changes)) return null
    return parsed.changes
      .filter((c): c is SettingsChange => !!c && typeof c === 'object' && typeof (c as SettingsChange).label === 'string')
      .map((c) => {
        const change: SettingsChange = { field: String(c.field ?? ''), label: c.label, from: String(c.from ?? ''), to: String(c.to ?? '') }
        const was = (c as { was?: unknown }).was
        if (was === null || typeof was === 'string' || typeof was === 'number' || typeof was === 'boolean') change.was = was
        return change
      })
  } catch {
    return null
  }
}

/** Settings the History tab may put back: every tracked one except the logo (a file) and the theme (kept on each computer). */
const RESTORABLE = new Set<string>(LABELS.map(([field]) => field as string).filter((field) => field !== 'logoPath' && field !== 'theme'))

/**
 * The value to put back in the form for a change from the history, or undefined
 * when it cannot be put back: an old save without the stored value, a setting
 * that is not tracked any more, or a stored value of another kind than the
 * setting has now (so a log entry can never put text where a number belongs).
 */
export function restorableValue(change: SettingsChange, current: Partial<Settings>): { field: keyof Settings; value: string | number | boolean | undefined } | undefined {
  if (!('was' in change) || change.was === undefined || !RESTORABLE.has(change.field)) return undefined
  const field = change.field as keyof Settings
  const now = current[field]
  if (change.was === null) return { field, value: typeof now === 'string' ? '' : undefined }
  if (now !== undefined && now !== null && typeof now !== typeof change.was) return undefined
  return { field, value: change.was }
}
