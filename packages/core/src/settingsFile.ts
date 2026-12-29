import type { DeliverySettings, Settings } from './types'

/**
 * Settings > Copy settings: a file with the shop's settings, to set up
 * another counter or a new computer the same way. Things that belong to one
 * computer (the printer name, the logo file) are left out, and nothing is
 * saved on import until the Admin presses Save.
 */

export const SETTINGS_FILE_KIND = 'supermarket-pos-settings'
export const SETTINGS_FILE_VERSION = 1
const MAX_FILE_BYTES = 200_000

type Kind = 'text' | 'number' | 'boolean'

/** Store settings in the file, and what each must be. */
const STORE_FIELDS: Partial<Record<keyof Settings, Kind>> = {
  storeName: 'text',
  address: 'text',
  phone: 'text',
  gstNumber: 'text',
  defaultGstSlab: 'number',
  invoicePrefix: 'text',
  roundOff: 'boolean',
  lowStockThresholdDefault: 'number',
  sellWhenShort: 'boolean',
  receiptFooter: 'text',
  receiptLanguage: 'text',
  receiptProductNameMode: 'text',
  paperWidth: 'number',
  receiptCopies: 'number',
  receiptUpiQr: 'boolean',
  receiptComingOffers: 'boolean',
  cashDrawer: 'boolean',
  scaleBarcode: 'boolean',
  scalePrefix: 'text',
  scaleCodeLength: 'number',
  scaleValueKind: 'text',
  expiryAlertDays: 'number',
  loyaltyEnabled: 'boolean',
  loyaltyEarnPer100: 'number',
  loyaltyPointValue: 'number',
  loyaltyMinRedeem: 'number',
  autoLockMinutes: 'number',
  backupReminderDays: 'number',
  discountApprovalPercent: 'number',
  voidApprovalAmount: 'number',
  cashDifferenceLimit: 'number',
  ownerWhatsApp: 'text',
  drawerCashLimit: 'number',
  closeReminderTime: 'text',
}

const DELIVERY_FIELDS: Record<keyof DeliverySettings, Kind> = {
  cutoff: 'text',
  charge: 'number',
  freeAbove: 'number',
  chargeGst: 'number',
  defaultLimit: 'number',
  upiId: 'text',
  upiName: 'text',
  minOrder: 'number',
  staffCashLimit: 'number',
  packBy: 'text',
  lateOutHours: 'number',
}

const MAX_TEXT = 1000

function pick<T extends object>(source: unknown, fields: Partial<Record<keyof T, Kind>>): Partial<T> {
  const out: Record<string, unknown> = {}
  if (!source || typeof source !== 'object') return out as Partial<T>
  for (const [key, kind] of Object.entries(fields) as Array<[string, Kind]>) {
    const value = (source as Record<string, unknown>)[key]
    if (value === undefined || value === null) continue
    if (kind === 'text' && typeof value === 'string') out[key] = value.slice(0, MAX_TEXT)
    else if (kind === 'number' && typeof value === 'number' && Number.isFinite(value)) out[key] = value
    else if (kind === 'boolean' && typeof value === 'boolean') out[key] = value
  }
  return out as Partial<T>
}

export interface SettingsFile {
  kind: typeof SETTINGS_FILE_KIND
  version: number
  exportedAt: string
  storeName: string
  settings: Partial<Settings>
  delivery: Partial<DeliverySettings>
}

/** The file contents for these settings. */
export function buildSettingsFile(settings: Partial<Settings>, delivery: Partial<DeliverySettings> | null, now = new Date()): string {
  const file: SettingsFile = {
    kind: SETTINGS_FILE_KIND,
    version: SETTINGS_FILE_VERSION,
    exportedAt: now.toISOString(),
    storeName: settings.storeName ?? '',
    settings: pick<Settings>(settings, STORE_FIELDS),
    delivery: pick<DeliverySettings>(delivery, DELIVERY_FIELDS),
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

/** Reads a settings file; throws with a message saying what is wrong. Unknown or wrongly typed values are dropped. */
export function parseSettingsFile(text: string): { settings: Partial<Settings>; delivery: Partial<DeliverySettings>; exportedAt: string | null; storeName: string } {
  if (text.length > MAX_FILE_BYTES) throw new Error('This file is too big to be a settings file.')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('This is not a settings file (it could not be read).')
  }
  const file = parsed as Partial<SettingsFile>
  if (!file || typeof file !== 'object' || file.kind !== SETTINGS_FILE_KIND) throw new Error('This is not a settings file from this app.')
  if (typeof file.version !== 'number' || file.version > SETTINGS_FILE_VERSION) throw new Error('This settings file is from a newer version of the app. Update this computer first.')
  const settings = pick<Settings>(file.settings, STORE_FIELDS)
  const delivery = pick<DeliverySettings>(file.delivery, DELIVERY_FIELDS)
  if (!Object.keys(settings).length && !Object.keys(delivery).length) throw new Error('The file has no settings in it.')
  return {
    settings,
    delivery,
    exportedAt: typeof file.exportedAt === 'string' ? file.exportedAt : null,
    storeName: typeof file.storeName === 'string' ? file.storeName.slice(0, 120) : '',
  }
}
