import { describe, expect, it } from 'vitest'
import {
  addPromise, closeCashDay, createCategory, createCustomer, createProduct, createSupplier, openCashDay, remindersDue, saveBill, savePurchase, saveSettings, shopContext, Users,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

const HOUR = 3_600_000

/** A shop whose clock starts at an hour of 29 December 2026 on the phone's own clock. */
async function shop(hour = 15) {
  let clock = new Date(2026, 11, 29, hour, 0, 0).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const first = await new Users(ctx).createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(ctx, admin, { roundOff: false, closeReminderTime: '21:30' })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '9847012345', creditLimit: 5000 })
  return { ctx, admin, dresses, kurti, latha, wait: (ms: number) => { clock += ms }, at: (h: number, m = 0) => new Date(2026, 11, 29, h, m, 0, 0).toISOString() }
}
const kinds = async (ctx: Ctx, input?: Parameters<typeof remindersDue>[1]) => (await remindersDue(ctx, input)).map((r) => r.kind)

describe('what deserves a reminder', () => {
  it('is nothing in a shop where all is well', async () => {
    const s = await shop()
    expect(await remindersDue(s.ctx)).toEqual([])
    expect(await remindersDue(s.ctx, { backup: { hasPassword: true, remind: false, daysSinceSent: 2 }, alterations: { dueToday: 0, late: 0 } })).toEqual([])
  })

  it('asks for a backup when none has left the phone for too long, as the app layer says', async () => {
    const s = await shop()
    expect(await remindersDue(s.ctx, { backup: { hasPassword: true, remind: true, daysSinceSent: 9 } })).toEqual([
      { id: 'backup', kind: 'backup', title: 'Send a backup', titleVars: {}, body: 'No backup has left this phone for {days} days.', bodyVars: { days: 9 }, at: null },
    ])
    expect((await remindersDue(s.ctx, { backup: { hasPassword: true, remind: true, daysSinceSent: null } }))[0]).toMatchObject({ id: 'backup', body: 'No backup has left this phone yet. If the phone is lost, the shop’s data is lost.', at: null })
    // No backup password yet: there is nothing to send; Home says so to the owner.
    expect(await kinds(s.ctx, { backup: { hasPassword: false, remind: true, daysSinceSent: null } })).toEqual([])
  })

  it('reminds to close the register day: at the shop’s reminder time while it is early, at once when it is past', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.admin, { openingCash: 500 })
    expect(await remindersDue(s.ctx)).toEqual([
      { id: 'close-day', kind: 'closeDay', title: 'Close the day', titleVars: {}, body: 'The register day is still open. Count the cash and close it.', bodyVars: {}, at: s.at(21, 30) },
    ])
    s.wait(7 * HOUR)
    expect(await remindersDue(s.ctx)).toMatchObject([{ id: 'close-day', at: null }])
    // Left open overnight: due from the first minute of the next day.
    s.wait(10 * HOUR)
    expect(await remindersDue(s.ctx)).toMatchObject([{ id: 'close-day', at: null }])
    await closeCashDay(s.ctx, s.admin, { countedCash: 500 })
    expect(await remindersDue(s.ctx)).toEqual([])
  })

  it('counts the customers to follow up today, for ten in the morning', async () => {
    const early = await shop(8)
    const other = await createCustomer(early.ctx, early.admin, { name: 'Bindu', phone: '9847000001', creditLimit: 5000 })
    await saveBill(early.ctx, early.admin, { lines: [{ productId: early.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: early.latha })
    await saveBill(early.ctx, early.admin, { lines: [{ productId: early.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: other })
    expect(await remindersDue(early.ctx)).toEqual([])
    await addPromise(early.ctx, early.admin, early.latha, { amount: 450, promiseDate: '2026-12-29' })
    await addPromise(early.ctx, early.admin, other, { promiseDate: '2027-01-05' })
    expect(await remindersDue(early.ctx)).toEqual([
      { id: 'follow-up', kind: 'followUp', title: 'Money to collect', titleVars: {}, body: '{count} customers to follow up today.', bodyVars: { count: 1 }, at: early.at(10) },
    ])
    // After ten it is simply due.
    early.wait(3 * HOUR)
    expect(await remindersDue(early.ctx)).toMatchObject([{ id: 'follow-up', bodyVars: { count: 1 }, at: null }])
    // A promise whose day passed unpaid still needs a call; one for next week is added when its day comes.
    early.wait(7 * 24 * HOUR)
    expect(await remindersDue(early.ctx)).toMatchObject([{ id: 'follow-up', bodyVars: { count: 2 } }])
  })

  it('tells how many products have run out', async () => {
    const s = await shop()
    await createProduct(s.ctx, s.admin, { name: 'Shawl', categoryId: s.dresses, sellingPrice: 300, openingStock: 1, barcode: 'W1' })
    await createProduct(s.ctx, s.admin, { name: 'Stitching', categoryId: s.dresses, sellingPrice: 150, trackStock: false, barcode: 'T1' })
    expect(await remindersDue(s.ctx)).toEqual([])
    const shawl = (await s.ctx.db.get<{ id: string }>("SELECT id FROM products WHERE name = 'Shawl'"))!.id
    await saveBill(s.ctx, s.admin, { lines: [{ productId: shawl, quantity: 1, unitPrice: 300 }], paymentMethod: 'cash' })
    expect(await remindersDue(s.ctx)).toEqual([
      { id: 'out-of-stock', kind: 'outOfStock', title: 'Out of stock', titleVars: {}, body: '{count} products have run out of stock.', bodyVars: { count: 1 }, at: null },
    ])
  })

  it('tells of batches near or past their expiry date', async () => {
    const s = await shop()
    const supplier = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles' })
    await savePurchase(s.ctx, s.admin, { supplierId: supplier, lines: [{ productId: s.kurti, quantity: 5, cost: 300, batchNo: 'B1', expiryDate: '2027-01-10' }] })
    expect(await remindersDue(s.ctx)).toEqual([
      { id: 'expiry', kind: 'expiry', title: 'Expiry dates', titleVars: {}, body: '{count} batches expire within {days} days.', bodyVars: { count: 1, days: 30 }, at: null },
    ])
    s.wait(20 * 24 * HOUR)
    expect(await remindersDue(s.ctx)).toMatchObject([{ id: 'expiry', body: '{expired} batches are past their expiry date and {soon} more expire within {days} days.', bodyVars: { expired: 1, soon: 0, days: 30 } }])
  })

  it('tells of alteration orders due or late when the app passes their counts', async () => {
    const s = await shop()
    expect(await remindersDue(s.ctx, { alterations: { dueToday: 2, late: 1 } })).toEqual([
      { id: 'alterations', kind: 'alterations', title: 'Alteration orders', titleVars: {}, body: '{today} alteration orders are due today and {late} are late.', bodyVars: { today: 2, late: 1 }, at: null },
    ])
  })

  it('lists everything that is due together, each with its own id', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.admin, { openingCash: 500 })
    await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 10, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    await addPromise(s.ctx, s.admin, s.latha, { promiseDate: '2026-12-29' })
    const all = await remindersDue(s.ctx, { backup: { hasPassword: true, remind: true, daysSinceSent: 12 }, alterations: { dueToday: 1, late: 0 } })
    expect(all.map((r) => r.id)).toEqual(['backup', 'close-day', 'follow-up', 'out-of-stock', 'alterations'])
    expect(new Set(all.map((r) => r.id)).size).toBe(all.length)
  })
})
