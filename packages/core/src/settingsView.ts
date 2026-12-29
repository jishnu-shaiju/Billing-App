/**
 * Settings page helpers that do not touch the database: the value each setting
 * has out of the box, counting unsaved changes, the search index and the
 * "what this does" examples shown beside a setting.
 */
import type { Settings } from './types'
import { t } from './i18n'
import { DEFAULT_LOW_STOCK } from './stockLevel'
import { DEFAULT_DISCOUNT_APPROVAL_PERCENT } from './discountApproval'
import { DEFAULT_CASH_DIFFERENCE_LIMIT, DEFAULT_DRAWER_CASH_LIMIT, DEFAULT_VOID_APPROVAL_AMOUNT } from './voids'
import { DEFAULT_CLOSE_REMINDER_TIME } from './cashRegister'
import { DEFAULT_LOYALTY } from './loyalty'
import { DEFAULT_SCALE_CONFIG } from './scaleBarcode'

/** Values a new shop starts with (same as the main process uses when nothing is saved). */
export const SETTING_DEFAULTS: Partial<Record<keyof Settings, string | number | boolean>> = {
  invoicePrefix: 'INV',
  defaultGstSlab: 0,
  roundOff: true,
  lowStockThresholdDefault: DEFAULT_LOW_STOCK,
  sellWhenShort: false,
  discountApprovalPercent: DEFAULT_DISCOUNT_APPROVAL_PERCENT,
  voidApprovalAmount: DEFAULT_VOID_APPROVAL_AMOUNT,
  cashDifferenceLimit: DEFAULT_CASH_DIFFERENCE_LIMIT,
  drawerCashLimit: DEFAULT_DRAWER_CASH_LIMIT,
  closeReminderTime: DEFAULT_CLOSE_REMINDER_TIME,
  receiptLanguage: 'both',
  receiptProductNameMode: 'name',
  receiptUpiQr: false,
  receiptComingOffers: false,
  paperWidth: 80,
  receiptCopies: 1,
  cashDrawer: false,
  scaleBarcode: DEFAULT_SCALE_CONFIG.enabled,
  scalePrefix: DEFAULT_SCALE_CONFIG.prefix,
  scaleCodeLength: DEFAULT_SCALE_CONFIG.codeLength,
  scaleValueKind: DEFAULT_SCALE_CONFIG.valueKind,
  expiryAlertDays: 30,
  loyaltyEnabled: DEFAULT_LOYALTY.enabled,
  loyaltyEarnPer100: DEFAULT_LOYALTY.earnPer100,
  loyaltyPointValue: DEFAULT_LOYALTY.pointValue,
  loyaltyMinRedeem: DEFAULT_LOYALTY.minRedeem,
  autoLockMinutes: 0,
  backupReminderDays: 7,
}

const same = (a: unknown, b: unknown) => {
  const blank = (v: unknown) => (v === undefined || v === null ? '' : v)
  const x = blank(a)
  const y = blank(b)
  if (typeof x === 'number' || typeof y === 'number') return Number(x) === Number(y) && String(x).trim() !== '' && String(y).trim() !== ''
  return String(x) === String(y)
}

/** True when the setting has a known default and the value differs from it (an unset value counts as the default). */
export function differsFromDefault(key: keyof Settings, value: unknown): boolean {
  if (!(key in SETTING_DEFAULTS)) return false
  if (value === undefined || value === null) return false
  if (typeof value === 'number' && !Number.isFinite(value)) return true
  return !same(value, SETTING_DEFAULTS[key])
}

/** The default written for people: "On", "Off", "₹500", "INV"… */
export function defaultText(key: keyof Settings, unit?: string): string | null {
  if (!(key in SETTING_DEFAULTS)) return null
  const value = SETTING_DEFAULTS[key]
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (value === '') return 'None'
  if (unit === '₹') return `₹${Number(value).toLocaleString('en-IN')}`
  if (unit === '%') return `${value}%`
  return unit ? `${value} ${unit}` : String(value)
}

/** How many values differ between two sets of settings (missing, null and '' count as the same). */
export function countChanges<T extends object>(now: T, saved: T | null | undefined, ignore: string[] = ['updatedAt']): number {
  if (!saved) return 0
  const keys = new Set([...Object.keys(now), ...Object.keys(saved)])
  let count = 0
  for (const key of keys) {
    if (ignore.includes(key)) continue
    const a = (now as Record<string, unknown>)[key]
    const b = (saved as Record<string, unknown>)[key]
    const blank = (v: unknown) => (v === undefined || v === null ? '' : v)
    if (blank(a) !== blank(b)) count += 1
  }
  return count
}

export interface SettingEntry {
  /** data-setting of the label it jumps to (a Settings key, a delivery field, or a card id). */
  key: string
  label: string
  tab: string
  /** Extra words people may type. */
  words?: string
}

/** Every setting, so the search box can find it. */
export const SETTING_INDEX: SettingEntry[] = [
  { key: 'storeName', label: 'Store name', tab: 'store', words: 'shop business' },
  { key: 'phone', label: 'Phone', tab: 'store', words: 'mobile contact number' },
  { key: 'address', label: 'Address', tab: 'store', words: 'location' },
  { key: 'gstNumber', label: 'GST number', tab: 'store', words: 'gstin tax registration' },
  { key: 'logoPath', label: 'Logo', tab: 'store', words: 'image picture' },
  { key: 'invoicePrefix', label: 'Bill number prefix', tab: 'billing', words: 'invoice number series' },
  { key: 'defaultGstSlab', label: 'Default GST slab', tab: 'billing', words: 'tax rate percent' },
  { key: 'roundOff', label: 'Round off bill total', tab: 'billing', words: 'rounding paise' },
  { key: 'lowStockThresholdDefault', label: 'Low stock level', tab: 'billing', words: 'reorder minimum' },
  { key: 'sellWhenShort', label: 'Sell when stock is short', tab: 'billing', words: 'negative stock below zero opening out of stock allow sale' },
  { key: 'discountApprovalPercent', label: 'Discount needing approval', tab: 'billing', words: 'manager password cashier' },
  { key: 'voidApprovalAmount', label: 'Removed items needing approval', tab: 'billing', words: 'void delete manager' },
  { key: 'cashDifferenceLimit', label: 'Cash difference needing a reason', tab: 'billing', words: 'short over drawer close' },
  { key: 'drawerCashLimit', label: 'Drawer cash limit', tab: 'billing', words: 'safe drop' },
  { key: 'closeReminderTime', label: 'Close-day reminder', tab: 'billing', words: 'day end banner time' },
  { key: 'ownerWhatsApp', label: 'Owner’s WhatsApp', tab: 'billing', words: 'report message phone' },
  { key: 'printerName', label: 'Printer name', tab: 'receipt', words: 'thermal receipt print' },
  { key: 'receiptLanguage', label: 'Receipt language', tab: 'receipt', words: 'malayalam english' },
  { key: 'receiptProductNameMode', label: 'Product names on receipts', tab: 'receipt', words: 'malayalam english name invoice pdf' },
  { key: 'receiptUpiQr', label: 'Payment QR on bills', tab: 'receipt', words: 'upi scan pay' },
  { key: 'receiptComingOffers', label: 'Coming offers on bills', tab: 'receipt', words: 'offer next week soon savings' },
  { key: 'receiptFooter', label: 'Receipt footer text', tab: 'receipt', words: 'thank you message' },
  { key: 'paperWidth', label: 'Paper width', tab: 'receipt', words: '58 80 mm roll' },
  { key: 'receiptCopies', label: 'Copies of each bill', tab: 'receipt', words: 'print twice' },
  { key: 'cashDrawer', label: 'Cash drawer', tab: 'receipt', words: 'open kick' },
  { key: 'card:counters', label: 'Other counters: more than one billing computer', tab: 'counters', words: 'multi counter second till billing computer network lan main server join code terminal' },
  { key: 'card:phones', label: 'Phone app: Supermarket POS on a phone', tab: 'counters', words: 'mobile android companion app phone join code qr wifi delivery sales stock' },
  { key: 'card:appearance', label: 'Appearance: dark or light theme', tab: 'store', words: 'theme colour color dark light mode bright night white black' },
  { key: 'card:text-size', label: 'Text size: larger text on this screen', tab: 'store', words: 'font big bigger large zoom letters read eyes' },
  { key: 'card:receipt-preview', label: 'Sample receipt and test print', tab: 'receipt', words: 'preview' },
  { key: 'card:phone-display', label: 'Customer screen on a phone or tablet', tab: 'receipt', words: 'mobile tablet android wifi second display customer display monitor' },
  { key: 'upiId', label: 'Shop UPI ID', tab: 'delivery', words: 'vpa payment' },
  { key: 'upiName', label: 'Name shown in the UPI app', tab: 'delivery' },
  { key: 'cutoff', label: 'Order cut-off time', tab: 'delivery' },
  { key: 'defaultLimit', label: 'Orders per new day', tab: 'delivery' },
  { key: 'minOrder', label: 'Smallest order', tab: 'delivery', words: 'minimum' },
  { key: 'charge', label: 'Delivery charge', tab: 'delivery', words: 'fee' },
  { key: 'freeAbove', label: 'Free delivery from', tab: 'delivery' },
  { key: 'chargeGst', label: 'GST on the delivery charge', tab: 'delivery' },
  { key: 'staffCashLimit', label: 'Cash limit per delivery person', tab: 'delivery' },
  { key: 'packBy', label: 'Pack today’s orders by', tab: 'delivery' },
  { key: 'lateOutHours', label: 'Late when out for', tab: 'delivery' },
  { key: 'scaleBarcode', label: 'Scale barcodes', tab: 'scale', words: 'weighing label' },
  { key: 'scalePrefix', label: 'Label prefix', tab: 'scale' },
  { key: 'scaleCodeLength', label: 'Item code digits / value', tab: 'scale', words: 'plu weight price' },
  { key: 'card:scale-serial', label: 'Scale connected to this till', tab: 'scale', words: 'serial port weighing' },
  { key: 'loyaltyEnabled', label: 'Loyalty points', tab: 'loyalty', words: 'rewards' },
  { key: 'loyaltyEarnPer100', label: 'Points earned per ₹100', tab: 'loyalty' },
  { key: 'loyaltyPointValue', label: 'One point is worth', tab: 'loyalty' },
  { key: 'loyaltyMinRedeem', label: 'Fewest points to use on a bill', tab: 'loyalty', words: 'redeem minimum' },
  { key: 'expiryAlertDays', label: 'Warn before expiry', tab: 'loyalty', words: 'batch expire days' },
  { key: 'autoLockMinutes', label: 'Lock the screen after', tab: 'security', words: 'auto lock idle' },
  { key: 'card:backups', label: 'Backups', tab: 'security', words: 'backup reminder restore' },
  { key: 'card:copy-settings', label: 'Copy settings to another computer', tab: 'security', words: 'export import file' },
  { key: 'card:users', label: 'Users and passwords', tab: 'users', words: 'login staff role cashier manager admin reset password' },
  { key: 'card:activity', label: 'Activity log', tab: 'activity', words: 'audit sign in' },
  { key: 'card:history', label: 'Settings history', tab: 'history', words: 'changes who changed' },
  { key: 'card:health', label: 'Health check', tab: 'health', words: 'printer scale backup phone counter problem working status disk' },
]

/** Settings whose label, or extra words, contain every word typed. */
export function searchSettings(query: string, index: SettingEntry[] = SETTING_INDEX): SettingEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return index
    .map((entry) => {
      const label = entry.label.toLowerCase()
      const text = `${label} ${entry.words ?? ''}`.toLowerCase()
      if (!words.every((word) => text.includes(word))) return null
      // Matches in the label (and at its start) come first.
      const score = (label.startsWith(words[0]) ? 0 : 1) + words.filter((word) => !label.includes(word)).length
      return { entry, score }
    })
    .filter((item): item is { entry: SettingEntry; score: number } => item !== null)
    .sort((a, b) => a.score - b.score)
    .map((item) => item.entry)
    .slice(0, 8)
}

const rupees = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

/** "₹123.45 becomes ₹123" (or the exact total when rounding is off). */
export function roundOffExample(roundOff: boolean, total = 123.45): string {
  if (!roundOff) return t('A bill of {a} stays {a}.', { a: rupees(total) })
  return t('A bill of {a} becomes {b}; {c} becomes {d}.', { a: rupees(total), b: rupees(Math.round(total)), c: rupees(total + 0.1), d: rupees(Math.round(total + 0.1)) })
}

/** "A ₹100 item is ₹105 with 5% GST" for prices that do not include GST, or what part is tax. */
export function gstExample(slab: number): string {
  if (!(slab > 0)) return t('New products start with no GST.')
  const tax = Math.round((100 * slab) / (100 + slab) * 100) / 100
  return t('New products start at {slab}% GST: a ₹100 price holds {tax} tax.', { slab, tax: rupees(tax) })
}

/** "On a ₹1,000 bill a Cashier can give up to ₹50 off without asking." */
export function discountApprovalExample(percent: number, bill = 1000): string {
  if (!(percent > 0)) return t('Cashiers can give any bill discount without asking.')
  return t('On a {bill} bill a Cashier can give up to {off} off; more needs a Manager.', { bill: rupees(bill), off: rupees((bill * percent) / 100) })
}

export function autoLockText(minutes: number): string {
  if (!(minutes > 0)) return t('The screen never locks by itself.')
  if (minutes >= 60) return t(minutes === 60 ? 'The screen locks after {n} hour with no key, click or touch.' : 'The screen locks after {n} hours with no key, click or touch.', { n: minutes / 60 })
  return t(minutes === 1 ? 'The screen locks after {n} minute with no key, click or touch.' : 'The screen locks after {n} minutes with no key, click or touch.', { n: minutes })
}

/** "Two receipts print for each sale" etc. */
export function copiesText(copies: number, width: number): string {
  if (copies === 1) return t('One receipt on {width} mm paper for each sale.', { width })
  if (copies === 2) return t('Two receipts on {width} mm paper for each sale.', { width })
  return t('{copies} receipts on {width} mm paper for each sale.', { copies, width })
}

export type UserSortKey = 'name' | 'role' | 'lastLogin'
const ROLE_ORDER: Record<string, number> = { Admin: 0, Manager: 1, Cashier: 2 }

/** Users for the table, sorted by a column. Never signed in counts as the oldest sign-in; ties go by name. */
export function sortUsers<T extends { fullName: string; role: string; lastLoginAt?: string | null }>(users: T[], key: UserSortKey, descending: boolean): T[] {
  const time = (user: T) => {
    if (!user.lastLoginAt) return 0
    const text = user.lastLoginAt
    const value = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text) ? `${text.replace(' ', 'T')}Z` : text)
    return Number.isNaN(value) ? 0 : value
  }
  const byName = (a: T, b: T) => a.fullName.localeCompare(b.fullName, undefined, { sensitivity: 'base' })
  const compare = (a: T, b: T) => {
    const first = key === 'name' ? byName(a, b) : key === 'role' ? (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) : time(a) - time(b)
    return descending ? -first : first
  }
  return [...users].sort((a, b) => compare(a, b) || byName(a, b))
}

/** More users than this are shown as a table until the Admin chooses otherwise. */
export const USERS_TABLE_FROM = 9
