import { isClockTime } from '@shop/core/cashRegister'
import { gstinError } from '@shop/core/gstin'
import { scaleConfigError } from '@shop/core/scaleBarcode'
import { isValidUpiId } from '@shop/core/upi'
import { logActivity } from './activity'
import { hasBackupPassword, lastBackup, lastSentOffPhone, backupReminder, storedBackupKey, type BackupKey } from './backup'
import { saveBackupKey } from './backup/key'
import { devicePrefixError } from './billNumbers'
import { GST_RATES, localDay } from './bills'
import { cashCloseReminder } from './cashRegister'
import { ShopError, type Actor, type Ctx } from './context'
import type { Device } from './device'
import type { SqlDriver, SqlValue } from './driver'
import { migrate } from './migrate'
import { pendingPrintJobs } from './printJobs'
import { MIGRATIONS, SHOP_TABLES } from './schema'
import { DEFAULT_SETTINGS, getSettings, saveSettings, type SettingChange, type SettingKey, type ShopSettings } from './settings'
import { addStockMovement } from './stock'
import { checkTotals } from './totals'
import { fromMilli, fromPaise } from './units'

/*
 * The tools around the settings: the rules a setting must keep, the settings
 * file, the history of changes, the health check, the set-up list for a new
 * shop, two small figures for the home screen, and starting again with a
 * new, empty data file.
 */

// ---- the rules a setting must keep ------------------------------------------

export interface SettingProblem {
  key: string
  /** An English sentence with {placeholders}; the screen translates it. */
  problem: string
  vars?: Record<string, string | number>
}

type Rule = (value: never, all: ShopSettings) => string | [string, Record<string, string | number>] | null

const TOO_LONG = 'This text is too long (at most {max} letters).'
const NOT_A_NUMBER = 'Enter a number that is zero or more.'
const CHOICE = 'Choose one of the choices offered.'

const textUpTo = (max: number): Rule => ((value: string) => (value.length > max ? [TOO_LONG, { max }] : null)) as Rule
const amount: Rule = ((value: number) => (Number.isFinite(value) && value >= 0 && value <= 100_000_000 ? null : NOT_A_NUMBER)) as Rule
const whole = (min: number, max: number): Rule => ((value: number) => (Number.isInteger(value) && value >= min && value <= max ? null : ['Enter a whole number from {min} to {max}.', { min, max }])) as Rule
const oneOf = (...choices: Array<string | number>): Rule => ((value: string | number) => (choices.includes(value) ? null : CHOICE)) as Rule
const any: Rule = () => null

/** One rule for every setting: a new setting without a rule does not compile. */
const RULES: { [K in SettingKey]: Rule } = {
  storeName: ((value: string) => (!value.trim() ? 'Enter the shop name.' : value.length > 100 ? [TOO_LONG, { max: 100 }] : null)) as Rule,
  address: textUpTo(300),
  phone: ((value: string) => (/^[0-9+ ,()-]{0,40}$/.test(value) ? null : 'A phone number has only digits, spaces, + and -.')) as Rule,
  gstNumber: ((value: string) => (gstinError(value) ? 'This does not look like a GST number, e.g. 32ABCDE1234F1Z5.' : null)) as Rule,
  upiId: ((value: string) => (value.trim() === '' || isValidUpiId(value.trim()) ? null : 'This is not a UPI ID. It looks like name@bank.')) as Rule,
  upiName: textUpTo(60),
  invoicePrefix: ((value: string) => devicePrefixError(value)) as Rule,
  defaultGstRate: oneOf(...GST_RATES),
  roundOff: any,
  sellWhenShort: any,
  lowStockDefault: amount,
  sizeAndColour: any,
  discountApprovalPercent: ((value: number) => (Number.isFinite(value) && value >= 0 && value <= 100 ? null : 'Enter a percentage from 0 to 100.')) as Rule,
  voidApprovalAmount: amount,
  cashDifferenceLimit: amount,
  drawerCashLimit: amount,
  closeReminderTime: ((value: string) => (value === '' || isClockTime(value) ? null : 'Enter the time as hours and minutes, like 22:00.')) as Rule,
  cashDrawer: any,
  autoLockMinutes: whole(0, 240),
  backupReminderDays: whole(0, 365),
  expiryAlertDays: whole(0, 365),
  loyaltyEnabled: any,
  loyaltyEarnPer100: amount,
  loyaltyPointValue: amount,
  loyaltyMinRedeem: amount,
  scaleBarcode: any,
  scalePrefix: ((value: string, all: ShopSettings) => scaleConfigError({ enabled: true, prefix: value, codeLength: 5, valueKind: all.scaleValueKind === 'price' ? 'price' : 'weight' })) as Rule,
  scaleCodeLength: ((value: number) => scaleConfigError({ enabled: true, prefix: '21', codeLength: value, valueKind: 'weight' })) as Rule,
  scaleValueKind: oneOf('weight', 'price'),
  paperWidth: oneOf(58, 80),
  receiptCopies: whole(1, 5),
  receiptLanguage: oneOf('en', 'both'),
  receiptProductNameMode: oneOf('name', 'name_ml'),
  receiptFooter: textUpTo(200),
  receiptUpiQr: any,
  receiptComingOffers: any,
  receiptPrinter: textUpTo(60),
  labelPrinter: textUpTo(60),
  updateRepository: ((value: string) => (value === '' || /^[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,100}$/.test(value) ? null : 'Write it as owner/name, or leave it empty.')) as Rule,
}

const isSettingKey = (key: string): key is SettingKey => Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)

/**
 * What is wrong with the given settings; an empty list when all may be
 * saved. A name that is not a setting, and a value of another kind than the
 * setting has (text where a number belongs), are problems too.
 */
export function settingProblems(patch: Record<string, unknown>, current: ShopSettings = DEFAULT_SETTINGS): SettingProblem[] {
  const problems: SettingProblem[] = []
  const all = { ...current } as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(patch)) if (isSettingKey(key) && typeof value === typeof DEFAULT_SETTINGS[key]) all[key] = value
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (!isSettingKey(key)) { problems.push({ key, problem: 'This app has no such setting.' }); continue }
    if (typeof value !== typeof DEFAULT_SETTINGS[key]) { problems.push({ key, problem: 'The value is of the wrong kind.' }); continue }
    const wrong = RULES[key](value as never, all as unknown as ShopSettings)
    if (wrong) problems.push(typeof wrong === 'string' ? { key, problem: wrong } : { key, problem: wrong[0], vars: wrong[1] })
  }
  return problems
}

/** Saves settings after checking each against its rule. The first problem is thrown and nothing is saved. */
export async function saveCheckedSettings(ctx: Ctx, actor: Actor, patch: Partial<ShopSettings>): Promise<SettingChange[]> {
  const wrong = settingProblems(patch as Record<string, unknown>, await getSettings(ctx))[0]
  if (wrong) throw new ShopError(wrong.problem, wrong.vars)
  return saveSettings(ctx, actor, patch)
}

// ---- the settings file ------------------------------------------------------

export const SETTINGS_FILE_KIND = 'shop-billing-settings'
export const SETTINGS_FILE_VERSION = 1
const MAX_SETTINGS_FILE = 200_000

/**
 * Settings that belong to one phone and stay out of the file: the printers
 * paired with it. Logins, the backup key and the recovery code are not
 * settings at all and can never get in: the file is built from this list of
 * names and nothing else.
 */
export const SETTINGS_NOT_IN_FILE: readonly SettingKey[] = ['receiptPrinter', 'labelPrinter']
const FILE_KEYS = (Object.keys(DEFAULT_SETTINGS) as SettingKey[]).filter((key) => !SETTINGS_NOT_IN_FILE.includes(key))

export interface SettingsFile {
  kind: typeof SETTINGS_FILE_KIND
  version: number
  exportedAt: string
  storeName: string
  settings: Partial<ShopSettings>
}

/** The text of a settings file for this shop, to set up another phone the same way. */
export async function settingsFileText(ctx: Ctx, actor: Actor): Promise<string> {
  const now = await getSettings(ctx)
  const settings: Record<string, unknown> = {}
  for (const key of FILE_KEYS) settings[key] = now[key]
  const file: SettingsFile = { kind: SETTINGS_FILE_KIND, version: SETTINGS_FILE_VERSION, exportedAt: ctx.now().toISOString(), storeName: now.storeName, settings: settings as Partial<ShopSettings> }
  await logActivity(ctx, actor, 'settings:export', { settings: FILE_KEYS.length }, true)
  return `${JSON.stringify(file, null, 2)}\n`
}

export interface ReadSettingsFile {
  storeName: string
  exportedAt: string | null
  /** The settings in the file that this app knows and that passed their rules. */
  settings: Partial<ShopSettings>
  /** Wrong values. A file with any of these is not loaded. */
  problems: SettingProblem[]
  /** Names in the file that are not settings of this app, or that stay with one phone. They are left out. */
  skipped: string[]
}

/** Reads a settings file. Throws when it is not one; wrong values inside it come back as `problems`. Saves nothing. */
export function readSettingsFile(text: string): ReadSettingsFile {
  if (typeof text !== 'string' || text.length > MAX_SETTINGS_FILE) throw new ShopError('This file is too big to be a settings file.')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new ShopError('This is not a settings file from this app.')
  }
  const file = parsed as Partial<SettingsFile> | null
  if (!file || typeof file !== 'object' || Array.isArray(file) || file.kind !== SETTINGS_FILE_KIND) throw new ShopError('This is not a settings file from this app.')
  if (typeof file.version !== 'number' || file.version > SETTINGS_FILE_VERSION) throw new ShopError('This settings file is from a newer version of the app. Update the app on this phone first.')
  const inFile = file.settings
  if (!inFile || typeof inFile !== 'object' || Array.isArray(inFile)) throw new ShopError('The file has no settings in it.')

  const known: Record<string, unknown> = {}
  const skipped: string[] = []
  for (const [key, value] of Object.entries(inFile as Record<string, unknown>)) {
    if (isSettingKey(key) && FILE_KEYS.includes(key)) known[key] = value
    else skipped.push(key.slice(0, 60))
  }
  if (Object.keys(known).length === 0) throw new ShopError('The file has no settings in it.')
  const problems = settingProblems(known, { ...DEFAULT_SETTINGS, ...(known as Partial<ShopSettings>) })
  const bad = new Set(problems.map((p) => p.key))
  const settings = Object.fromEntries(Object.entries(known).filter(([key]) => !bad.has(key))) as Partial<ShopSettings>
  return {
    storeName: typeof file.storeName === 'string' ? file.storeName.slice(0, 120) : '',
    exportedAt: typeof file.exportedAt === 'string' ? file.exportedAt.slice(0, 40) : null,
    settings, problems, skipped,
  }
}

/** Loads a settings file: all of it or none. Returns what changed. */
export async function loadSettingsFile(ctx: Ctx, actor: Actor, text: string): Promise<{ changes: SettingChange[]; skipped: string[] }> {
  const read = readSettingsFile(text)
  if (read.problems.length > 0) throw new ShopError('The settings file has {count} values that are not allowed. Nothing was changed.', { count: read.problems.length })
  const changes = await saveSettings(ctx, actor, read.settings)
  await logActivity(ctx, actor, 'settings:load', { changed: changes.length, from: read.storeName, exportedAt: read.exportedAt }, true)
  return { changes, skipped: read.skipped }
}

// ---- the history of changes -------------------------------------------------

export interface SettingHistoryRow {
  /** The activity entry the change is part of. */
  entryId: string
  at: string
  userName: string | null
  key: SettingKey
  from: unknown
  to: unknown
  /** The setting has this change's new value now, so putting the old one back undoes exactly this change. */
  current: boolean
}

function changesIn(details: unknown): Array<{ key: SettingKey; from: unknown; to: unknown }> {
  const list = (details as { changes?: unknown } | null)?.changes
  if (!Array.isArray(list)) return []
  return list.flatMap((c: unknown) => {
    const change = c as { key?: unknown; from?: unknown; to?: unknown } | null
    return change && typeof change.key === 'string' && isSettingKey(change.key) ? [{ key: change.key, from: change.from, to: change.to }] : []
  })
}

interface LogRow { id: string; at: string; user_name: string | null; details: string | null }
const parsed = (text: string | null): unknown => {
  try { return text === null ? null : JSON.parse(text) } catch { return null }
}

/** Who changed which setting, newest first, with the value before and after. */
export async function settingsHistory(ctx: Ctx, options: { limit?: number; key?: SettingKey } = {}): Promise<SettingHistoryRow[]> {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 100), 1), 500)
  const entries = await ctx.db.all<LogRow>("SELECT id, at, user_name, details FROM activity_logs WHERE action = 'settings:update' AND deleted_at IS NULL ORDER BY at DESC, id DESC LIMIT 500")
  const now = await getSettings(ctx)
  const rows: SettingHistoryRow[] = []
  for (const entry of entries) {
    for (const change of changesIn(parsed(entry.details))) {
      if (options.key && change.key !== options.key) continue
      rows.push({ entryId: entry.id, at: entry.at, userName: entry.user_name, ...change, current: now[change.key] === change.to })
      if (rows.length >= limit) return rows
    }
  }
  return rows
}

/** Puts a setting back to what it was before one change in the history. The put-back is itself a change in the history. */
export async function putSettingBack(ctx: Ctx, actor: Actor, entryId: string, key: SettingKey): Promise<SettingChange[]> {
  const entry = await ctx.db.get<LogRow>("SELECT id, at, user_name, details FROM activity_logs WHERE id = ? AND action = 'settings:update' AND deleted_at IS NULL", [String(entryId ?? '')])
  const change = entry ? changesIn(parsed(entry.details)).find((c) => c.key === key) : undefined
  if (!change) throw new ShopError('This change is no longer in the history.')
  // A log entry can never put text where a number belongs, or a value its rule refuses.
  const wrong = settingProblems({ [key]: change.from }, await getSettings(ctx))[0]
  if (wrong) throw new ShopError('The old value cannot be put back: it is not allowed any more.')
  return saveSettings(ctx, actor, { [key]: change.from } as Partial<ShopSettings>)
}

// ---- the health check -------------------------------------------------------

export interface ShopHealth {
  at: string
  /** Stock or balance totals that do not match their rows. 0 is healthy. */
  totalsWrong: number
  /** SQLite's own check of the file: true, false, or null when the phone could not run it. */
  fileOk: boolean | null
  backupPasswordSet: boolean
  lastBackupAt: string | null
  /** The last try at a backup failed, with what went wrong. */
  lastBackupError: string | null
  lastSentOffPhoneAt: string | null
  daysSinceSent: number | null
  /** No backup has left the phone for longer than the shop allows. */
  backupOverdue: boolean
  receiptPrinter: string
  labelPrinter: string
  printsWaiting: number
  registerOpenedAt: string | null
  /** The register day was opened on an earlier date, or it is past the close-day reminder time. */
  registerTooLong: boolean
  /** Shop details still empty: storeName, address, phone. */
  missingDetails: Array<'storeName' | 'address' | 'phone'>
  gstNumber: string
  gstNumberWrong: boolean
}

/** What the app can tell about its own health. The printers' Bluetooth side is asked by the screen. */
export async function shopHealth(ctx: Ctx): Promise<ShopHealth> {
  const settings = await getSettings(ctx)
  let fileOk: boolean | null = null
  try {
    const check = await ctx.db.all<Record<string, unknown>>('PRAGMA quick_check')
    fileOk = check.length === 1 && Object.values(check[0])[0] === 'ok'
  } catch {
    fileOk = null
  }
  const [wrong, hasPassword, made, sent, register, prints] = await Promise.all([checkTotals(ctx.db), hasBackupPassword(ctx), lastBackup(ctx), lastSentOffPhone(ctx), cashCloseReminder(ctx), pendingPrintJobs(ctx)])
  const newest = await ctx.db.get<{ action: string; error: string | null }>("SELECT action, error FROM backup_log WHERE action IN ('made', 'failed') ORDER BY at DESC, id DESC LIMIT 1")
  const reminder = backupReminder(sent?.at ?? null, ctx.now(), settings.backupReminderDays > 0 ? settings.backupReminderDays : 7)
  const missing = (['storeName', 'address', 'phone'] as const).filter((key) => !settings[key].trim())
  return {
    at: ctx.now().toISOString(),
    totalsWrong: wrong.length, fileOk,
    backupPasswordSet: hasPassword, lastBackupAt: made?.at ?? null, lastBackupError: newest?.action === 'failed' ? newest.error ?? '' : null,
    lastSentOffPhoneAt: sent?.at ?? null, daysSinceSent: reminder.daysSince, backupOverdue: reminder.remind,
    receiptPrinter: settings.receiptPrinter, labelPrinter: settings.labelPrinter, printsWaiting: prints.length,
    registerOpenedAt: register.openedAt, registerTooLong: register.due,
    missingDetails: missing, gstNumber: settings.gstNumber, gstNumberWrong: gstinError(settings.gstNumber) !== null,
  }
}

// ---- the set-up list for a new shop -----------------------------------------

export type SetupItemId = 'shopName' | 'gstNumber' | 'upiId' | 'printer' | 'firstProduct' | 'backupPassword' | 'backupSent' | 'secondLogin'
export interface SetupItem { id: SetupItemId; done: boolean; /** A shop can do without it; it never holds back "all done". */ optional: boolean }

export async function setupList(ctx: Ctx): Promise<{ items: SetupItem[]; done: number; total: number; complete: boolean }> {
  const settings = await getSettings(ctx)
  const products = await ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM products WHERE deleted_at IS NULL')
  const logins = await ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND active = 1')
  const items: SetupItem[] = [
    { id: 'shopName', done: settings.storeName.trim() !== '', optional: false },
    { id: 'gstNumber', done: settings.gstNumber.trim() !== '', optional: true },
    { id: 'upiId', done: settings.upiId.trim() !== '', optional: true },
    { id: 'printer', done: settings.receiptPrinter !== '', optional: false },
    { id: 'firstProduct', done: (products?.n ?? 0) > 0, optional: false },
    { id: 'backupPassword', done: await hasBackupPassword(ctx), optional: false },
    { id: 'backupSent', done: (await lastSentOffPhone(ctx)) !== null, optional: false },
    { id: 'secondLogin', done: (logins?.n ?? 0) > 1, optional: true },
  ]
  const needed = items.filter((item) => !item.optional)
  const done = needed.filter((item) => item.done).length
  return { items, done, total: needed.length, complete: done === needed.length }
}

// ---- figures for the home screen --------------------------------------------

export interface BestSeller { productId: string | null; name: string; quantity: number; unit: string | null; total: number }

/** What sold most between two local days (both included), by money taken. Cancelled bills are left out. */
export async function bestSellers(ctx: Ctx, from: string, to: string, limit = 5): Promise<BestSeller[]> {
  const rows = await ctx.db.all<{ product_id: string | null; name: string; unit: string | null; qty: number; total: number }>(
    `SELECT l.product_id, MIN(l.name) AS name, MIN(l.unit) AS unit, SUM(l.qty_m) AS qty, SUM(l.total_paise) AS total
       FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.deleted_at IS NULL AND i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.bill_date >= ? AND i.bill_date < ?
      GROUP BY COALESCE(l.product_id, l.name) ORDER BY total DESC, name LIMIT ?`,
    [from, `${to}T99`, Math.min(Math.max(Math.floor(limit), 1), 50)],
  )
  return rows.map((r) => ({ productId: r.product_id, name: r.name, quantity: fromMilli(r.qty), unit: r.unit, total: fromPaise(r.total) }))
}

export interface DaySales { day: string; bills: number; total: number }

/** Sales of each of the last `days` local days, oldest first, today last. A day without bills is there with zero. */
export async function salesByDay(ctx: Ctx, days = 7): Promise<DaySales[]> {
  const count = Math.min(Math.max(Math.floor(days), 1), 62)
  const today = ctx.now()
  const list: DaySales[] = []
  for (let back = count - 1; back >= 0; back -= 1) list.push({ day: localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - back, 12)), bills: 0, total: 0 })
  const rows = await ctx.db.all<{ day: string; bills: number; total: number | null }>(
    "SELECT substr(bill_date, 1, 10) AS day, COUNT(*) AS bills, SUM(total_paise) AS total FROM invoices WHERE deleted_at IS NULL AND status <> 'cancelled' AND bill_date >= ? AND bill_date < ? GROUP BY day",
    [list[0].day, `${list[list.length - 1].day}T99`],
  )
  for (const row of rows) {
    const day = list.find((d) => d.day === row.day)
    if (day) { day.bills = row.bills; day.total = fromPaise(row.total ?? 0) }
  }
  return list
}

// ---- starting again with a new, empty data file -----------------------------

/*
 * "Clear the trial data" does not remove a single row. Bills, ledgers and
 * stock movements are never deleted, and the triggers refuse it. Instead the
 * way the shop is set up is read out of the data file in use, a brand-new
 * file is made, and the set-up is written into it; the app then opens the new
 * file. The old file stays on the phone as it was, and a backup of it is made
 * first. This is the road a restore takes, with the set-up as the "backup".
 *
 * The phone keeps one data file open at a time, so the set-up is read into
 * memory (readShopSetup), the old file is closed, and only then is the new
 * one opened and written (writeShopSetup).
 */

/** How the shop is set up: always carried into the new file. A table not named in any of these lists is what the shop did, and is left behind. */
export const SETUP_TABLES = ['devices', 'users', 'user_permissions', 'settings', 'credit_rules', 'expense_categories', 'staff_shifts', 'staff_holidays', 'staff_pay_rules', 'employees'] as const
/** Carried when the person keeps the products. */
export const PRODUCT_TABLES = ['categories', 'products', 'festival_seasons'] as const
/** Carried when the person keeps customers and suppliers. They come with no bills, so they owe nothing and are owed nothing. */
export const PEOPLE_TABLES = ['suppliers', 'customers'] as const

export interface KeepOptions {
  products: boolean
  /** With the products: each starts in the new file with the stock it has now, as one opening entry. */
  stock: boolean
  people: boolean
}

export interface ShopSetupCopy {
  device: Device
  keep: KeepOptions
  tables: Array<{ table: string; columns: string[]; rows: SqlValue[][] }>
  /** Stock to open with, in thousandths, and the purchase price in paise. */
  stock: Array<{ productId: string; qtyM: number; costPaise: number }>
  backupKey: BackupKey | null
  rows: number
}

const NAME = /^[a-z_][a-z0-9_]*$/

/** Reads how the shop is set up out of the data file in use. Changes nothing. */
export async function readShopSetup(ctx: Ctx, keep: KeepOptions): Promise<ShopSetupCopy> {
  const wanted: string[] = [...SETUP_TABLES]
  // Suppliers first: categories and products point at them.
  if (keep.people) wanted.push(...PEOPLE_TABLES)
  if (keep.products) wanted.push(...PRODUCT_TABLES)
  const known = new Set(SHOP_TABLES)
  const tables: ShopSetupCopy['tables'] = []
  let count = 0
  for (const table of wanted) {
    if (!known.has(table) || !NAME.test(table)) continue
    const rows = await ctx.db.all<Record<string, SqlValue>>(`SELECT * FROM ${table} ORDER BY created_at, id`)
    if (rows.length === 0) continue
    const columns = Object.keys(rows[0]).filter((column) => NAME.test(column))
    // Without the suppliers, nothing may point at one.
    const blank = keep.people ? [] : table === 'categories' ? ['default_supplier_id'] : table === 'products' ? ['supplier_id'] : []
    tables.push({ table, columns, rows: rows.map((row) => columns.map((column) => (blank.includes(column) ? null : row[column] ?? null))) })
    count += rows.length
  }
  const stock = keep.products && keep.stock
    ? (await ctx.db.all<{ id: string; total: number; cost: number }>(
      'SELECT p.id, s.total, p.purchase_price_paise AS cost FROM products p JOIN stock_levels s ON s.product_id = p.id WHERE p.deleted_at IS NULL AND p.track_stock = 1 AND s.total > 0 ORDER BY p.id',
    )).map((r) => ({ productId: r.id, qtyM: r.total, costPaise: r.cost }))
    : []
  return { device: ctx.device, keep, tables, stock, backupKey: await storedBackupKey(ctx.db), rows: count }
}

/**
 * Writes the set-up into a brand-new data file: all of it or none. A file
 * with anything in it is refused, so this can never write over a shop.
 * Afterwards open the file as at every start.
 */
export async function writeShopSetup(target: SqlDriver, copy: ShopSetupCopy, options: { actor: Actor; now?: () => Date }): Promise<{ rows: number; stockLines: number }> {
  const now = options.now ?? (() => new Date())
  await target.exec('PRAGMA foreign_keys = ON')
  return target.transaction(async (tx) => {
    await migrate(tx, MIGRATIONS, now)
    for (const table of SHOP_TABLES) {
      if (NAME.test(table) && (await tx.get(`SELECT 1 AS x FROM ${table} LIMIT 1`))) throw new ShopError('The new data file is not empty. Nothing was changed.')
    }
    // Tables point at each other and at themselves (a category inside a category): the links are checked when all rows are in.
    await tx.exec('PRAGMA defer_foreign_keys = ON')
    let rows = 0
    for (const { table, columns, rows: list } of copy.tables) {
      if (!NAME.test(table) || !columns.every((column) => NAME.test(column)) || !SHOP_TABLES.includes(table)) throw new ShopError('The new data file could not be made. Nothing was changed.')
      const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
      for (const row of list) await tx.run(sql, row)
      rows += list.length
    }
    // The phone keeps its identity, so its bill letter stays and the daily backup goes on with the same password.
    await tx.run("INSERT OR REPLACE INTO local_meta (key, value) VALUES ('device_id', ?)", [copy.device.id])
    if (copy.backupKey) await saveBackupKey(tx, copy.backupKey)
    const ctx: Ctx = { db: tx, device: copy.device, now }
    for (const line of copy.stock) {
      await addStockMovement(ctx, options.actor, { productId: line.productId, quantity: fromMilli(line.qtyM), kind: 'opening', reason: 'Stock carried over when the trial data was cleared', unitCost: fromPaise(line.costPaise) })
    }
    if ((await checkTotals(tx)).length > 0) throw new ShopError('The new data file could not be made. Nothing was changed.')
    await logActivity(ctx, options.actor, 'shop:trialDataCleared', { kept: copy.keep, rows, stockLines: copy.stock.length }, true)
    return { rows, stockLines: copy.stock.length }
  })
}

export interface ShopCounts { bills: number; products: number; customers: number; suppliers: number; purchases: number; users: number }

/** What is in the shop now, shown before starting again so the person sees what is left behind. */
export async function shopCounts(ctx: Ctx): Promise<ShopCounts> {
  const known = new Set(SHOP_TABLES)
  const count = async (table: string): Promise<number> => (known.has(table) ? (await ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL`))?.n ?? 0 : 0)
  return { bills: await count('invoices'), products: await count('products'), customers: await count('customers'), suppliers: await count('suppliers'), purchases: await count('purchases'), users: await count('users') }
}

/** Written into the data file that is about to be left behind, so its own log says what happened and who did it. */
export async function noteStartingAgain(ctx: Ctx, actor: Actor, kind: 'clear' | 'reset', nextFile: string): Promise<void> {
  await logActivity(ctx, actor, kind === 'clear' ? 'shop:clearTrialData' : 'shop:reset', { nextFile }, true)
}
