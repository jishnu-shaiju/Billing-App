import { describe, expect, it } from 'vitest'
import {
  applyExchangeCredit, billHasReturns, cancelBill, checkTotals, createCategory, createCustomer, createExchangeReturn, createProduct, createReturnWithoutBill, createSalesReturn, customerBalance, customerLedger,
  exchangeReturnOfBill, finishExchange, getBill, getReturn, inTransaction, listSalesReturns, listStockMovements, localDay, mayReturn, receivePayment, refundsWithoutBill, returnableLines, returnedQuantities,
  returnsOfBill, returnTotals, saveBill, saveSettings, searchActivity, shopContext, stockOf, Users, valueOfReturn,
  type Actor, type Bill, type Ctx,
} from '../src/index'
import { freshDatabase, stamps } from './helpers'

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const opened = await freshDatabase()
  const ctx: Ctx = shopContext(opened, () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const managerId = await users.createUser(admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' })
  const cashier: Actor = { id: cashierId, name: 'Anu' }
  const manager: Actor = { id: managerId, name: 'Manu' }
  await saveSettings(ctx, admin, { roundOff: false })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti Blue M', categoryId: dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const saree = await createProduct(ctx, admin, { name: 'Cotton Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const ribbon = await createProduct(ctx, admin, { name: 'Ribbon', categoryId: dresses, sellingPrice: 12.5, unit: 'Mtr', openingStock: 50, barcode: 'R1' })
  const tailoring = await createProduct(ctx, admin, { name: 'Stitching charge', categoryId: dresses, sellingPrice: 150, trackStock: false, barcode: 'T1' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '98470 12345', creditLimit: 5000 })
  const payments = (invoiceId: string) => ctx.db.all<{ method: string; amount_paise: number; reference: string | null; cash_session_id: string | null }>('SELECT method, amount_paise, reference, cash_session_id FROM invoice_payments WHERE invoice_id = ? ORDER BY at, id', [invoiceId])
  const line = (bill: Bill, name: string) => bill.lines.find((l) => l.name === name)!.id
  return { ctx, opened, users, admin, cashier, manager, cashierId, managerId, dresses, kurti, saree, ribbon, tailoring, latha, payments, line }
}
type Shop = Awaited<ReturnType<typeof shop>>

/** Two kurtis, a saree and a stitching charge, paid in cash: 450 x 2 + 1200 + 150 = 2250. */
const cashBill = (s: Shop) =>
  saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }, { productId: s.saree, quantity: 1, unitPrice: 1200 }, { productId: s.tailoring, quantity: 1, unitPrice: 150 }], paymentMethod: 'cash' })

describe('a return against a bill', () => {
  it('writes the credit note, its lines, the stock and the cash refund together', async () => {
    const s = await shop()
    const session = 'day-1'
    await s.ctx.db.run("INSERT INTO cash_sessions (id, status, opened_at, created_at, updated_at, device_id) VALUES (?, 'open', ?, ?, ?, ?)", [session, '2026-12-29T09:00:00.000Z', ...stamps(s.opened.device.id)])
    const bill = await cashBill(s)
    const note = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Kurti Blue M'), quantity: 1 }], refundMethod: 'cash', reason: 'Wrong size' })
    expect(note.number).toBe('CN-A-2627-00001')
    expect(note).toMatchObject({ invoiceId: bill.id, invoiceNumber: bill.number, customerId: null, reason: 'Wrong size', refundMethod: 'cash', total: 450, tax: 21.43, dueAdjusted: 0, refund: 450, exchange: 0, userName: 'Sneha', roundOff: 0, exchangeInvoiceId: null })
    expect(note.returnDate).toMatch(/^2026-12-29T/)
    expect(note.lines).toEqual([expect.objectContaining({ lineNo: 1, invoiceItemId: s.line(bill, 'Kurti Blue M'), productId: s.kurti, name: 'Kurti Blue M', quantity: 1, unitPrice: 450, gstRate: 5, taxable: 428.57, tax: 21.43, total: 450, damaged: false })])
    expect(await stockOf(s.ctx, s.kurti)).toBe(9)
    expect((await listStockMovements(s.ctx, s.kurti))[0]).toMatchObject({ kind: 'sale_return', quantity: 1, refTable: 'sales_returns', refId: note.id, unitCost: 300, reason: 'Wrong size' })
    // The refund is a minus payment on the bill, in the open register day.
    expect(await s.payments(bill.id)).toEqual([
      { method: 'cash', amount_paise: 225000, reference: null, cash_session_id: session },
      { method: 'cash', amount_paise: -45000, reference: 'return', cash_session_id: session },
    ])
    // The bill itself is not rewritten.
    expect(await getBill(s.ctx, bill.id)).toMatchObject({ status: 'paid', total: 2250, received: 2250 })
    expect(await getReturn(s.ctx, note.id)).toEqual(note)
    expect((await searchActivity(s.ctx, { area: 'return' })).length).toBe(1)
    expect(await checkTotals(s.ctx.db)).toEqual([])
    // The next credit note takes the next number of its own series; the bills keep theirs.
    const second = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Kurti Blue M'), quantity: 1 }], refundMethod: 'upi', reference: 'UTR9' })
    expect(second).toMatchObject({ number: 'CN-A-2627-00002', refundMethod: 'upi', reference: 'UTR9' })
    expect((await s.payments(bill.id))[2]).toMatchObject({ method: 'upi', amount_paise: -45000, reference: 'return' })
    expect((await cashBill(s)).number).toBe('INV-A-2627-00002')
  })

  it('gives back what was really paid: the share of the bill discount comes off, GST inside', async () => {
    const s = await shop()
    // 900 + 1200 = 2100, less 210 on the bill: the kurtis were paid 810, the saree 1080.
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }, { productId: s.saree, quantity: 1, unitPrice: 1200 }], discount: 210, paymentMethod: 'cash' })
    expect(bill.total).toBe(1890)
    expect((await returnableLines(s.ctx, bill.id)).map((l) => [l.name, l.sold, l.returned, l.returnable, l.unitRefund])).toEqual([['Kurti Blue M', 2, 0, 2, 405], ['Cotton Saree', 1, 0, 1, 1080]])
    expect(await valueOfReturn(s.ctx, bill.id, [{ invoiceItemId: s.line(bill, 'Kurti Blue M'), quantity: 1 }])).toEqual({ total: 405, tax: 19.29, dueAdjusted: 0, refund: 405 })
    const note = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Kurti Blue M'), quantity: 1 }, { invoiceItemId: s.line(bill, 'Cotton Saree'), quantity: 1 }], refundMethod: 'card' })
    expect(note).toMatchObject({ total: 1485, tax: 135, refund: 1485 })
    expect(note.lines.map((l) => [l.total, l.taxable, l.tax])).toEqual([[405, 385.71, 19.29], [1080, 964.29, 115.71]])
  })

  it('lets a line come back in parts, and the parts add up to exactly what was paid', async () => {
    const s = await shop()
    // 3 m of ribbon at 12.50 with 0.02 off the bill: 37.48 paid, which does not divide by three.
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.ribbon, quantity: 3, unitPrice: 12.5 }], discount: 0.02, paymentMethod: 'cash' })
    const id = bill.lines[0].id
    const values: number[] = []
    for (let i = 0; i < 3; i += 1) values.push((await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: id, quantity: 1 }], refundMethod: 'cash' })).total)
    expect(values).toEqual([12.49, 12.49, 12.5])
    expect(await returnedQuantities(s.ctx, bill.id)).toEqual({ [id]: 3 })
    expect((await returnableLines(s.ctx, bill.id))[0]).toMatchObject({ sold: 3, returned: 3, returnable: 0 })
    expect((await returnsOfBill(s.ctx, bill.id)).map((r) => r.number)).toEqual(['CN-A-2627-00001', 'CN-A-2627-00002', 'CN-A-2627-00003'])
    expect(await stockOf(s.ctx, s.ribbon)).toBe(50)
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: id, quantity: 0.5 }], refundMethod: 'cash' })).rejects.toThrow('Ribbon was already returned.')
  })

  it('never takes back more than was sold less what already came back', async () => {
    const s = await shop()
    const bill = await cashBill(s)
    const kurti = s.line(bill, 'Kurti Blue M')
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: kurti, quantity: 3 }], refundMethod: 'cash' })).rejects.toThrow('Only 2 of Kurti Blue M can still be returned.')
    await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: kurti, quantity: 1.5 }], refundMethod: 'cash' })
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: kurti, quantity: 1 }], refundMethod: 'cash' })).rejects.toThrow('Only 0.5 of Kurti Blue M can still be returned.')
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: kurti, quantity: 0.2 }, { invoiceItemId: kurti, quantity: 0.2 }], refundMethod: 'cash' })).rejects.toThrow('Kurti Blue M is listed twice in the return.')
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: kurti, quantity: -1 }], refundMethod: 'cash' })).rejects.toThrow('Enter a quantity for Kurti Blue M.')
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: kurti, quantity: 0 }], refundMethod: 'cash' })).rejects.toThrow('Enter a quantity to return for at least one item.')
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: 'nothing', quantity: 1 }], refundMethod: 'cash' })).rejects.toThrow('A returned item is not on this bill.')
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: 'nothing', lines: [{ invoiceItemId: kurti, quantity: 1 }], refundMethod: 'cash' })).rejects.toThrow('This bill no longer exists.')
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: kurti, quantity: 0.5 }], refundMethod: 'cheque' as never })).rejects.toThrow('Choose how the money goes back.')
    // A refused return writes nothing and uses no number.
    expect((await listSalesReturns(s.ctx)).map((r) => r.number)).toEqual(['CN-A-2627-00001'])
    expect(await stockOf(s.ctx, s.kurti)).toBe(9.5)
  })

  it('refuses a cancelled bill', async () => {
    const s = await shop()
    const bill = await cashBill(s)
    await cancelBill(s.ctx, s.admin, bill.id, 'Made by mistake')
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: bill.lines[0].id, quantity: 1 }], refundMethod: 'cash' })).rejects.toThrow(`Bill ${bill.number} is cancelled. Nothing can be returned on it.`)
  })

  it('writes a damaged item off instead of putting it back on the shelf', async () => {
    const s = await shop()
    const bill = await cashBill(s)
    const note = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Kurti Blue M'), quantity: 1, damaged: true }, { invoiceItemId: s.line(bill, 'Cotton Saree'), quantity: 1 }], refundMethod: 'cash', reason: 'Torn' })
    expect(note.lines.map((l) => l.damaged)).toEqual([true, false])
    // The money goes back for both; only the good one is on the shelf again.
    expect(note.total).toBe(1650)
    expect(await stockOf(s.ctx, s.kurti)).toBe(8)
    expect(await stockOf(s.ctx, s.saree)).toBe(3)
    const moves = (await listStockMovements(s.ctx, s.kurti)).slice(0, 2)
    expect(moves.map((m) => [m.kind, m.quantity, m.reason, m.refId])).toEqual([['wastage', -1, 'Damaged on return', note.id], ['sale_return', 1, 'Torn', note.id]])
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('moves no stock for an item that is not kept in stock', async () => {
    const s = await shop()
    const bill = await cashBill(s)
    const note = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Stitching charge'), quantity: 1 }], refundMethod: 'cash' })
    expect(note.total).toBe(150)
    expect(await listStockMovements(s.ctx, s.tailoring)).toEqual([])
  })

  it('rounds the credit note to the rupee when the shop rounds its bills, and never gives back more than the bill came to', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { roundOff: true })
    // 3 m at 12.50 = 37.50, billed as 38.
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.ribbon, quantity: 3, unitPrice: 12.5 }], paymentMethod: 'cash' })
    expect(bill.total).toBe(38)
    const id = bill.lines[0].id
    const first = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: id, quantity: 1 }], refundMethod: 'cash' })
    expect(first).toMatchObject({ total: 13, roundOff: 0.5 })
    const second = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: id, quantity: 1 }], refundMethod: 'cash' })
    const third = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: id, quantity: 1 }], refundMethod: 'cash' })
    // 13 + 13 would leave 12 of the 38: the last one gives 12, not 13.
    expect([second.total, third.total]).toEqual([13, 12])
    expect(first.total + second.total + third.total).toBe(bill.total)
  })
})

describe('where the money of a return goes', () => {
  it('takes it off what is unpaid on the bill first and hands back only the rest', async () => {
    const s = await shop()
    // 2250, of which 1000 paid in cash and 1250 on Latha's account.
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }, { productId: s.saree, quantity: 1, unitPrice: 1200 }, { productId: s.tailoring, quantity: 1, unitPrice: 150 }], customerId: s.latha, paymentMethod: 'cash', amountReceived: 1000 })
    expect(await customerBalance(s.ctx, s.latha)).toBe(1250)
    expect(await valueOfReturn(s.ctx, bill.id, [{ invoiceItemId: s.line(bill, 'Cotton Saree'), quantity: 1 }])).toEqual({ total: 1200, tax: 128.57, dueAdjusted: 1200, refund: 0 })
    const first = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Cotton Saree'), quantity: 1 }], refundMethod: 'cash', reason: 'Did not like it' })
    expect(first).toMatchObject({ total: 1200, dueAdjusted: 1200, refund: 0, customerId: s.latha, customerName: 'Latha', customerPhone: '9847012345' })
    expect(await customerBalance(s.ctx, s.latha)).toBe(50)
    expect((await customerLedger(s.ctx, s.latha))[0]).toMatchObject({ kind: 'return', amount: -1200, invoiceId: bill.id, reference: first.number, note: 'Did not like it', balance: 50 })
    expect((await s.payments(bill.id)).length).toBe(1)
    // The next return clears the last 50 and hands back 400.
    const second = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Kurti Blue M'), quantity: 1 }], refundMethod: 'cash' })
    expect(second).toMatchObject({ total: 450, dueAdjusted: 50, refund: 400 })
    expect(await customerBalance(s.ctx, s.latha)).toBe(0)
    expect((await s.payments(bill.id))[1]).toMatchObject({ method: 'cash', amount_paise: -40000, reference: 'return' })
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('hands the money back when the customer has already paid the bill off', async () => {
    const s = await shop()
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }], customerId: s.latha, paymentMethod: 'credit' })
    await receivePayment(s.ctx, s.admin, s.latha, { amount: 900, method: 'cash' })
    const note = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: bill.lines[0].id, quantity: 1 }], refundMethod: 'cash' })
    expect(note).toMatchObject({ total: 450, dueAdjusted: 0, refund: 450 })
    expect(await customerBalance(s.ctx, s.latha)).toBe(0)
  })

  it("keeps it on the customer's account: off what is owed, the rest as credit for later", async () => {
    const s = await shop()
    const old = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], customerId: s.latha, paymentMethod: 'credit' })
    expect(old.credit).toBe(450)
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], customerId: s.latha, paymentMethod: 'upi' })
    const note = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: bill.lines[0].id, quantity: 1 }], refundMethod: 'account' })
    expect(note).toMatchObject({ refundMethod: 'account', total: 1200, dueAdjusted: 0, refund: 1200 })
    // 450 owed, 1200 back: 750 stays as an advance.
    expect(await customerBalance(s.ctx, s.latha)).toBe(-750)
    expect((await s.payments(bill.id)).length).toBe(1)
  })

  it('needs a customer to keep the amount on an account', async () => {
    const s = await shop()
    const bill = await cashBill(s)
    const lines = [{ invoiceItemId: s.line(bill, 'Kurti Blue M'), quantity: 1 }]
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines, refundMethod: 'account' })).rejects.toThrow("Choose a customer to keep the amount on the customer's account.")
    await expect(createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines, refundMethod: 'account', customerId: 'nobody' })).rejects.toThrow('This customer no longer exists.')
    const note = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines, refundMethod: 'account', customerId: s.latha })
    expect(note).toMatchObject({ customerId: s.latha, refund: 450 })
    expect(await customerBalance(s.ctx, s.latha)).toBe(-450)
  })
})

describe('who may make a return', () => {
  it('lets a Manager, an Admin and a Cashier with the permission; anyone else needs an approval', async () => {
    const s = await shop()
    const bill = await cashBill(s)
    const input = () => ({ invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Kurti Blue M'), quantity: 0.5 }], refundMethod: 'cash' as const })
    expect([await mayReturn(s.ctx, s.admin.id), await mayReturn(s.ctx, s.managerId), await mayReturn(s.ctx, s.cashierId), await mayReturn(s.ctx, null)]).toEqual([true, true, false, false])
    await expect(createSalesReturn(s.ctx, s.cashier, input())).rejects.toThrow("A return needs a Manager's approval.")
    await expect(createSalesReturn(s.ctx, s.cashier, { ...input(), approvedById: s.cashierId })).rejects.toThrow("A return needs a Manager's approval.")
    const approved = await createSalesReturn(s.ctx, s.cashier, { ...input(), approvedById: s.managerId })
    expect(approved).toMatchObject({ approvedById: s.managerId, userName: 'Anu' })
    await createSalesReturn(s.ctx, s.manager, input())
    await s.users.setPermissions(s.admin, s.cashierId, ['returns'])
    expect(await mayReturn(s.ctx, s.cashierId)).toBe(true)
    await createSalesReturn(s.ctx, s.cashier, input())
    expect((await returnsOfBill(s.ctx, bill.id)).length).toBe(3)
  })
})

describe('a return without a bill', () => {
  it('takes items back at today\'s price or less, with a reason and a Manager', async () => {
    const s = await shop()
    const session = 'day-1'
    await s.ctx.db.run("INSERT INTO cash_sessions (id, status, opened_at, created_at, updated_at, device_id) VALUES (?, 'open', ?, ?, ?, ?)", [session, '2026-12-29T09:00:00.000Z', ...stamps(s.opened.device.id)])
    const note = await createReturnWithoutBill(s.ctx, s.manager, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 400 }, { productId: s.saree, quantity: 1, damaged: true }], refundMethod: 'cash', reason: 'Lost the bill' })
    expect(note).toMatchObject({ number: 'CN-A-2627-00001', invoiceId: null, invoiceNumber: null, customerId: null, refundMethod: 'cash', total: 1600, refund: 1600, dueAdjusted: 0, reason: 'Lost the bill' })
    expect(note.lines.map((l) => [l.name, l.quantity, l.unitPrice, l.total, l.tax, l.damaged, l.invoiceItemId])).toEqual([['Kurti Blue M', 1, 400, 400, 19.05, false, null], ['Cotton Saree', 1, 1200, 1200, 128.57, true, null]])
    expect(await stockOf(s.ctx, s.kurti)).toBe(11)
    expect(await stockOf(s.ctx, s.saree)).toBe(3)
    expect((await listStockMovements(s.ctx, s.saree)).slice(0, 2).map((m) => m.kind)).toEqual(['wastage', 'sale_return'])
    expect(await refundsWithoutBill(s.ctx, session)).toEqual({ cash: 1600 })
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('checks every part of it', async () => {
    const s = await shop()
    const lines = [{ productId: s.kurti, quantity: 1 }]
    await expect(createReturnWithoutBill(s.ctx, s.cashier, { lines, refundMethod: 'cash', reason: 'Lost the bill' })).rejects.toThrow("A return without a bill needs a Manager's approval.")
    // The "Returns and refunds" permission alone is not enough without a bill.
    await s.users.setPermissions(s.admin, s.cashierId, ['returns'])
    await expect(createReturnWithoutBill(s.ctx, s.cashier, { lines, refundMethod: 'cash', reason: 'Lost the bill' })).rejects.toThrow("A return without a bill needs a Manager's approval.")
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines, refundMethod: 'cash', reason: '  ' })).rejects.toThrow('Write why the items are taken back without a bill.')
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines: [], refundMethod: 'cash', reason: 'Lost' })).rejects.toThrow('Add the items that came back.')
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 451 }], refundMethod: 'cash', reason: 'Lost' })).rejects.toThrow("Without a bill, Kurti Blue M can be taken back at most at today's price ₹450.00.")
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 0 }], refundMethod: 'cash', reason: 'Lost' })).rejects.toThrow('Enter the price paid back for Kurti Blue M.')
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 0 }], refundMethod: 'cash', reason: 'Lost' })).rejects.toThrow('Enter a quantity for Kurti Blue M.')
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines: [...lines, ...lines], refundMethod: 'cash', reason: 'Lost' })).rejects.toThrow('Kurti Blue M is listed twice in the return.')
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines: [{ productId: 'nothing', quantity: 1 }], refundMethod: 'cash', reason: 'Lost' })).rejects.toThrow('A returned item is not in Products.')
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines, refundMethod: 'account', reason: 'Lost' })).rejects.toThrow("Choose a customer to keep the amount on the customer's account.")
    await expect(createReturnWithoutBill(s.ctx, s.admin, { lines, refundMethod: 'voucher' as never, reason: 'Lost' })).rejects.toThrow('Choose how the money goes back.')
    expect(await listSalesReturns(s.ctx)).toEqual([])
    const approved = await createReturnWithoutBill(s.ctx, s.cashier, { lines, refundMethod: 'account', reason: 'Lost the bill', customerId: s.latha, approvedById: s.managerId })
    expect(approved).toMatchObject({ refundMethod: 'account', customerId: s.latha, total: 450 })
    expect(await customerBalance(s.ctx, s.latha)).toBe(-450)
  })
})

describe('an exchange', () => {
  it('says how the credit meets the new bill', () => {
    expect(applyExchangeCredit(1000, 400)).toEqual({ applied: 400, toPay: 600, refund: 0 })
    expect(applyExchangeCredit(300, 400)).toEqual({ applied: 300, toPay: 0, refund: 100 })
    expect(applyExchangeCredit(400, 400)).toEqual({ applied: 400, toPay: 0, refund: 0 })
    expect(applyExchangeCredit(500, 0)).toEqual({ applied: 0, toPay: 500, refund: 0 })
  })

  it('saves the return and the new bill together; the customer pays only the rest', async () => {
    const s = await shop()
    const old = await cashBill(s)
    const result = await inTransaction(s.ctx, async (tx) => {
      const credit = await createExchangeReturn(tx, s.admin, { invoiceId: old.id, lines: [{ invoiceItemId: s.line(old, 'Kurti Blue M'), quantity: 1 }], reason: 'Wants a saree' })
      const split = applyExchangeCredit(1200, credit.credit)
      // The bill saver will do this itself once the exchange is wired in; here the rest is paid in cash.
      const bill = await saveBill(tx, s.admin, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash' })
      return { credit, split, bill, done: await finishExchange(tx, s.admin, { returnId: credit.returnId, invoiceId: bill.id, billTotal: bill.total }) }
    })
    expect(result.credit).toMatchObject({ number: 'CN-A-2627-00001', credit: 450, total: 450, dueAdjusted: 0 })
    expect(result.split).toEqual({ applied: 450, toPay: 750, refund: 0 })
    expect(result.done).toEqual(result.split)
    const note = await getReturn(s.ctx, result.credit.returnId)
    expect(note).toMatchObject({ refundMethod: 'exchange', total: 450, refund: 0, exchange: 450, exchangeInvoiceId: result.bill.id, exchangeInvoiceNumber: result.bill.number })
    expect((await s.payments(result.bill.id)).filter((p) => p.method === 'exchange')).toEqual([{ method: 'exchange', amount_paise: 45000, reference: 'CN-A-2627-00001', cash_session_id: null }])
    // Nothing is handed back on the old bill.
    expect((await s.payments(old.id)).length).toBe(1)
    expect(await exchangeReturnOfBill(s.ctx, result.bill.id)).toMatchObject({ number: 'CN-A-2627-00001' })
    expect(await exchangeReturnOfBill(s.ctx, old.id)).toBeNull()
    expect(await stockOf(s.ctx, s.kurti)).toBe(9)
    await expect(finishExchange(s.ctx, s.admin, { returnId: result.credit.returnId, invoiceId: result.bill.id, billTotal: 1200 })).rejects.toThrow('The credit of this exchange was already used.')
  })

  it('hands back credit the new bill did not use', async () => {
    const s = await shop()
    const old = await cashBill(s)
    const credit = await createExchangeReturn(s.ctx, s.admin, { invoiceId: old.id, lines: [{ invoiceItemId: s.line(old, 'Cotton Saree'), quantity: 1 }] })
    expect(credit.credit).toBe(1200)
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    await expect(finishExchange(s.ctx, s.admin, { returnId: credit.returnId, invoiceId: bill.id, billTotal: 450 })).rejects.toThrow('Choose how the money goes back.')
    expect(await finishExchange(s.ctx, s.admin, { returnId: credit.returnId, invoiceId: bill.id, billTotal: 450, refundMethod: 'cash' })).toEqual({ applied: 450, toPay: 0, refund: 750 })
    expect(await getReturn(s.ctx, credit.returnId)).toMatchObject({ refundMethod: 'cash', total: 1200, exchange: 450, refund: 750, exchangeInvoiceId: bill.id })
    expect((await s.payments(old.id))[1]).toMatchObject({ method: 'cash', amount_paise: -75000, reference: 'return' })
  })

  it('writes nothing of the return when the new bill fails', async () => {
    const s = await shop()
    const old = await cashBill(s)
    await expect(inTransaction(s.ctx, async (tx) => {
      await createExchangeReturn(tx, s.admin, { invoiceId: old.id, lines: [{ invoiceItemId: s.line(old, 'Kurti Blue M'), quantity: 1 }] })
      await saveBill(tx, s.admin, { lines: [{ productId: s.saree, quantity: 9, unitPrice: 1200 }], paymentMethod: 'cash' })
    })).rejects.toThrow('Only 2 Nos of Cotton Saree in stock.')
    expect(await listSalesReturns(s.ctx)).toEqual([])
    expect(await stockOf(s.ctx, s.kurti)).toBe(8)
    expect(await billHasReturns(s.ctx, old.id)).toBe(false)
  })

  it('needs the same permission as a return, and only an exchange can be finished', async () => {
    const s = await shop()
    const old = await cashBill(s)
    const lines = [{ invoiceItemId: s.line(old, 'Kurti Blue M'), quantity: 1 }]
    await expect(createExchangeReturn(s.ctx, s.cashier, { invoiceId: old.id, lines })).rejects.toThrow("A return needs a Manager's approval.")
    const plain = await createSalesReturn(s.ctx, s.admin, { invoiceId: old.id, lines, refundMethod: 'cash' })
    await expect(finishExchange(s.ctx, s.admin, { returnId: plain.id, invoiceId: old.id, billTotal: 100 })).rejects.toThrow('This return is not an exchange.')
  })
})

describe('lists and totals of returns', () => {
  it('lists returns by day, bill and number, and adds them up for a period', async () => {
    const s = await shop()
    const today = localDay(s.ctx.now())
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }, { productId: s.saree, quantity: 2, unitPrice: 1200 }], customerId: s.latha, paymentMethod: 'cash', amountReceived: 2300 })
    const other = await cashBill(s)
    // 1000 is unpaid on the bill: the saree clears it and 200 goes back by UPI.
    const first = await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: s.line(bill, 'Cotton Saree'), quantity: 1 }], refundMethod: 'upi' })
    const second = await createSalesReturn(s.ctx, s.admin, { invoiceId: other.id, lines: [{ invoiceItemId: s.line(other, 'Kurti Blue M'), quantity: 1 }], refundMethod: 'cash' })
    const third = await createReturnWithoutBill(s.ctx, s.admin, { lines: [{ productId: s.ribbon, quantity: 2 }], refundMethod: 'cash', reason: 'Lost the bill' })
    const credit = await createExchangeReturn(s.ctx, s.admin, { invoiceId: other.id, lines: [{ invoiceItemId: s.line(other, 'Stitching charge'), quantity: 1 }] })

    expect((await listSalesReturns(s.ctx, { from: today, to: today })).map((r) => r.number)).toEqual([credit.number, third.number, second.number, first.number])
    expect(await listSalesReturns(s.ctx, { from: '2026-12-30', to: '2026-12-31' })).toEqual([])
    expect((await listSalesReturns(s.ctx, { invoiceId: other.id })).map((r) => r.number)).toEqual([credit.number, second.number])
    expect((await listSalesReturns(s.ctx, { customerId: s.latha })).map((r) => r.number)).toEqual([first.number])
    expect((await listSalesReturns(s.ctx, { number: '2' }))[0]).toMatchObject({ id: second.id, invoiceNumber: other.number, total: 450, refundMethod: 'cash' })
    expect((await listSalesReturns(s.ctx, { number: third.number.toLowerCase() })).map((r) => r.id)).toEqual([third.id])
    expect((await listSalesReturns(s.ctx, { limit: 1, offset: 1 })).map((r) => r.number)).toEqual([third.number])
    expect((await returnsOfBill(s.ctx, other.id)).map((r) => r.number)).toEqual([second.number, credit.number])
    expect([await billHasReturns(s.ctx, bill.id), await billHasReturns(s.ctx, (await cashBill(s)).id)]).toEqual([true, false])
    expect(await returnedQuantities(s.ctx, other.id)).toEqual({ [s.line(other, 'Kurti Blue M')]: 1, [s.line(other, 'Stitching charge')]: 1 })

    const totals = await returnTotals(s.ctx, today, today)
    expect(totals).toEqual({ count: 4, value: 1825, tax: 150, byMethod: { upi: 200, cash: 475, account: 1000, exchange: 150 } })
    expect(Object.values(totals.byMethod).reduce((sum, n) => sum + n, 0)).toBe(totals.value)
    expect(await returnTotals(s.ctx, '2026-12-30', '2026-12-31')).toEqual({ count: 0, value: 0, tax: 0, byMethod: {} })
    expect(await getReturn(s.ctx, 'nothing')).toBeNull()
  })
})
