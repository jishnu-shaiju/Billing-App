import { describe, expect, it } from 'vitest'
import { cancelBill, createCategory, createCustomer, createProduct, customerPoints, issueVouchers, openCashDay, openCashDaySummary, saveCreditRules, createSalesReturn, getBill, getReturn, returnsOfBill, saveBill, saveSettings, shopContext, stockOf, Users, type Actor, type Ctx } from '../src/index'
import { freshDatabase } from './helpers'

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const first = await new Users(ctx).createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(ctx, admin, { roundOff: false })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const saree = await createProduct(ctx, admin, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1' })
  return { ctx, admin, kurti, saree }
}

describe('an exchange through saving a bill', () => {
  it('pays for the new bill with the old item first; the customer pays the rest', async () => {
    const s = await shop()
    const old = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    const bill = await saveBill(s.ctx, s.admin, {
      lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash', amountReceived: 1000,
      exchange: { invoiceId: old.id, lines: [{ invoiceItemId: old.lines[0].id, quantity: 1 }], reason: 'Wanted a saree' },
    })
    expect(bill).toMatchObject({ total: 1200, received: 1200, credit: 0, status: 'paid', change: 250 })
    expect(bill.payments.map((p) => [p.method, p.amount, p.reference])).toEqual([['cash', 750, null], ['exchange', 450, 'CN-A-2627-00001']])
    expect((await getBill(s.ctx, bill.id))!.payments).toHaveLength(2)
    expect(await stockOf(s.ctx, s.kurti)).toBe(10)
    expect(await stockOf(s.ctx, s.saree)).toBe(2)
  })

  it('hands back what the new bill does not use up', async () => {
    const s = await shop()
    const old = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'upi' })
    const exchange = { invoiceId: old.id, lines: [{ invoiceItemId: old.lines[0].id, quantity: 1 }] }
    await expect(saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash', exchange })).rejects.toThrow('Choose how the money goes back.')
    // The refused save left nothing behind.
    expect(await stockOf(s.ctx, s.saree)).toBe(2)
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash', exchange: { ...exchange, refundMethod: 'cash' } })
    expect(bill).toMatchObject({ total: 450, received: 450, change: 0, status: 'paid' })
    expect(bill.payments.map((p) => [p.method, p.amount])).toEqual([['exchange', 450]])
    expect(await stockOf(s.ctx, s.saree)).toBe(3)
    // The 750 left over went back in cash: a minus payment row on the old bill, and the credit note says so.
    expect(await s.ctx.db.all('SELECT method, amount_paise FROM invoice_payments WHERE invoice_id = ? AND amount_paise < 0', [old.id])).toEqual([{ method: 'cash', amount_paise: -75000 }])
    expect((await returnsOfBill(s.ctx, old.id))[0]).toMatchObject({ total: 1200, exchange: 450, refund: 750, refundMethod: 'cash' })
  })

  it('refuses a card payment above what is left to pay', async () => {
    const s = await shop()
    const old = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    await expect(saveBill(s.ctx, s.admin, {
      lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'card', amountReceived: 1200,
      exchange: { invoiceId: old.id, lines: [{ invoiceItemId: old.lines[0].id, quantity: 1 }] },
    })).rejects.toThrow('Only cash can give change.')
  })
})

describe('cancelling after a return or an exchange', () => {
  it('is refused, so money and stock never go back twice', async () => {
    const s = await shop()
    const old = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash' })
    const note = await createSalesReturn(s.ctx, s.admin, { invoiceId: old.id, lines: [{ invoiceItemId: old.lines[0].id, quantity: 1 }], refundMethod: 'cash' })
    expect((await getReturn(s.ctx, note.id))!.refund).toBe(450)
    await expect(cancelBill(s.ctx, s.admin, old.id, 'Mistake')).rejects.toThrow('Items of this bill were already returned.')
    const paidByExchange = await saveBill(s.ctx, s.admin, {
      lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash',
      exchange: { invoiceId: old.id, lines: [{ invoiceItemId: old.lines[0].id, quantity: 1 }] },
    })
    await expect(cancelBill(s.ctx, s.admin, paidByExchange.id, 'Mistake')).rejects.toThrow('This bill was paid by an exchange.')
  })
})

describe('the overdue stop rule', () => {
  it('refuses more credit to a customer with a long overdue bill unless a Manager approves', async () => {
    let clock = Date.parse('2026-10-01T10:00:00.000Z')
    const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
    const users = new Users(ctx)
    const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
    const admin: Actor = { id: first.user.id, name: 'Sneha' }
    const cashier: Actor = { id: await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' }), name: 'Anu' }
    const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
    const kurti = await createProduct(ctx, admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, openingStock: 10, barcode: 'K1' })
    const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '9847012345' })
    await saveCreditRules(ctx, admin, { defaultDays: 10, blockDays: 5 })
    const credit = { lines: [{ productId: kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit' as const, customerId: latha }
    await saveBill(ctx, cashier, credit)
    clock += 14 * 86_400_000
    await saveBill(ctx, cashier, credit) // due on day 10; four days late is not yet stopped
    clock += 3 * 86_400_000
    await expect(saveBill(ctx, cashier, credit)).rejects.toThrow('Latha has an old bill that is long overdue. A Manager must approve more credit.')
    expect((await saveBill(ctx, cashier, { ...credit, approvedById: admin.id })).credit).toBe(450)
    // Paying in full is never stopped.
    expect((await saveBill(ctx, cashier, { ...credit, paymentMethod: 'cash' })).credit).toBe(0)
  })
})

describe('gift voucher cash and points on a return', () => {
  it('counts cash taken for a voucher in the drawer, and takes back points earned on what is returned', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { loyaltyEnabled: true, loyaltyEarnPer100: 1 })
    await openCashDay(s.ctx, s.admin, { openingCash: 1000 })
    await issueVouchers(s.ctx, s.admin, { amount: 500, count: 1, paidMethod: 'cash' })
    expect(await openCashDaySummary(s.ctx)).toMatchObject({ voucherSalesCash: 500, expectedCash: 1500 })
    const latha = await createCustomer(s.ctx, s.admin, { name: 'Latha', phone: '9847012345' })
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash', customerId: latha })
    expect(await customerPoints(s.ctx, latha)).toBe(9)
    await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: bill.lines[0].id, quantity: 1 }], refundMethod: 'cash' })
    expect(await customerPoints(s.ctx, latha)).toBe(4)
  })
})
