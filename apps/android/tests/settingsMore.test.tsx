import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LANG_KEY, translate } from '@shop/core/i18n'
import { isValidEan13 } from '@shop/core/scaleBarcode'
import {
  createCategory, createCustomer, createProduct, getSettings, listBills, listProducts, logBackup, openCashDay, saveBill, saveSettings, searchActivity, setBackupPassword, settingProblems, settingsHistory, shopHealth,
  stockOf, DEFAULT_SETTINGS, type Actor, type ShopHealth, type SignedInUser,
} from '@shop/data'
import { LangProvider } from '../src/lang'
import { MANUAL, namesIn, searchManual } from '../src/manual'
import { APP_ML } from '../src/ml'
import { databaseName, DEFAULT_DATABASE, openShop, type Shop } from '../src/platform/boot'
import { Home } from '../src/screens/Home'
import type { Session, Tab } from '../src/screens/Main'
import { Manual } from '../src/screens/Manual'
import { SettingsMore } from '../src/screens/SettingsMore'
import { healthLines, type PrinterFacts } from '../src/screens/settings/Health'
import { findSettings, SETTING_INDEX, SETTING_LABELS } from '../src/screens/settings/words'
import { fakePhone, type FakePhone } from './fakePlatform'
import { phrasesIn, sourceFiles } from './phrases'

const OWNER_PASSWORD = 'shop-owner-77'
// A quick key: the real cost takes seconds and is tested with the backup.
const QUICK = { cost: { N: 2 ** 10, r: 8, p: 1 } }

async function makeShop(phone: FakePhone = fakePhone()) {
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: OWNER_PASSWORD })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, admin, { storeName: 'Sneha Dresses' })
  const went: Tab[] = []
  const session: Session = { shop, user: first.user, actor: admin, go: (tab) => { went.push(tab) } }
  return { phone, shop, admin, session, went }
}

async function withTrade(shop: Shop, admin: Actor) {
  await setBackupPassword(shop.ctx, 'backup-pass-99', QUICK)
  const dresses = await createCategory(shop.ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, admin, { name: 'Kurti Blue', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, openingStock: 10, barcode: 'K1' })
  const latha = await createCustomer(shop.ctx, admin, { name: 'Latha', phone: '98470 12345' })
  await saveBill(shop.ctx, admin, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash', amountReceived: 900 })
  return { kurti, latha }
}

const show = (session: Session) => render(<LangProvider><SettingsMore session={session} onBack={() => undefined} /></LangProvider>)
const inMalayalam = (phrase: string) => Boolean(APP_ML[phrase]) || translate('ml', phrase) !== phrase

describe('more settings', () => {
  it('is for the Admin only', async () => {
    const { shop, admin, session } = await makeShop()
    const id = await shop.users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
    const cashier = (await shop.users.listUsers()).find((u) => u.id === id) as SignedInUser
    show({ ...session, user: cashier, actor: { id, name: 'Anu' } })
    expect(screen.getByText('Only the Admin can change settings.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Starting again/ })).toBeNull()
  })

  it('saves a page of settings after checking them', async () => {
    const user = userEvent.setup()
    const { shop, session } = await makeShop()
    show(session)
    await user.click(screen.getByRole('button', { name: /Limits and the register/ }))
    const drawer = await screen.findByLabelText('Warn when the drawer holds more than this (₹, 0 = never)')
    expect((drawer as HTMLInputElement).value).toBe('10000')
    await user.clear(drawer)
    await user.type(drawer, '8000')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved.')
    expect((await getSettings(shop.ctx)).drawerCashLimit).toBe(8000)

    // A value that is not allowed is refused in words, and nothing is saved.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: /Loyalty and expiry/ }))
    const days = await screen.findByLabelText('Warn this many days before the expiry date')
    await user.clear(days)
    await user.type(days, '900')
    await user.click(screen.getByLabelText('Customers collect points'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Enter a whole number from 0 to 365.')
    expect(await getSettings(shop.ctx)).toMatchObject({ expiryAlertDays: 30, loyaltyEnabled: false })
  })

  it('finds a setting in English or Malayalam and opens its page', async () => {
    const user = userEvent.setup()
    const { session } = await makeShop()
    show(session)
    await user.type(screen.getByLabelText('Find a setting'), 'drawer limit')
    const found = within(screen.getByLabelText('Settings found'))
    await user.click(found.getByRole('button', { name: /Warn when the drawer holds more than this/ }))
    await screen.findByLabelText('Remind to close the day at')

    // A setting that lives on another screen says where it is.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.type(screen.getByLabelText('Find a setting'), 'paper')
    expect(within(screen.getByLabelText('Settings found')).getByText('It is in More › Settings.')).toBeTruthy()

    expect(findSettings('പ്രിന്റർ').map((e) => e.label)).toContain('Receipt printer')
    expect(findSettings('ത്രാസ്').every((e) => e.page === 'scale')).toBe(true)
    expect(findSettings('ത്രാസ്').length).toBeGreaterThan(0)
    expect(findSettings('zzzz')).toEqual([])
    // Every setting can be found.
    for (const label of Object.values(SETTING_LABELS)) expect(SETTING_INDEX.some((e) => e.label === label), label).toBe(true)
  })

  it('tries a scale label with what is on the screen', async () => {
    const user = userEvent.setup()
    const { shop, session } = await makeShop()
    show(session)
    await user.click(screen.getByRole('button', { name: /Scale barcodes/ }))
    const twelve = '210012301250'
    const code = twelve + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].find((d) => isValidEan13(twelve + d))
    const field = await screen.findByLabelText('The 13 digits under the barcode')
    await user.type(field, code)
    await user.click(screen.getByRole('button', { name: 'Try a label' }))
    expect(screen.getByText('Item code 123, weight 1.250 Kg.')).toBeTruthy()

    await user.selectOptions(screen.getByLabelText('The label carries'), 'price')
    await user.click(screen.getByRole('button', { name: 'Try a label' }))
    expect(screen.getByText('Item code 123, price ₹12.50.')).toBeTruthy()

    await user.clear(field)
    await user.type(field, '8901234567890')
    await user.click(screen.getByRole('button', { name: 'Try a label' }))
    expect(screen.getByText('This is not a scale label for this set-up: it must have 13 digits and start with 21.')).toBeTruthy()

    await user.click(screen.getByLabelText('Read barcodes printed by the weighing scale'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved.')
    expect(await getSettings(shop.ctx)).toMatchObject({ scaleBarcode: true, scaleValueKind: 'price', scalePrefix: '21' })
  })

  it('shows the history and puts a value back', async () => {
    const user = userEvent.setup()
    const { shop, admin, session } = await makeShop()
    await saveSettings(shop.ctx, admin, { roundOff: false })
    show(session)
    await user.click(screen.getByRole('button', { name: /Settings history/ }))
    await screen.findByText('on → off')
    await user.click(screen.getByRole('button', { name: 'Put back Round every bill to the nearest rupee' }))
    await screen.findByText('Round every bill to the nearest rupee is put back to on.')
    expect((await getSettings(shop.ctx)).roundOff).toBe(true)
    expect((await settingsHistory(shop.ctx))[0]).toMatchObject({ key: 'roundOff', from: false, to: true })
  })

  it('sends the settings file and loads one from another phone', async () => {
    const user = userEvent.setup()
    const { phone, shop, admin, session } = await makeShop()
    await saveSettings(shop.ctx, admin, { receiptPrinter: '00:11:22:33:44:55', drawerCashLimit: 7000 })
    const first = show(session)
    await user.click(screen.getByRole('button', { name: /Settings file/ }))
    await user.click(await screen.findByRole('button', { name: 'Send the settings file' }))
    await screen.findByText('The settings file was handed to the share screen.')
    expect(phone.shared).toEqual([{ title: 'Shop settings', uri: undefined, tempName: 'shop-settings.json', mimeType: 'application/json' }])
    const text = new TextDecoder().decode(phone.temp.get('shop-settings.json'))
    expect(JSON.parse(text).settings).toMatchObject({ storeName: 'Sneha Dresses', drawerCashLimit: 7000 })
    expect(text).not.toMatch(/\$2[aby]\$|recovery|password|00:11:22|"sneha"/i)

    // Another phone loads it: first it shows what would change.
    const other = await makeShop()
    await saveSettings(other.shop.ctx, other.admin, { storeName: 'Second phone' })
    first.unmount()
    show(other.session)
    await user.click(screen.getByRole('button', { name: /Settings file/ }))
    other.phone.pickNext('shop-settings.json', new TextEncoder().encode(text))
    await user.click(await screen.findByRole('button', { name: 'Load a settings file' }))
    await screen.findByText('From the shop "Sneha Dresses"')
    expect(screen.getByText('10000 → 7000')).toBeTruthy()
    expect((await getSettings(other.shop.ctx)).drawerCashLimit).toBe(10000)
    await user.click(screen.getByRole('button', { name: 'Change these 2 settings' }))
    await screen.findByText('2 settings were changed.')
    expect(await getSettings(other.shop.ctx)).toMatchObject({ storeName: 'Sneha Dresses', drawerCashLimit: 7000, receiptPrinter: '' })
  })

  it('refuses a settings file with a wrong value, and a file that is not one', async () => {
    const user = userEvent.setup()
    const { phone, shop, session } = await makeShop()
    show(session)
    await user.click(screen.getByRole('button', { name: /Settings file/ }))
    phone.pickNext('x.json', new TextEncoder().encode(JSON.stringify({ kind: 'shop-billing-settings', version: 1, settings: { receiptCopies: 50, drawerCashLimit: 1 } })))
    await user.click(await screen.findByRole('button', { name: 'Load a settings file' }))
    await screen.findByText('This file cannot be loaded. These values are not allowed:')
    expect(screen.getByText('Enter a whole number from 1 to 5.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Change these/ })).toBeNull()
    expect((await getSettings(shop.ctx)).drawerCashLimit).toBe(10000)

    phone.pickNext('photo.jpg', new Uint8Array([255, 216, 255, 224, 0, 16]))
    await user.click(screen.getByRole('button', { name: 'Load a settings file' }))
    await screen.findByText('This is not a settings file from this app.')
  })

  it('lists what a new shop still has to do', async () => {
    const user = userEvent.setup()
    const { session, went } = await makeShop()
    show(session)
    await user.click(screen.getByRole('button', { name: /Set-up list/ }))
    await screen.findByText('1 of 5 done.')
    expect(screen.getByText('✓ Shop name')).toBeTruthy()
    expect(screen.getByText('○ Choose the receipt printer')).toBeTruthy()
    expect(screen.getByText('It is in More › Printer.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Add the first product/ }))
    expect(went).toEqual(['products'])
  })
})

describe('the health check', () => {
  const printers: PrinterFacts = { status: { supported: true, enabled: true, permission: 'granted' }, paired: [{ name: 'KP307', address: '00:11' }] }
  const healthy: ShopHealth = {
    at: '2026-12-29T10:00:00.000Z', totalsWrong: 0, fileOk: true, backupPasswordSet: true, lastBackupAt: '2026-12-29T04:00:00.000Z', lastBackupError: null, lastSentOffPhoneAt: '2026-12-28T04:00:00.000Z',
    daysSinceSent: 1, backupOverdue: false, receiptPrinter: '00:11', labelPrinter: '', printsWaiting: 0, registerOpenedAt: '2026-12-29T03:00:00.000Z', registerTooLong: false, missingDetails: [], gstNumber: '', gstNumberWrong: false,
  }
  const statusOf = (health: ShopHealth, facts = printers) => Object.fromEntries(healthLines(health, facts).map((line) => [line.id, line.status]))

  it('is all green for a shop in good order', () => {
    expect(statusOf(healthy)).toEqual({ data: 'ok', backup: 'ok', sent: 'ok', printer: 'ok', register: 'ok', shop: 'ok' })
  })

  it('names each thing that is wrong', () => {
    expect(statusOf({ ...healthy, totalsWrong: 2 }).data).toBe('bad')
    expect(statusOf({ ...healthy, fileOk: false }).data).toBe('bad')
    expect(statusOf({ ...healthy, fileOk: null }).data).toBe('ok')
    expect(statusOf({ ...healthy, backupPasswordSet: false }).backup).toBe('bad')
    expect(statusOf({ ...healthy, lastBackupError: 'No space left' }).backup).toBe('bad')
    expect(statusOf({ ...healthy, lastBackupAt: null }).backup).toBe('warn')
    expect(statusOf({ ...healthy, lastSentOffPhoneAt: null, daysSinceSent: null, backupOverdue: true }).sent).toBe('bad')
    expect(statusOf({ ...healthy, daysSinceSent: 9, backupOverdue: true }).sent).toBe('warn')
    expect(statusOf({ ...healthy, receiptPrinter: '' }).printer).toBe('warn')
    expect(statusOf({ ...healthy, receiptPrinter: '99:99' }).printer).toBe('bad')
    expect(statusOf(healthy, { ...printers, status: { supported: true, enabled: false, permission: 'granted' } }).printer).toBe('warn')
    expect(statusOf(healthy, { ...printers, status: { supported: false, enabled: false, permission: 'denied' } }).printer).toBe('bad')
    expect(statusOf({ ...healthy, printsWaiting: 3 }).prints).toBe('warn')
    expect(statusOf({ ...healthy, labelPrinter: '77:77' }).labelPrinter).toBe('bad')
    expect(statusOf({ ...healthy, registerTooLong: true }).register).toBe('warn')
    expect(statusOf({ ...healthy, registerOpenedAt: null }).register).toBe('info')
    expect(statusOf({ ...healthy, missingDetails: ['phone'] }).shop).toBe('warn')
    expect(statusOf({ ...healthy, gstNumber: '32ABC', gstNumberWrong: true }).shop).toBe('warn')
  })

  it('checks the phone: a new shop, then one in order', async () => {
    const user = userEvent.setup()
    const { phone, shop, admin, session } = await makeShop()
    const first = show(session)
    await user.click(screen.getByRole('button', { name: /Health check/ }))
    await screen.findByText('Something needs to be put right now.')
    expect(screen.getByText('No backup password is set, so no backups are being made.')).toBeTruthy()
    expect(screen.getByText('No printer is chosen.')).toBeTruthy()
    expect(screen.getByText('The data file passed its check. Stock and balances match their entries.')).toBeTruthy()
    first.unmount()

    await setBackupPassword(shop.ctx, 'backup-pass-99', QUICK)
    await logBackup(shop.ctx, { action: 'made', kind: 'manual', fileName: 'a.posbackup', bytes: 10 })
    await logBackup(shop.ctx, { action: 'sent', kind: 'manual', fileName: 'a.posbackup', bytes: 10 })
    await saveSettings(shop.ctx, admin, { receiptPrinter: '00:11:22:33:44:55', address: 'Main Road', phone: '98470 12345' })
    await openCashDay(shop.ctx, admin, { openingCash: 500 })
    expect(await shopHealth(shop.ctx)).toMatchObject({ backupOverdue: false, registerTooLong: false })
    show(session)
    await user.click(screen.getByRole('button', { name: /Health check/ }))
    await screen.findByText('KP307 is paired with this phone. A test print shows whether it is switched on and has paper.')
    // Whether the register day counts as open too long depends on the hour the test runs at; everything else is in order.
    expect(screen.queryByText('Something needs to be put right now.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Print a test receipt' }))
    await screen.findByText('The test receipt was sent to the printer.')
    expect(phone.printed.length).toBe(1)

    // The printer is unpaired in Android: the check says so.
    phone.printer.paired = []
    await user.click(screen.getByRole('button', { name: 'Check again' }))
    await screen.findByText('The chosen printer is no longer paired with this phone.')
  })
})

describe('starting again', () => {
  async function open(user: ReturnType<typeof userEvent.setup>, session: Session, which: RegExp) {
    show(session)
    await user.click(screen.getByRole('button', { name: /^Starting again/ }))
    await user.click(await screen.findByRole('button', { name: which }))
  }

  it('clears the trial data into a new data file, after a backup, the password and the word', async () => {
    const user = userEvent.setup()
    const { phone, shop, admin, session } = await makeShop()
    const { kurti } = await withTrade(shop, admin)
    await open(user, session, /^Clear the trial data/)
    await screen.findByText('In the app now: 1 bills, 1 products, 1 customers, 0 suppliers, 1 logins.')

    // Without the password, with a wrong one, or without the word: nothing happens.
    await user.click(screen.getByRole('button', { name: 'Back up, then clear the trial data' }))
    expect(screen.getByText('Enter your password.')).toBeTruthy()
    await user.type(screen.getByLabelText('Your password'), OWNER_PASSWORD)
    await user.type(screen.getByLabelText('Type CLEAR to go on'), 'clear')
    await user.click(screen.getByRole('button', { name: 'Back up, then clear the trial data' }))
    expect(screen.getByText('Type CLEAR in capital letters.')).toBeTruthy()
    await user.clear(screen.getByLabelText('Your password'))
    await user.type(screen.getByLabelText('Your password'), 'not-the-password-1')
    await user.clear(screen.getByLabelText('Type CLEAR to go on'))
    await user.type(screen.getByLabelText('Type CLEAR to go on'), 'CLEAR')
    await user.click(screen.getByRole('button', { name: 'Back up, then clear the trial data' }))
    await screen.findByText('Wrong username or password.')
    expect(phone.backups.size).toBe(0)
    expect(databaseName()).toBe(DEFAULT_DATABASE)

    await user.clear(screen.getByLabelText('Your password'))
    await user.type(screen.getByLabelText('Your password'), OWNER_PASSWORD)
    await user.click(screen.getByLabelText('Keep the stock each product has now (otherwise every product starts at zero)'))
    await user.click(screen.getByRole('button', { name: 'Back up, then clear the trial data' }))
    await screen.findByText('The trial data is cleared.', undefined, { timeout: 15000 })

    // A backup was made first, and the app now points at a new file.
    expect(phone.backups.size).toBe(1)
    expect(screen.getByText(new RegExp(`${[...phone.backups.keys()][0].replace(/\./g, '\\.')}`))).toBeTruthy()
    const newName = databaseName()
    expect(newName).toMatch(/^shop-\d+\.db$/)
    await user.click(screen.getByRole('button', { name: 'Start the app again' }))
    expect(phone.reloads).toBe(1)

    // What the app opens next: logins, settings and products with their stock; no bills, no customers.
    const next = await openShop(phone.platform)
    expect(next.databaseName).toBe(newName)
    expect(await next.users.needsSetup()).toBe(false)
    expect((await next.users.signIn('sneha', OWNER_PASSWORD)).role).toBe('Admin')
    expect((await getSettings(next.ctx)).storeName).toBe('Sneha Dresses')
    expect((await listProducts(next.ctx)).map((p) => [p.name, p.stock])).toEqual([['Kurti Blue', 8]])
    expect(await listBills(next.ctx)).toEqual([])
    expect((await next.ctx.db.all('SELECT id FROM customers')).length).toBe(0)
    expect(next.ctx.device.billLetter).toBe(shop.ctx.device.billLetter)

    // Nothing was deleted: the old file still has the bill, the customer and its own note of what was done.
    const old = await openShop(phone.platform, DEFAULT_DATABASE)
    expect((await listBills(old.ctx)).length).toBe(1)
    expect((await old.ctx.db.all('SELECT id FROM customers')).length).toBe(1)
    expect(await stockOf(old.ctx, kurti)).toBe(8)
    expect((await searchActivity(old.ctx, { area: 'shop:' })).map((a) => a.action)).toEqual(['shop:clearTrialData'])
  }, 40000)

  it('does not start without a backup password', async () => {
    const user = userEvent.setup()
    const { phone, shop, session } = await makeShop()
    await open(user, session, /^Clear the trial data/)
    await user.type(await screen.findByLabelText('Your password'), OWNER_PASSWORD)
    await user.type(screen.getByLabelText('Type CLEAR to go on'), 'CLEAR')
    await user.click(screen.getByRole('button', { name: 'Back up, then clear the trial data' }))
    await screen.findByText('Set the backup password first. A backup cannot be made without it.')
    expect(databaseName()).toBe(DEFAULT_DATABASE)
    expect(phone.reloads).toBe(0)
    expect((await getSettings(shop.ctx)).storeName).toBe('Sneha Dresses')
  }, 20000)

  it('resets to a new application after handing the backup out', async () => {
    const user = userEvent.setup()
    const { phone, shop, admin, session } = await makeShop()
    await withTrade(shop, admin)
    await open(user, session, /^Reset to a new application/)
    await user.type(await screen.findByLabelText('Your password'), OWNER_PASSWORD)
    await user.type(screen.getByLabelText('Type RESET to go on'), 'RESET')
    await user.click(screen.getByRole('button', { name: 'Send the backup, then reset' }))
    await screen.findByText('The app is now empty, as on a new phone.', undefined, { timeout: 15000 })
    // The backup went to the share screen before anything else.
    expect(phone.backups.size).toBe(1)
    expect(phone.shared.map((s) => s.uri)).toEqual([`backup:${[...phone.backups.keys()][0]}`])
    await user.click(screen.getByRole('button', { name: 'Start the app again' }))
    expect(phone.reloads).toBe(1)

    const next = await openShop(phone.platform)
    expect(next.databaseName).not.toBe(DEFAULT_DATABASE)
    expect(await next.users.needsSetup()).toBe(true)
    expect((await getSettings(next.ctx)).storeName).toBe('')
    expect(await listProducts(next.ctx)).toEqual([])

    const old = await openShop(phone.platform, DEFAULT_DATABASE)
    expect((await listBills(old.ctx)).length).toBe(1)
    expect((await old.users.signIn('sneha', OWNER_PASSWORD)).fullName).toBe('Sneha')
    expect((await searchActivity(old.ctx, { area: 'shop:' })).map((a) => a.action)).toEqual(['shop:reset'])
  }, 40000)
})

describe('the user guide', () => {
  const root = join(__dirname, '..', 'src')
  const onScreens = new Set(sourceFiles(root).filter((file) => !/[\\/]manual[\\/]/.test(file)).flatMap((file) => phrasesIn(readFileSync(file, 'utf8'))))

  it('names only buttons and labels that are really on a screen', () => {
    const wrong: string[] = []
    for (const lang of ['en', 'ml'] as const) {
      for (const page of MANUAL[lang]) for (const text of [...page.steps, ...(page.notes ?? [])]) for (const name of namesIn(text)) if (!onScreens.has(name)) wrong.push(`${lang}/${page.id}: ${name}`)
    }
    expect(wrong).toEqual([])
  })

  it('has the same pages, steps and names in both languages, and each name in Malayalam', () => {
    expect(MANUAL.ml.map((p) => p.id)).toEqual(MANUAL.en.map((p) => p.id))
    expect(MANUAL.en.map((p) => p.id)).toEqual(['setup', 'bill', 'returns', 'customers', 'purchases', 'stock', 'register', 'expenses', 'reports', 'backup', 'printers', 'staff', 'noprint'])
    for (const [index, page] of MANUAL.en.entries()) {
      const other = MANUAL.ml[index]
      expect(other.steps.length, page.id).toBe(page.steps.length)
      expect((other.notes ?? []).length, page.id).toBe((page.notes ?? []).length)
      page.steps.forEach((step, at) => expect(namesIn(other.steps[at]).sort(), `${page.id} step ${at + 1}`).toEqual(namesIn(step).sort()))
      ;(page.notes ?? []).forEach((note, at) => expect(namesIn((other.notes ?? [])[at]).sort(), `${page.id} note ${at + 1}`).toEqual(namesIn(note).sort()))
      expect(other.title).toMatch(/[\u0D00-\u0D7F]/)
      for (const text of [...other.steps, ...(other.notes ?? [])]) expect(text).toMatch(/[\u0D00-\u0D7F]/)
    }
    const names = new Set(MANUAL.en.flatMap((p) => [...p.steps, ...(p.notes ?? [])].flatMap(namesIn)))
    expect([...names].filter((name) => !['UPI', 'OK'].includes(name) && !inMalayalam(name))).toEqual([])
  })

  it('is searched and read in English', async () => {
    const user = userEvent.setup()
    render(<LangProvider><Manual onBack={() => undefined} /></LangProvider>)
    expect(screen.getAllByRole('button').length).toBeGreaterThanOrEqual(13)
    await user.type(screen.getByLabelText('Search the guide'), 'recovery code')
    expect(screen.getAllByRole('button', { name: /›/ }).map((b) => b.textContent)).toEqual(['Setting up a new shop›'])
    await user.clear(screen.getByLabelText('Search the guide'))
    await user.type(screen.getByLabelText('Search the guide'), 'does not print')
    await user.click(screen.getByRole('button', { name: /When the printer does not print/ }))
    expect(screen.getByText('Waiting to print').tagName).toBe('STRONG')
    expect(screen.getByText('Good to know')).toBeTruthy()
    expect(searchManual(MANUAL.en, 'zzzz', (name) => name)).toEqual([])
  })

  it('shows the Malayalam pages with the buttons as the Malayalam screens name them', async () => {
    localStorage.setItem(LANG_KEY, 'ml')
    const user = userEvent.setup()
    render(<LangProvider><Manual onBack={() => undefined} /></LangProvider>)
    await user.click(screen.getByRole('button', { name: /ബിൽ ഉണ്ടാക്കൽ/ }))
    expect(screen.getByText(APP_ML['Save the bill']).tagName).toBe('STRONG')
    expect(screen.queryByText('Save the bill')).toBeNull()
    // Searching by a button's Malayalam name finds the page.
    expect(searchManual(MANUAL.ml, APP_ML['Save the bill'], (name) => APP_ML[name] ?? translate('ml', name)).map((p) => p.id)).toContain('bill')
  })
})

describe('Malayalam for phrases the screens build', () => {
  it('has every setting name, place, health line and problem', () => {
    const printers: PrinterFacts = { status: { supported: true, enabled: true, permission: 'granted' }, paired: [{ name: 'KP307', address: '00:11' }] }
    const base: ShopHealth = {
      at: '', totalsWrong: 0, fileOk: true, backupPasswordSet: true, lastBackupAt: 'x', lastBackupError: null, lastSentOffPhoneAt: 'x', daysSinceSent: 1, backupOverdue: false, receiptPrinter: '00:11', labelPrinter: '00:11',
      printsWaiting: 1, registerOpenedAt: 'x', registerTooLong: false, missingDetails: [], gstNumber: 'x', gstNumberWrong: false,
    }
    const cases: Array<[Partial<ShopHealth>, PrinterFacts?]> = [
      [{}], [{ fileOk: false }], [{ fileOk: null }], [{ totalsWrong: 1 }], [{ backupPasswordSet: false }], [{ lastBackupError: 'x' }], [{ lastBackupAt: null }], [{ lastSentOffPhoneAt: null }], [{ backupOverdue: true }],
      [{ receiptPrinter: '', labelPrinter: '' }], [{ receiptPrinter: '9', labelPrinter: '9' }], [{ registerOpenedAt: null }], [{ registerTooLong: true }], [{ missingDetails: ['storeName'] }], [{ missingDetails: ['phone'] }],
      [{ gstNumberWrong: true }], [{ gstNumber: '' }],
      [{}, { ...printers, status: { supported: false, enabled: false, permission: 'denied' } }], [{}, { ...printers, status: { supported: true, enabled: false, permission: 'granted' } }],
      [{}, { ...printers, status: { supported: true, enabled: true, permission: 'prompt' } }],
    ]
    const phrases = new Set<string>([...Object.values(SETTING_LABELS), ...SETTING_INDEX.flatMap((e) => [e.label, e.where ?? ''])])
    for (const [change, facts] of cases) for (const line of healthLines({ ...base, ...change }, facts ?? printers)) for (const text of [line.title, line.detail, line.fix ?? '']) phrases.add(text)
    const wrongValues = {
      storeName: '', address: 'x'.repeat(400), phone: 'abc', gstNumber: '32ABC', upiId: 'x', invoicePrefix: 'TOOLONG', defaultGstRate: 7, lowStockDefault: -1, discountApprovalPercent: 200, closeReminderTime: '9pm',
      autoLockMinutes: 0.5, scalePrefix: '123', scaleCodeLength: 9, scaleValueKind: 'x', updateRepository: 'x', roundOff: 'x', nothing: 1,
    }
    const problems = settingProblems(wrongValues, DEFAULT_SETTINGS)
    expect(problems.length).toBe(Object.keys(wrongValues).length)
    for (const problem of problems) phrases.add(problem.problem)
    for (const word of ['English only', 'English and Malayalam', 'English name', 'Malayalam name when there is one', 'Weight', 'Price', 'Products', 'Home', 'Done']) phrases.add(word)
    expect([...phrases].filter((phrase) => phrase !== '' && !inMalayalam(phrase)).sort()).toEqual([])
  })
})

describe('the home screen', () => {
  it('shows the day, what needs attention and where to go', async () => {
    const user = userEvent.setup()
    const { shop, admin, session, went } = await makeShop()
    await withTrade(shop, admin)
    render(<LangProvider><Home session={session} onLock={() => undefined} /></LangProvider>)
    await screen.findByRole('button', { name: 'New bill' })
    expect(screen.getByText('Sneha Dresses')).toBeTruthy()
    expect(within(screen.getByRole('button', { name: /^Sales today/ })).getByText('₹900')).toBeTruthy()
    expect(within(screen.getByRole('button', { name: /^Cash in drawer/ })).getByText('The day is not open')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Returns today/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^The shop owes/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Low or out/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Expiring within 30 days/ })).toBeTruthy()
    // One card, two views: the week as bars, or today's best sellers.
    expect(screen.getByRole('button', { name: 'Last 7 days' }).getAttribute('aria-pressed')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Best sellers today' }))
    expect(screen.getByText('Kurti Blue × 2')).toBeTruthy()

    // What needs attention, most serious first, each a button.
    // Only the most serious one shows until the rest are asked for.
    expect(within(screen.getByLabelText('Needs attention')).getAllByRole('button')[0].textContent).toMatch(/^No backup has left this phone yet/)
    await user.click(within(screen.getByLabelText('Needs attention')).getByRole('button', { name: /more to look at$/ }))
    const attention = within(screen.getByLabelText('Needs attention')).getAllByRole('button').map((b) => b.textContent)
    expect(attention[0]).toMatch(/^No backup has left this phone yet/)
    expect(attention).toContain('The register day is not open. Open it in More › Cash register.')
    expect(attention.some((text) => /^Setting up the shop: 3 of 5 done/.test(text ?? ''))).toBe(true)
    await user.click(within(screen.getByLabelText('Needs attention')).getAllByRole('button')[0])
    await user.click(screen.getByRole('button', { name: /^Customers owe/ }))
    await user.click(screen.getByRole('button', { name: /^Sales today/ }))
    expect(went).toEqual(['more', 'customers', 'bills'])

    await openCashDay(shop.ctx, admin, { openingCash: 500 })
    await waitFor(async () => expect((await shopHealth(shop.ctx)).registerOpenedAt).not.toBeNull())
  })

  it('keeps money figures from a Cashier without the permission', async () => {
    const { shop, admin, session } = await makeShop()
    await withTrade(shop, admin)
    const id = await shop.users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
    const cashier = (await shop.users.listUsers()).find((u) => u.id === id) as SignedInUser
    render(<LangProvider><Home session={{ ...session, user: cashier, actor: { id, name: 'Anu' } }} onLock={() => undefined} /></LangProvider>)
    await screen.findByRole('button', { name: 'New bill' })
    expect(screen.queryByText('Last 7 days')).toBeNull()
    expect(screen.queryByText('Best sellers today')).toBeNull()
    expect(screen.queryByRole('button', { name: /^The shop owes/ })).toBeNull()
    expect(screen.queryByText(/^Setting up the shop/)).toBeNull()
  })
})
