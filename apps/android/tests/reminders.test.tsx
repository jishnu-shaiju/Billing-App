import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@shop/core/i18n'
import {
  addExpense, addPromise, closeCashDay, createCategory, createCustomer, createProduct, daySummary, getSettings, logBackup, openCashDay, remindersDue, saveBill, saveSettings, setBackupPassword,
  type Actor, type SignedInUser,
} from '@shop/data'
import { daySummaryText, shareDaySummary } from '../src/flows/daySummary'
import { NOTICE_IDS, refreshReminders, remindersOn, setRemindersOn } from '../src/flows/reminders'
import { LangProvider } from '../src/lang'
import { APP_ML } from '../src/ml'
import { REMINDERS_ML } from '../src/ml/reminders'
import { openShop, type Shop } from '../src/platform/boot'
import { CashRegister } from '../src/screens/CashRegister'
import type { Session } from '../src/screens/Main'
import { fakePhone } from './fakePlatform'

const QUICK = { cost: { N: 2 ** 10, r: 8, p: 1 } }
const en = (text: string, vars?: Record<string, string | number>) => translate('en', text, vars)
const ml = (text: string, vars?: Record<string, string | number>) => (APP_ML[text] ? translate('en', APP_ML[text], vars) : translate('ml', text, vars))
/** The phone's clock: an hour and minute of 29 December 2026. Only the date is faked; waiting still works. */
const clock = (hours: number, minutes = 0, day = 29) => vi.setSystemTime(new Date(2026, 11, day, hours, minutes, 0, 0))
const at = (hours: number, minutes = 0, day = 29) => new Date(2026, 11, day, hours, minutes, 0, 0)

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); clock(15) })
afterEach(() => { vi.useRealTimers() })

async function makeShop() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, admin, { storeName: 'Sneha Collections', roundOff: false, closeReminderTime: '21:30' })
  const dresses = await createCategory(shop.ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const latha = await createCustomer(shop.ctx, admin, { name: 'Latha', phone: '9847012345', creditLimit: 5000 })
  const cashierId = await shop.users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const cashier = (await shop.users.listUsers()).find((u) => u.id === cashierId) as SignedInUser
  return { phone, shop, admin, adminUser: first.user as SignedInUser, cashier, kurti, latha }
}
const sessionOf = (shop: Shop, user: SignedInUser): Session => ({ shop, user, actor: { id: user.id, name: user.fullName }, go: () => undefined })

/** A shop with a backup that never left the phone, an open register day, and a customer who promised to pay today. */
async function busyShop() {
  const s = await makeShop()
  await setBackupPassword(s.shop.ctx, 'backup-pass-99', QUICK)
  await openCashDay(s.shop.ctx, s.admin, { openingCash: 500 })
  await saveBill(s.shop.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
  await addPromise(s.shop.ctx, s.admin, s.latha, { amount: 450, promiseDate: '2026-12-29' })
  return s
}

describe('reminders on the phone', () => {
  it('are off until turned on, and stay off when Android says no', async () => {
    const s = await busyShop()
    expect(remindersOn()).toBe(false)
    expect(await refreshReminders(s.shop, en, 'en')).toEqual([])
    expect(s.phone.notices).toEqual([])

    s.phone.notifyAllowed = 'never'
    expect(await setRemindersOn(s.shop, true)).toBe(false)
    expect(remindersOn()).toBe(false)

    s.phone.notifyAllowed = 'ask'
    expect(await setRemindersOn(s.shop, true)).toBe(true)
    expect(remindersOn()).toBe(true)
  })

  it('sets a reminder for the overdue backup, the open day and the customer to call', async () => {
    const s = await busyShop()
    await setRemindersOn(s.shop, true)
    const set = await refreshReminders(s.shop, en, 'en')
    expect(s.phone.notices).toEqual(set)
    expect(set).toEqual([
      // True now: told in a minute.
      { id: NOTICE_IDS.backup, title: 'Send a backup', body: 'No backup has left this phone yet. If the phone is lost, the shop’s data is lost.', at: at(15, 1) },
      // The day is open: told at the shop's closing reminder time.
      { id: NOTICE_IDS.closeDay, title: 'Close the day', body: 'The register day is still open. Count the cash and close it.', at: at(21, 30) },
      // Ten o'clock has passed: told in a minute.
      { id: NOTICE_IDS.followUp, title: 'Money to collect', body: '1 customers to follow up today.', at: at(15, 1) },
    ])
    expect(new Set(set.map((notice) => notice.id)).size).toBe(3)
  })

  it('does not tell the same thing twice in a day, and keeps the time of one still waiting', async () => {
    const s = await busyShop()
    await setRemindersOn(s.shop, true)
    await refreshReminders(s.shop, en, 'en')
    // Back in the app half a minute later: the same three, at the same times, not three more.
    vi.setSystemTime(new Date(at(15).getTime() + 30_000))
    expect((await refreshReminders(s.shop, en, 'en')).map((n) => [n.id, n.at])).toEqual([[NOTICE_IDS.backup, at(15, 1)], [NOTICE_IDS.closeDay, at(21, 30)], [NOTICE_IDS.followUp, at(15, 1)]])
    expect(s.phone.notices).toHaveLength(3)
    // An hour later the two were shown: only the closing reminder still waits.
    clock(16)
    expect((await refreshReminders(s.shop, en, 'en')).map((n) => n.id)).toEqual([NOTICE_IDS.closeDay])
    expect(s.phone.notices.map((n) => n.id)).toEqual([NOTICE_IDS.closeDay])
  })

  it('takes a reminder back when the matter is done, and tells again the next day', async () => {
    const s = await busyShop()
    await setRemindersOn(s.shop, true)
    await refreshReminders(s.shop, en, 'en')
    clock(20)
    await closeCashDay(s.shop.ctx, s.admin, { countedCash: 500 })
    await logBackup(s.shop.ctx, { action: 'sent', kind: 'manual', fileName: 'shop-backup.posbackup', userName: 'Sneha' })
    expect(await refreshReminders(s.shop, en, 'en')).toEqual([])
    expect(s.phone.notices).toEqual([])

    // Next morning at eight: the promise was missed, so the customer is to be called at ten.
    clock(8, 0, 30)
    expect(await refreshReminders(s.shop, en, 'en')).toEqual([{ id: NOTICE_IDS.followUp, title: 'Money to collect', body: '1 customers to follow up today.', at: at(10, 0, 30) }])
  })

  it('keeps what is true at night for the morning', async () => {
    const s = await busyShop()
    await setRemindersOn(s.shop, true)
    clock(22, 15)
    const set = await refreshReminders(s.shop, en, 'en')
    // The day is past its closing time and still open; the backup is overdue; the customer was not called.
    expect(set.map((n) => [n.id, n.at])).toEqual([[NOTICE_IDS.backup, at(9, 30, 30)], [NOTICE_IDS.closeDay, at(9, 30, 30)], [NOTICE_IDS.followUp, at(9, 30, 30)]])
    // Opened again before the morning: still once each, at the same time (the call to customers at its own hour, ten).
    clock(7, 0, 30)
    expect((await refreshReminders(s.shop, en, 'en')).map((n) => [n.id, n.at])).toEqual([[NOTICE_IDS.backup, at(9, 30, 30)], [NOTICE_IDS.closeDay, at(9, 30, 30)], [NOTICE_IDS.followUp, at(10, 0, 30)]])
    expect(s.phone.notices).toHaveLength(3)
    clock(11, 0, 30)
    expect(await refreshReminders(s.shop, en, 'en')).toEqual([])
  })

  it('speaks Malayalam when the screens do, passes on alteration orders, and stops when turned off', async () => {
    const s = await makeShop()
    await setRemindersOn(s.shop, true)
    const set = await refreshReminders(s.shop, ml, 'ml', { alterations: { dueToday: 2, late: 1 } })
    expect(set).toEqual([{ id: NOTICE_IDS.alterations, title: 'ആൾട്ടറേഷൻ ഓർഡറുകൾ', body: 'ഇന്ന് കൊടുക്കേണ്ട ആൾട്ടറേഷൻ ഓർഡറുകൾ 2; വൈകിയവ 1.', at: at(15, 1) }])
    expect(await setRemindersOn(s.shop, false)).toBe(false)
    expect(s.phone.notices).toEqual([])
    expect(await refreshReminders(s.shop, ml, 'ml', { alterations: { dueToday: 2, late: 1 } })).toEqual([])
  })

  it('has Malayalam for every sentence a reminder can say', async () => {
    const s = await busyShop()
    const all = [
      ...(await remindersDue(s.shop.ctx, { backup: { hasPassword: true, remind: true, daysSinceSent: null }, alterations: { dueToday: 1, late: 1 } })),
      ...(await remindersDue(s.shop.ctx, { backup: { hasPassword: true, remind: true, daysSinceSent: 9 } })),
    ]
    expect(all.length).toBeGreaterThan(5)
    for (const reminder of all) for (const text of [reminder.title, reminder.body]) expect(ml(text, { count: 1, days: 1, expired: 1, soon: 1, today: 1, late: 1 }), text).not.toBe(en(text, { count: 1, days: 1, expired: 1, soon: 1, today: 1, late: 1 }))
    for (const text of ['{count} products have run out of stock.', '{count} batches expire within {days} days.', '{expired} batches are past their expiry date and {soon} more expire within {days} days.']) expect(REMINDERS_ML[text]).toBeTruthy()
  })
})

describe('the day’s summary as a message', () => {
  async function tradedShop() {
    const s = await makeShop()
    await openCashDay(s.shop.ctx, s.admin, { openingCash: 1000 })
    await saveBill(s.shop.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash', amountReceived: 900 })
    await saveBill(s.shop.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    await addExpense(s.shop.ctx, s.admin, { category: 'Tea', amount: 60, paidFrom: 'drawer' })
    return s
  }

  it('says the day in plain lines, in the screen language', async () => {
    const s = await tradedShop()
    const summary = await daySummary(s.shop.ctx)
    const settings = await getSettings(s.shop.ctx)
    expect(daySummaryText(summary, settings, en)).toBe([
      'Sneha Collections',
      'Summary of 29/12/2026',
      '',
      'Bills: 2',
      'Sales: ₹1,350',
      'Cash: ₹900 · UPI: ₹0 · Card: ₹0 · Credit: ₹450',
      'Returns: ₹0 (0)',
      'Expenses: ₹60',
      'Cash that should be in the drawer: ₹1,840',
      'Customers owe in total: ₹450 (1 customers)',
      'Low stock: 0 · Out of stock: 0',
      '',
      'Sold most:',
      '1. Kurti × 3 — ₹1,350',
    ].join('\n'))
    // Staff who may not see the drawer before the count do not get that line.
    expect(daySummaryText(summary, settings, en, { showDrawer: false })).not.toContain('drawer')
    const inMalayalam = daySummaryText(summary, settings, ml)
    expect(inMalayalam).toContain('ബില്ലുകൾ: 2')
    expect(inMalayalam).toContain('ഡ്രോയറിൽ ഉണ്ടാകേണ്ട പണം: ₹1,840')
    expect(inMalayalam).not.toMatch(/Bills|Sales|Returns|Expenses|Customers/)
  })

  it('goes to the share sheet from the cash register page, for those who may see reports', async () => {
    const user = userEvent.setup()
    const s = await tradedShop()
    const { unmount } = render(<LangProvider><CashRegister session={sessionOf(s.shop, s.adminUser)} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Share today’s summary' }))
    await waitFor(() => expect(s.phone.shared).toHaveLength(1))
    expect(s.phone.shared[0].title).toBe('Summary of 29/12/2026')
    expect(s.phone.shared[0].text).toContain('Sales: ₹1,350')
    expect(s.phone.shared[0].text).toContain('Cash that should be in the drawer: ₹1,840')
    expect(await shareDaySummary(s.shop, en)).toBe(s.phone.shared[0].text)
    unmount()

    // A cashier does not see reports: no button.
    render(<LangProvider><CashRegister session={sessionOf(s.shop, s.cashier)} onBack={() => undefined} /></LangProvider>)
    await screen.findByText('The day so far')
    expect(screen.queryByRole('button', { name: 'Share today’s summary' })).toBeNull()
  })
})

describe('speaking instead of typing', () => {
  it('gives what the phone heard, and nothing when the window was closed', async () => {
    const { phone } = await makeShop()
    phone.speechNext.push('kurti blue')
    expect(await phone.platform.speech.available()).toBe(true)
    expect(await phone.platform.speech.listen('ml', 'Say the product name')).toBe('kurti blue')
    expect(await phone.platform.speech.listen('en', 'Say the product name')).toBe('')
    expect(phone.speechAsked).toEqual([{ lang: 'ml', prompt: 'Say the product name' }, { lang: 'en', prompt: 'Say the product name' }])
  })
})
