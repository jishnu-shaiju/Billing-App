import { describe, expect, it } from 'vitest'
import {
  addExpense, bestSellers, cancelBill, createCategory, createCustomer, createProduct, createSalesReturn, customerTotals, daySummary, expenseTotals, localDay, openCashDay, openCashDaySummary, returnTotals, salesTotals, saveBill,
  saveSettings, shopContext, stockTableTotals, Users,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

const DAY = 86_400_000

async function shop() {
  // Three in the afternoon on the phone's own clock, whatever its time zone.
  let clock = new Date(2026, 11, 28, 15, 0, 0).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const first = await new Users(ctx).createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(ctx, admin, { roundOff: false, lowStockDefault: 5 })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const saree = await createProduct(ctx, admin, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const ribbon = await createProduct(ctx, admin, { name: 'Ribbon', categoryId: dresses, sellingPrice: 10, purchasePrice: 4, unit: 'Mtr', openingStock: 50, barcode: 'R1' })
  const shawl = await createProduct(ctx, admin, { name: 'Shawl', categoryId: dresses, sellingPrice: 300, purchasePrice: 200, openingStock: 1, barcode: 'W1' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '9847012345', creditLimit: 5000 })
  return { ctx, admin, kurti, saree, ribbon, shawl, latha, wait: (ms: number) => { clock += ms } }
}

describe('the summary of a day', () => {
  it('is empty and harmless for a day with no trade and no open register', async () => {
    const s = await shop()
    const summary = await daySummary(s.ctx)
    expect(summary).toMatchObject({ day: '2026-12-28', expenses: 0, drawer: null, customersOwe: { amount: 0, customers: 0 }, stock: { low: 2, out: 0 }, top: [] })
    expect(summary.sales).toMatchObject({ bills: 0, total: 0, credit: 0 })
    expect(summary.returns).toMatchObject({ count: 0, value: 0 })
  })

  it('carries the same figures as the functions the screens use', async () => {
    const s = await shop()
    await openCashDay(s.ctx, s.admin, { openingCash: 1000 })
    const first = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }, { productId: s.ribbon, quantity: 5, unitPrice: 10 }], paymentMethod: 'cash', amountReceived: 950 })
    await saveBill(s.ctx, s.admin, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'credit', customerId: s.latha })
    await saveBill(s.ctx, s.admin, { lines: [{ productId: s.shawl, quantity: 1, unitPrice: 300 }], paymentMethod: 'upi' })
    const wrong = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'card' })
    await cancelBill(s.ctx, s.admin, wrong.id, 'Wrong size')
    await createSalesReturn(s.ctx, s.admin, { invoiceId: first.id, lines: [{ invoiceItemId: first.lines[1].id, quantity: 2 }], refundMethod: 'cash', reason: 'Too long' })
    await addExpense(s.ctx, s.admin, { category: 'Tea', amount: 60, paidFrom: 'drawer' })

    const day = localDay(s.ctx.now())
    const summary = await daySummary(s.ctx)
    expect(summary.day).toBe(day)
    expect(summary.sales).toEqual(await salesTotals(s.ctx, day, day))
    // Money by method is what salesTotals says: the 20 handed back in cash is already taken off the cash.
    expect(summary.sales).toMatchObject({ bills: 3, total: 2450, credit: 1200, cancelled: 1, byMethod: { cash: 930, upi: 300 } })
    expect(summary.returns).toEqual(await returnTotals(s.ctx, day, day))
    expect(summary.returns).toMatchObject({ count: 1, value: 20 })
    expect(summary.expenses).toBe((await expenseTotals(s.ctx, day, day)).total)
    expect(summary.expenses).toBe(60)
    const drawer = await openCashDaySummary(s.ctx)
    expect(summary.drawer).toEqual({ openedAt: drawer!.session.openedAt, expectedCash: drawer!.expectedCash })
    // 1000 to open, 950 cash sale, 20 handed back, 60 for tea.
    expect(summary.drawer!.expectedCash).toBe(1870)
    const owed = await customerTotals(s.ctx)
    expect(summary.customersOwe).toEqual({ amount: owed.owed, customers: owed.owing })
    expect(summary.customersOwe).toEqual({ amount: 1200, customers: 1 })
    const stock = await stockTableTotals(s.ctx)
    expect(summary.stock).toEqual({ low: stock.low, out: stock.out })
    expect(summary.stock).toEqual({ low: 1, out: 1 })
    expect(summary.top).toEqual(await bestSellers(s.ctx, day, day, 3))
    expect(summary.top.map((item) => [item.name, item.total])).toEqual([['Saree', 1200], ['Kurti', 900], ['Shawl', 300]])
  })

  it('looks at one day only when a day is named', async () => {
    const s = await shop()
    await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    s.wait(DAY)
    await saveBill(s.ctx, s.admin, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'upi' })
    expect((await daySummary(s.ctx)).sales).toMatchObject({ bills: 1, total: 1200 })
    const before = await daySummary(s.ctx, '2026-12-28')
    expect(before.sales).toMatchObject({ bills: 1, total: 450 })
    expect(before.top.map((item) => item.name)).toEqual(['Kurti'])
  })
})
