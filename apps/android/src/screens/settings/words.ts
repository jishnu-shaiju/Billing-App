import { translate } from '@shop/core/i18n'
import type { SettingKey } from '@shop/data'
import { APP_ML } from '../../ml'

/* The name of every setting as the screens show it, and the list "Find a setting" looks through. */

export type SettingsPage = 'setup' | 'limits' | 'loyalty' | 'receipt' | 'scale' | 'history' | 'file' | 'health' | 'again' | 'guide'

export const SETTING_LABELS: Record<SettingKey, string> = {
  storeName: 'Shop name',
  address: 'Address',
  phone: 'Phone',
  gstNumber: 'GST number',
  upiId: 'UPI ID for the pay QR code',
  upiName: 'Name shown in the UPI app',
  invoicePrefix: 'Bill number prefix',
  defaultGstRate: 'GST % for a new product',
  roundOff: 'Round every bill to the nearest rupee',
  sellWhenShort: 'Allow a sale when the stock on record is not enough',
  lowStockDefault: 'Warn about low stock at or below',
  sizeAndColour: 'Products have a size and a colour (clothes, footwear)',
  discountApprovalPercent: 'A discount above this % needs a Manager (0 = never ask)',
  voidApprovalAmount: 'Removing items worth more than this needs a Manager (₹, 0 = never ask)',
  cashDifferenceLimit: 'A cash difference above this needs a Manager at day close (₹, 0 = never ask)',
  drawerCashLimit: 'Warn when the drawer holds more than this (₹, 0 = never)',
  closeReminderTime: 'Remind to close the day at',
  cashDrawer: 'Open the cash drawer after a cash sale (drawer plugged into the printer)',
  autoLockMinutes: 'Lock after this many minutes without a touch (0 = never)',
  backupReminderDays: 'Remind when no backup has left the phone for this many days (0 = never)',
  expiryAlertDays: 'Warn this many days before the expiry date',
  loyaltyEnabled: 'Customers collect points',
  loyaltyEarnPer100: 'Points for every ₹100 spent',
  loyaltyPointValue: 'Value of one point (₹)',
  loyaltyMinRedeem: 'Fewest points that can be used on a bill',
  scaleBarcode: 'Read barcodes printed by the weighing scale',
  scalePrefix: 'First digits of a scale label (1 or 2 digits)',
  scaleCodeLength: 'Digits of the item code',
  scaleValueKind: 'The label carries',
  paperWidth: 'Paper width',
  receiptCopies: 'Copies of each receipt',
  receiptLanguage: 'Receipt language',
  receiptProductNameMode: 'Product names on the receipt',
  receiptFooter: 'Line at the bottom of the receipt',
  receiptUpiQr: 'Print the UPI QR code on receipts with money still to pay',
  receiptComingOffers: 'Print coming offers at the bottom of the receipt',
  receiptPrinter: 'Receipt printer',
  labelPrinter: 'Label printer',
  updateRepository: 'Where new versions are looked for (GitHub owner/name; empty = never look)',
}

/** Words for values that are not numbers or free text. */
const VALUE_WORDS: Partial<Record<SettingKey, Record<string, string>>> = {
  receiptLanguage: { en: 'English only', both: 'English and Malayalam' },
  receiptProductNameMode: { name: 'English name', name_ml: 'Malayalam name when there is one' },
  scaleValueKind: { weight: 'Weight', price: 'Price' },
  paperWidth: { 58: '58 mm', 80: '80 mm' },
}

/** A setting's value in words. */
export function valueWords(t: (text: string) => string, key: SettingKey, value: unknown): string {
  if (value === undefined || value === null || value === '') return t('(empty)')
  if (typeof value === 'boolean') return value ? t('on') : t('off')
  const word = VALUE_WORDS[key]?.[String(value)]
  if (word) return /^\d/.test(word) ? word : t(word)
  const text = String(value).replace(/\s+/g, ' ').trim()
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

export interface SettingEntry {
  label: string
  /** A page of this screen, or null when it is somewhere else. */
  page: SettingsPage | null
  /** Where it is, when it is somewhere else. */
  where?: string
  /** More words a person may type to find it. */
  words?: string
}

const inForm = (keys: SettingKey[]): SettingEntry[] => keys.map((key) => ({ label: SETTING_LABELS[key], page: null, where: 'More › Settings' }))
const onPage = (page: SettingsPage, keys: SettingKey[], words = ''): SettingEntry[] => keys.map((key) => ({ label: SETTING_LABELS[key], page, words }))

export const SETTING_INDEX: SettingEntry[] = [
  ...inForm(['storeName', 'address', 'phone', 'gstNumber', 'upiId', 'upiName', 'invoicePrefix', 'defaultGstRate', 'roundOff', 'sellWhenShort', 'lowStockDefault', 'sizeAndColour', 'discountApprovalPercent',
    'paperWidth', 'receiptLanguage', 'receiptProductNameMode', 'receiptCopies', 'receiptFooter', 'receiptUpiQr', 'cashDrawer', 'autoLockMinutes', 'backupReminderDays', 'updateRepository']),
  ...onPage('limits', ['voidApprovalAmount', 'cashDifferenceLimit', 'drawerCashLimit', 'closeReminderTime'], 'limit approval register void safe'),
  ...onPage('loyalty', ['loyaltyEnabled', 'loyaltyEarnPer100', 'loyaltyPointValue', 'loyaltyMinRedeem', 'expiryAlertDays'], 'loyalty points expiry'),
  ...onPage('receipt', ['receiptComingOffers'], 'offers footer'),
  ...onPage('scale', ['scaleBarcode', 'scalePrefix', 'scaleCodeLength', 'scaleValueKind'], 'scale weight label try'),
  { label: 'Receipt printer', page: null, where: 'More › Printer', words: 'bluetooth printer test' },
  { label: 'Label printer', page: null, where: 'More › Labels', words: 'bluetooth sticker barcode' },
  { label: 'Backup password', page: null, where: 'More › Backup', words: 'backup restore send' },
  { label: 'Staff', page: null, where: 'More › Staff', words: 'users login role password cashier manager' },
  { label: 'My PIN and password', page: null, where: 'More › My PIN and password', words: 'pin fingerprint' },
  { label: 'Language', page: null, where: 'Home', words: 'malayalam english' },
  { label: 'Credit rules', page: null, where: 'More › Money to collect', words: 'credit days reminder dues' },
  { label: 'Set-up list', page: 'setup', words: 'new shop to do' },
  { label: 'Settings history', page: 'history', words: 'who changed old value put back undo' },
  { label: 'Settings file', page: 'file', words: 'export import load copy another phone' },
  { label: 'Health check', page: 'health', words: 'data backup printer problem' },
  { label: 'Clear the trial data', page: 'again', words: 'delete remove start again empty' },
  { label: 'Reset to a new application', page: 'again', words: 'factory delete everything start again' },
  { label: 'User guide', page: 'guide', words: 'help manual how to' },
]

const malayalam = (text: string): string => APP_ML[text] ?? translate('ml', text)

/** Settings whose name, in English or Malayalam, has every word typed. */
export function findSettings(query: string, index: SettingEntry[] = SETTING_INDEX): SettingEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return index.filter((entry) => {
    const hay = `${entry.label} ${malayalam(entry.label)} ${entry.words ?? ''} ${entry.where ?? ''}`.toLowerCase()
    return words.every((word) => hay.includes(word))
  })
}
