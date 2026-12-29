import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import {
  DEFAULT_SETTINGS, PEOPLE_TABLES, PRODUCT_TABLES, SETTINGS_FILE_KIND, SETTINGS_NOT_IN_FILE, SETUP_TABLES, SHOP_TABLES,
  bestSellers, checkTotals, createCategory, createCustomer, createProduct, createSupplier, customerBalance, getSettings, hasBackupPassword, listBills, listCustomers, listProducts, listSuppliers, loadSettingsFile,
  logBackup, noteStartingAgain, openCashDay, openDatabase, putSettingBack, readSettingsFile, readShopSetup, salesByDay, saveBill, setBackupPassword, saveCheckedSettings, saveSettings, searchActivity,
  settingProblems, settingsFileText, settingsHistory, setupList, shopContext, shopCounts, shopHealth, stockOf, Users, writeShopSetup,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

// A quick key: the real cost takes seconds and is tested with the backup.
const QUICK = { cost: { N: 2 ** 10, r: 8, p: 1 } }

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const now = () => new Date(clock++)
  const ctx: Ctx = shopContext(await freshDatabase(), now)
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  return { ctx, users, admin, now, wait: (ms: number) => { clock += ms } }
}

async function withGoods(s: Awaited<ReturnType<typeof shop>>) {
  await saveSettings(s.ctx, s.admin, { storeName: 'Sneha Dresses', roundOff: false })
  const supplier = await createSupplier(s.ctx, s.admin, { name: 'Kannur Textiles' })
  const dresses = await createCategory(s.ctx, s.admin, { name: 'Dresses' })
  const kurti = await createProduct(s.ctx, s.admin, { name: 'Kurti Blue M', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1', supplierId: supplier })
  const saree = await createProduct(s.ctx, s.admin, { name: 'Cotton Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const latha = await createCustomer(s.ctx, s.admin, { name: 'Latha', phone: '98470 12345', creditLimit: 5000 })
  return { supplier, dresses, kurti, saree, latha }
}

describe('the rules a setting must keep', () => {
  it('accepts the settings a new shop starts with, once it has a name', () => {
    expect(settingProblems({ ...DEFAULT_SETTINGS, storeName: 'Sneha Dresses' })).toEqual([])
    expect(settingProblems({ ...DEFAULT_SETTINGS }).map((p) => p.key)).toEqual(['storeName'])
  })

  it('names every value that is not allowed', () => {
    const wrong = settingProblems({
      storeName: '  ', gstNumber: '32ABC', upiId: 'not a upi', invoicePrefix: 'TOOLONG', defaultGstRate: 7, discountApprovalPercent: 140, voidApprovalAmount: -1, closeReminderTime: '25:00',
      autoLockMinutes: 1.5, receiptCopies: 0, paperWidth: 72, receiptLanguage: 'ml', scalePrefix: '123', scaleCodeLength: 9, scaleValueKind: 'length', updateRepository: 'http://example.com/x',
      roundOff: 'yes', lowStockDefault: '4', nonsense: 1, phone: 'call me',
    })
    expect(wrong.map((p) => p.key).sort()).toEqual([
      'autoLockMinutes', 'closeReminderTime', 'defaultGstRate', 'discountApprovalPercent', 'gstNumber', 'invoicePrefix', 'lowStockDefault', 'nonsense', 'paperWidth', 'phone', 'receiptCopies', 'receiptLanguage',
      'roundOff', 'scaleCodeLength', 'scalePrefix', 'scaleValueKind', 'storeName', 'updateRepository', 'upiId', 'voidApprovalAmount',
    ])
    expect(wrong.find((p) => p.key === 'receiptCopies')).toEqual({ key: 'receiptCopies', problem: 'Enter a whole number from {min} to {max}.', vars: { min: 1, max: 5 } })
    expect(wrong.find((p) => p.key === 'roundOff')?.problem).toBe('The value is of the wrong kind.')
    expect(wrong.find((p) => p.key === 'nonsense')?.problem).toBe('This app has no such setting.')
  })

  it('accepts good values', () => {
    expect(settingProblems({ gstNumber: '', upiId: 'sneha@okbank', closeReminderTime: '', updateRepository: 'owner/shop-app', scalePrefix: '2', scaleCodeLength: 6, receiptCopies: 2, phone: '+91 98470 12345' })).toEqual([])
  })

  it('saves only settings that pass', async () => {
    const s = await shop()
    await expect(saveCheckedSettings(s.ctx, s.admin, { drawerCashLimit: 8000, receiptCopies: 9 })).rejects.toThrow('Enter a whole number from 1 to 5.')
    expect((await getSettings(s.ctx)).drawerCashLimit).toBe(10000)
    await saveCheckedSettings(s.ctx, s.admin, { drawerCashLimit: 8000, closeReminderTime: '21:30' })
    expect(await getSettings(s.ctx)).toMatchObject({ drawerCashLimit: 8000, closeReminderTime: '21:30' })
  })
})

describe('the settings file', () => {
  it('holds the settings and nothing else from the phone', async () => {
    const s = await shop()
    await setBackupPassword(s.ctx, 'backup-pass-99', QUICK)
    await saveSettings(s.ctx, s.admin, { storeName: 'Sneha Dresses', receiptPrinter: '00:11:22:33:44:55', upiId: 'sneha@okbank' })
    const text = await settingsFileText(s.ctx, s.admin)
    const file = JSON.parse(text) as { kind: string; version: number; storeName: string; settings: Record<string, unknown> }
    expect(file).toMatchObject({ kind: SETTINGS_FILE_KIND, version: 1, storeName: 'Sneha Dresses' })
    expect(Object.keys(file).sort()).toEqual(['exportedAt', 'kind', 'settings', 'storeName', 'version'])
    // Every setting except the ones that stay with one phone, and no name that is not a setting.
    expect(Object.keys(file.settings).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).filter((k) => !SETTINGS_NOT_IN_FILE.includes(k as never)).sort())
    // No login, no recovery code hash (it lives in the settings table), no backup key.
    expect(text).not.toMatch(/\$2[aby]\$/)
    expect(text).not.toMatch(/recovery|password|pin_hash|backup\.|kdf|salt|sneha"|00:11:22/i)
    expect((await searchActivity(s.ctx, { area: 'settings:export' })).length).toBe(1)
  })

  it('is read back and loaded on another phone, all or nothing', async () => {
    const a = await shop()
    await saveSettings(a.ctx, a.admin, { storeName: 'Sneha Dresses', upiId: 'sneha@okbank', drawerCashLimit: 7000, loyaltyEnabled: true, receiptPrinter: 'AA:BB' })
    const text = await settingsFileText(a.ctx, a.admin)

    const b = await shop()
    await saveSettings(b.ctx, b.admin, { storeName: 'New phone', receiptPrinter: 'CC:DD' })
    const read = readSettingsFile(text)
    expect(read).toMatchObject({ storeName: 'Sneha Dresses', problems: [], skipped: [] })
    const loaded = await loadSettingsFile(b.ctx, b.admin, text)
    expect(loaded.changes.map((c) => c.key).sort()).toEqual(['drawerCashLimit', 'loyaltyEnabled', 'storeName', 'upiId'])
    // The printer paired with this phone is not touched.
    expect(await getSettings(b.ctx)).toMatchObject({ storeName: 'Sneha Dresses', upiId: 'sneha@okbank', drawerCashLimit: 7000, loyaltyEnabled: true, receiptPrinter: 'CC:DD' })
    expect((await searchActivity(b.ctx, { area: 'settings:load' })).length).toBe(1)
  })

  it('refuses what is not a settings file', () => {
    expect(() => readSettingsFile('hello')).toThrow('This is not a settings file from this app.')
    expect(() => readSettingsFile('[1,2]')).toThrow('This is not a settings file from this app.')
    expect(() => readSettingsFile(JSON.stringify({ kind: 'something-else', version: 1, settings: {} }))).toThrow('This is not a settings file from this app.')
    expect(() => readSettingsFile(JSON.stringify({ kind: SETTINGS_FILE_KIND, version: 2, settings: { roundOff: true } }))).toThrow('newer version')
    expect(() => readSettingsFile(JSON.stringify({ kind: SETTINGS_FILE_KIND, version: 1, settings: {} }))).toThrow('The file has no settings in it.')
    expect(() => readSettingsFile(JSON.stringify({ kind: SETTINGS_FILE_KIND, version: 1, settings: { somethingNew: 1 } }))).toThrow('The file has no settings in it.')
    expect(() => readSettingsFile('x'.repeat(200_001))).toThrow('too big')
  })

  it('loads nothing when one value is wrong, and leaves out names it does not know', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { storeName: 'Sneha Dresses' })
    const file = (settings: Record<string, unknown>) => JSON.stringify({ kind: SETTINGS_FILE_KIND, version: 1, settings })
    const bad = file({ drawerCashLimit: 5000, receiptCopies: 40, roundOff: 'no', 'auth.recoveryHash': 'x', receiptPrinter: 'EE:FF', __proto__: { a: 1 } })
    const read = readSettingsFile(bad)
    expect(read.problems.map((p) => p.key).sort()).toEqual(['receiptCopies', 'roundOff'])
    expect(read.skipped.sort()).toEqual(['auth.recoveryHash', 'receiptPrinter'])
    expect(read.settings).toEqual({ drawerCashLimit: 5000 })
    await expect(loadSettingsFile(s.ctx, s.admin, bad)).rejects.toThrow('The settings file has 2 values that are not allowed. Nothing was changed.')
    expect((await getSettings(s.ctx)).drawerCashLimit).toBe(10000)

    const good = await loadSettingsFile(s.ctx, s.admin, file({ drawerCashLimit: 5000, futureSetting: true }))
    expect(good).toMatchObject({ skipped: ['futureSetting'] })
    expect((await getSettings(s.ctx)).drawerCashLimit).toBe(5000)
    // The recovery code in the settings table was not written over.
    expect((await s.ctx.db.all("SELECT id FROM settings WHERE key = 'auth.recoveryHash'")).length).toBe(1)
  })
})

describe('the settings history', () => {
  it('says who changed what, and puts a value back', async () => {
    const s = await shop()
    const manager: Actor = { id: await s.users.createUser(s.admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' }), name: 'Manu' }
    await saveSettings(s.ctx, s.admin, { storeName: 'Sneha Dresses', drawerCashLimit: 8000 })
    await saveSettings(s.ctx, manager, { drawerCashLimit: 20000 })
    await saveSettings(s.ctx, s.admin, { roundOff: false })

    const history = await settingsHistory(s.ctx)
    expect(history.map((h) => [h.key, h.userName, h.from, h.to, h.current])).toEqual([
      ['roundOff', 'Sneha', true, false, true],
      ['drawerCashLimit', 'Manu', 8000, 20000, true],
      ['storeName', 'Sneha', '', 'Sneha Dresses', true],
      ['drawerCashLimit', 'Sneha', 10000, 8000, false],
    ])
    expect((await settingsHistory(s.ctx, { key: 'drawerCashLimit' })).length).toBe(2)
    expect((await settingsHistory(s.ctx, { limit: 1 })).length).toBe(1)

    const back = await putSettingBack(s.ctx, s.admin, history[1].entryId, 'drawerCashLimit')
    expect(back).toEqual([{ key: 'drawerCashLimit', from: 20000, to: 8000 }])
    expect((await getSettings(s.ctx)).drawerCashLimit).toBe(8000)
    // The put-back is in the history itself.
    expect((await settingsHistory(s.ctx))[0]).toMatchObject({ key: 'drawerCashLimit', from: 20000, to: 8000, userName: 'Sneha' })
  })

  it('refuses a change that is not there, and an old value that is no longer allowed', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { storeName: 'Sneha Dresses' })
    const [first] = await settingsHistory(s.ctx)
    await expect(putSettingBack(s.ctx, s.admin, 'no-such-entry', 'storeName')).rejects.toThrow('This change is no longer in the history.')
    await expect(putSettingBack(s.ctx, s.admin, first.entryId, 'roundOff')).rejects.toThrow('This change is no longer in the history.')
    // The name before was empty, and a shop must have a name.
    await expect(putSettingBack(s.ctx, s.admin, first.entryId, 'storeName')).rejects.toThrow('The old value cannot be put back: it is not allowed any more.')
    expect((await getSettings(s.ctx)).storeName).toBe('Sneha Dresses')
  })
})

describe('the health check', () => {
  it('finds a new shop with nothing done', async () => {
    const s = await shop()
    expect(await shopHealth(s.ctx)).toMatchObject({
      totalsWrong: 0, fileOk: true, backupPasswordSet: false, lastBackupAt: null, lastBackupError: null, lastSentOffPhoneAt: null, daysSinceSent: null, backupOverdue: true,
      receiptPrinter: '', printsWaiting: 0, registerOpenedAt: null, registerTooLong: false, missingDetails: ['storeName', 'address', 'phone'], gstNumberWrong: false,
    })
  })

  it('sees backups, a register day left open, wrong totals and a wrong GST number', async () => {
    const s = await shop()
    const g = await withGoods(s)
    await saveSettings(s.ctx, s.admin, { address: 'Main Road, Kannur', phone: '98470 12345', receiptPrinter: '00:11', gstNumber: '32ABC' })
    await setBackupPassword(s.ctx, 'backup-pass-99', QUICK)
    await logBackup(s.ctx, { action: 'made', kind: 'manual', fileName: 'a.posbackup', bytes: 10 })
    await logBackup(s.ctx, { action: 'sent', kind: 'manual', fileName: 'a.posbackup', bytes: 10 })
    await openCashDay(s.ctx, s.admin, { openingCash: 500 })
    let health = await shopHealth(s.ctx)
    expect(health).toMatchObject({ backupPasswordSet: true, lastBackupError: null, daysSinceSent: 0, backupOverdue: false, receiptPrinter: '00:11', registerTooLong: false, missingDetails: [], gstNumberWrong: true, totalsWrong: 0 })
    expect(health.lastBackupAt).not.toBeNull()
    expect(health.registerOpenedAt).not.toBeNull()

    // Nine days on: the register was never closed, no backup has left the phone, and the newest try failed.
    s.wait(9 * 86_400_000)
    await logBackup(s.ctx, { action: 'failed', kind: 'daily', fileName: 'b.posbackup', error: 'No space left on the phone.' })
    // A total that no longer matches its rows (as after a damaged file).
    await s.ctx.db.run('UPDATE stock_levels SET total = total + 1000 WHERE product_id = ?', [g.kurti])
    health = await shopHealth(s.ctx)
    expect(health).toMatchObject({ lastBackupError: 'No space left on the phone.', daysSinceSent: 9, backupOverdue: true, registerTooLong: true, totalsWrong: 1 })
  })
})

describe('the set-up list', () => {
  it('ticks each thing off as it is done', async () => {
    const s = await shop()
    let list = await setupList(s.ctx)
    expect(list.items.filter((i) => i.done)).toEqual([])
    expect(list).toMatchObject({ done: 0, total: 5, complete: false })
    expect(list.items.filter((i) => i.optional).map((i) => i.id)).toEqual(['gstNumber', 'upiId', 'secondLogin'])

    await withGoods(s)
    await saveSettings(s.ctx, s.admin, { receiptPrinter: '00:11', upiId: 'sneha@okbank' })
    await setBackupPassword(s.ctx, 'backup-pass-99', QUICK)
    list = await setupList(s.ctx)
    expect(list.items.filter((i) => i.done).map((i) => i.id)).toEqual(['shopName', 'upiId', 'printer', 'firstProduct', 'backupPassword'])
    expect(list).toMatchObject({ done: 4, total: 5, complete: false })

    await logBackup(s.ctx, { action: 'sent', kind: 'manual', fileName: 'a.posbackup', bytes: 10 })
    await s.users.createUser(s.admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
    list = await setupList(s.ctx)
    expect(list).toMatchObject({ done: 5, total: 5, complete: true })
    expect(list.items.find((i) => i.id === 'secondLogin')?.done).toBe(true)
    expect(list.items.find((i) => i.id === 'gstNumber')?.done).toBe(false)
  })
})

describe('figures for the home screen', () => {
  it('lists the best sellers and the last seven days', async () => {
    const s = await shop()
    const g = await withGoods(s)
    await saveBill(s.ctx, s.admin, { lines: [{ productId: g.kurti, quantity: 2, unitPrice: 450 }, { productId: g.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash' })
    await saveBill(s.ctx, s.admin, { lines: [{ productId: g.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'upi' })
    const today = (await listBills(s.ctx))[0].billDate.slice(0, 10)
    expect(await bestSellers(s.ctx, today, today)).toEqual([
      { productId: g.kurti, name: 'Kurti Blue M', quantity: 3, unit: 'Nos', total: 1350 },
      { productId: g.saree, name: 'Cotton Saree', quantity: 1, unit: 'Nos', total: 1200 },
    ])
    expect((await bestSellers(s.ctx, today, today, 1)).length).toBe(1)
    expect(await bestSellers(s.ctx, '2026-01-01', '2026-01-02')).toEqual([])

    const week = await salesByDay(s.ctx, 7)
    expect(week.length).toBe(7)
    expect(week[6]).toEqual({ day: today, bills: 2, total: 2550 })
    expect(week.slice(0, 6).every((d) => d.bills === 0 && d.total === 0)).toBe(true)
    expect(new Set(week.map((d) => d.day)).size).toBe(7)
  })
})

describe('starting again with a new data file', () => {
  async function tradedShop() {
    const s = await shop()
    const g = await withGoods(s)
    await setBackupPassword(s.ctx, 'backup-pass-99', QUICK)
    await s.users.createUser(s.admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
    await saveBill(s.ctx, s.admin, { lines: [{ productId: g.kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'credit', customerId: g.latha })
    return { ...s, ...g }
  }
  const blank = () => betterSqliteDriver(new Database(':memory:'))

  it('names only tables that exist, each in one list', () => {
    const all = [...SETUP_TABLES, ...PRODUCT_TABLES, ...PEOPLE_TABLES]
    expect(new Set(all).size).toBe(all.length)
    expect(all.filter((table) => !SHOP_TABLES.includes(table))).toEqual([])
    // What the shop did is in none of them.
    for (const table of ['invoices', 'invoice_items', 'invoice_payments', 'stock_movements', 'customer_ledger', 'supplier_ledger', 'cash_sessions', 'cash_movements', 'bill_sequences', 'held_bills', 'activity_logs']) expect(all).not.toContain(table)
  })

  it('carries the set-up into a new file and leaves the old one as it was', async () => {
    const s = await tradedShop()
    expect(await shopCounts(s.ctx)).toEqual({ bills: 1, products: 2, customers: 1, suppliers: 1, purchases: 0, users: 2 })
    const before = await s.ctx.db.all('SELECT id FROM invoices')
    const copy = await readShopSetup(s.ctx, { products: true, stock: false, people: false })
    const target = blank()
    const wrote = await writeShopSetup(target, copy, { actor: s.admin, now: s.now })
    expect(wrote.rows).toBe(copy.rows)
    expect(wrote.stockLines).toBe(0)

    const next: Ctx = shopContext(await openDatabase(target, { now: s.now }), s.now)
    // The same phone: its bill letter and id.
    expect(next.device).toEqual(s.ctx.device)
    expect(await shopCounts(next)).toEqual({ bills: 0, products: 2, customers: 0, suppliers: 0, purchases: 0, users: 2 })
    expect(await getSettings(next)).toEqual(await getSettings(s.ctx))
    // Logins work as before, the recovery code too, and the daily backup goes on.
    expect((await new Users(next).signIn('anu', 'cashier-pass-1')).fullName).toBe('Anu')
    expect((await next.db.all("SELECT id FROM settings WHERE key = 'auth.recoveryHash'")).length).toBe(1)
    expect(await hasBackupPassword(next)).toBe(true)
    // Products are there with their prices, no stock, and no supplier to point at.
    const products = await listProducts(next)
    expect(products.map((p) => [p.name, p.sellingPrice, p.stock, p.supplierId]).sort()).toEqual([['Cotton Saree', 1200, 0, null], ['Kurti Blue M', 450, 0, null]])
    expect(await checkTotals(next.db)).toEqual([])
    expect((await next.db.all('SELECT id FROM stock_movements')).length).toBe(0)
    expect((await searchActivity(next, {})).map((a) => a.action)).toContain('shop:trialDataCleared')
    // Bill numbers start again.
    const bill = await saveBill(next, s.admin, { lines: [{ productId: null, customName: 'Ribbon', quantity: 1, unitPrice: 10, gstRate: 0 }], paymentMethod: 'cash' })
    expect(bill.number).toMatch(/-00001$/)

    // Nothing was taken out of the old file.
    expect(await s.ctx.db.all('SELECT id FROM invoices')).toEqual(before)
    expect(await customerBalance(s.ctx, s.latha)).toBe(900)
    expect(await stockOf(s.ctx, s.kurti)).toBe(8)
  })

  it('keeps stock, customers and suppliers when asked, owing nothing', async () => {
    const s = await tradedShop()
    const copy = await readShopSetup(s.ctx, { products: true, stock: true, people: true })
    const target = blank()
    expect((await writeShopSetup(target, copy, { actor: s.admin, now: s.now })).stockLines).toBe(2)
    const next: Ctx = shopContext(await openDatabase(target, { now: s.now }), s.now)
    expect(await stockOf(next, s.kurti)).toBe(8)
    expect(await stockOf(next, s.saree)).toBe(3)
    expect((await next.db.all<{ kind: string; unit_cost_paise: number }>('SELECT kind, unit_cost_paise FROM stock_movements WHERE product_id = ?', [s.kurti]))).toEqual([{ kind: 'opening', unit_cost_paise: 30000 }])
    expect((await listCustomers(next)).map((c) => [c.name, c.balance])).toEqual([['Latha', 0]])
    expect((await listSuppliers(next)).map((x) => x.name)).toEqual(['Kannur Textiles'])
    expect((await listProducts(next)).find((p) => p.name === 'Kurti Blue M')?.supplierId).toBe(s.supplier)
    expect(await checkTotals(next.db)).toEqual([])
  })

  it('keeps only the set-up when nothing else is asked for', async () => {
    const s = await tradedShop()
    const copy = await readShopSetup(s.ctx, { products: false, stock: true, people: false })
    expect(copy.tables.map((t) => t.table)).not.toContain('products')
    expect(copy.stock).toEqual([])
    const target = blank()
    await writeShopSetup(target, copy, { actor: s.admin, now: s.now })
    const next: Ctx = shopContext(await openDatabase(target, { now: s.now }), s.now)
    expect(await shopCounts(next)).toEqual({ bills: 0, products: 0, customers: 0, suppliers: 0, purchases: 0, users: 2 })
    expect(await new Users(next).needsSetup()).toBe(false)
  })

  it('never writes over a shop, and writes nothing when a part fails', async () => {
    const s = await tradedShop()
    const copy = await readShopSetup(s.ctx, { products: true, stock: true, people: true })
    const other = await shop()
    await expect(writeShopSetup(other.ctx.db, copy, { actor: s.admin })).rejects.toThrow('The new data file is not empty. Nothing was changed.')

    // A row that cannot go in (a product whose category is missing): the whole file stays empty.
    const broken = { ...copy, tables: copy.tables.filter((t) => t.table !== 'categories') }
    const target = blank()
    await expect(writeShopSetup(target, broken, { actor: s.admin })).rejects.toThrow()
    const tables = await target.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    if (tables.length > 0) expect(await target.all('SELECT id FROM users')).toEqual([])

    const sneaky = { ...copy, tables: [{ table: 'local_meta', columns: ['key', 'value'], rows: [['x', 'y']] }] }
    await expect(writeShopSetup(blank(), sneaky, { actor: s.admin })).rejects.toThrow('The new data file could not be made. Nothing was changed.')
  })

  it('notes in the old file what was done', async () => {
    const s = await shop()
    await noteStartingAgain(s.ctx, s.admin, 'clear', 'shop-1.db')
    await noteStartingAgain(s.ctx, s.admin, 'reset', 'shop-2.db')
    expect((await searchActivity(s.ctx, { area: 'shop:' })).map((a) => [a.action, a.important, a.userName])).toEqual([['shop:reset', true, 'Sneha'], ['shop:clearTrialData', true, 'Sneha']])
  })
})
