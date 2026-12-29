import { logActivity } from './activity'
import { inTransaction, insertRow, updateRow, type Actor, type Ctx } from './context'

/*
 * Shop settings: one row per setting (key and JSON value). A setting that
 * was never saved has its default from here.
 */

export interface ShopSettings {
  storeName: string
  address: string
  phone: string
  gstNumber: string
  upiId: string
  upiName: string
  invoicePrefix: string
  defaultGstRate: number
  roundOff: boolean
  sellWhenShort: boolean
  lowStockDefault: number
  /** Optional product fields for shops that sell by size and colour (clothes, footwear). */
  sizeAndColour: boolean
  discountApprovalPercent: number
  voidApprovalAmount: number
  cashDifferenceLimit: number
  drawerCashLimit: number
  closeReminderTime: string
  cashDrawer: boolean
  autoLockMinutes: number
  backupReminderDays: number
  expiryAlertDays: number
  loyaltyEnabled: boolean
  loyaltyEarnPer100: number
  loyaltyPointValue: number
  loyaltyMinRedeem: number
  scaleBarcode: boolean
  scalePrefix: string
  scaleCodeLength: number
  scaleValueKind: 'weight' | 'price'
  paperWidth: 58 | 80
  receiptCopies: number
  receiptLanguage: 'en' | 'both'
  receiptProductNameMode: 'name' | 'name_ml'
  receiptFooter: string
  receiptUpiQr: boolean
  receiptComingOffers: boolean
  receiptPrinter: string
  labelPrinter: string
  /** Where new versions are looked for when the phone is online: a GitHub repository as owner/name. Empty: never look. */
  updateRepository: string
}

export const DEFAULT_SETTINGS: ShopSettings = {
  storeName: '',
  address: '',
  phone: '',
  gstNumber: '',
  upiId: '',
  upiName: '',
  invoicePrefix: 'INV',
  defaultGstRate: 0,
  roundOff: true,
  sellWhenShort: false,
  lowStockDefault: 0,
  sizeAndColour: false,
  discountApprovalPercent: 10,
  voidApprovalAmount: 200,
  cashDifferenceLimit: 50,
  drawerCashLimit: 10000,
  closeReminderTime: '22:00',
  cashDrawer: false,
  autoLockMinutes: 2,
  backupReminderDays: 7,
  expiryAlertDays: 30,
  loyaltyEnabled: false,
  loyaltyEarnPer100: 1,
  loyaltyPointValue: 1,
  loyaltyMinRedeem: 0,
  scaleBarcode: false,
  scalePrefix: '21',
  scaleCodeLength: 5,
  scaleValueKind: 'weight',
  paperWidth: 80,
  receiptCopies: 1,
  receiptLanguage: 'both',
  receiptProductNameMode: 'name',
  receiptFooter: '',
  receiptUpiQr: false,
  receiptComingOffers: false,
  receiptPrinter: '',
  labelPrinter: '',
  updateRepository: '',
}

export type SettingKey = keyof ShopSettings
const KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[]

export async function getSettings(ctx: Ctx): Promise<ShopSettings> {
  const rows = await ctx.db.all<{ key: string; value: string }>('SELECT key, value FROM settings WHERE deleted_at IS NULL')
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  for (const row of rows) {
    if (!(row.key in DEFAULT_SETTINGS)) continue
    try {
      const value: unknown = JSON.parse(row.value)
      // A value of the wrong kind (from a damaged or hand-edited file) falls back to the default.
      if (typeof value === typeof settings[row.key]) settings[row.key] = value
    } catch {
      /* keep the default */
    }
  }
  return settings as unknown as ShopSettings
}

export interface SettingChange {
  key: SettingKey
  from: unknown
  to: unknown
}

/** Saves the settings that differ, and writes one activity entry with the old and new values. */
export async function saveSettings(ctx: Ctx, actor: Actor, patch: Partial<ShopSettings>): Promise<SettingChange[]> {
  return inTransaction(ctx, async (tx) => {
    const before = await getSettings(tx)
    const changes: SettingChange[] = []
    for (const key of KEYS) {
      const to = patch[key]
      if (to === undefined || typeof to !== typeof DEFAULT_SETTINGS[key] || to === before[key]) continue
      const existing = await tx.db.get<{ id: string }>('SELECT id FROM settings WHERE key = ? AND deleted_at IS NULL', [key])
      if (existing) await updateRow(tx, 'settings', existing.id, { value: JSON.stringify(to) })
      else await insertRow(tx, 'settings', { key, value: JSON.stringify(to) })
      changes.push({ key, from: before[key], to })
    }
    if (changes.length > 0) await logActivity(tx, actor, 'settings:update', { changes }, true)
    return changes
  })
}
