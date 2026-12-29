import { describe, expect, it } from 'vitest'
import {
  addPrintJob, cancelBill, checkTotals, clearOldPrintJobs, createCategory, createCustomer, createProduct, customerBalance, customerLedger, customerOpenBills, customerTotals, deleteCustomer,
  dropPrintJob, getBill, getCustomer, getPrintJob, holdBill, listBills, listCustomers, listHeldBills, listStockMovements, pendingPrintJobs, printJobDone, printJobFailed, receivePayment,
  refundAdvance, releaseHeldBill, salesTotals, saveBill, saveSettings, searchActivity, shopContext, stockOf, updateCustomer, updateProduct, Users, writeOffDues, localDay,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const managerId = await users.createUser(admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' })
  const cashier: Actor = { id: cashierId, name: 'Anu' }
  await saveSettings(ctx, admin, { roundOff: false })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti Blue M', categoryId: dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const saree = await createProduct(ctx, admin, { name: 'Cotton Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const ribbon = await createProduct(ctx, admin, { name: 'Ribbon', categoryId: dresses, sellingPrice: 12.5, unit: 'Mtr', openingStock: 50, barcode: 'R1' })
  const tailoring = await createProduct(ctx, admin, { name: 'Stitching charge', categoryId: dresses, sellingPrice: 150, trackStock: false, barcode: 'T1' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '98470 12345', creditLimit: 2000 })
  return { ctx, users, admin, cashier, managerId, dresses, kurti, saree, ribbon, tailoring, latha, wait: (ms: number) => { clock += ms } }
}

describe('saving a bill', () => {
  it('writes the bill, lines, payment, stock and number together', async () => {
    const s = await shop()
    const bill = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }, { productId: s.ribbon, quantity: 1.5, unitPrice: 12.5 }, { productId: s.tailoring, quantity: 1, unitPrice: 150 }], paymentMethod: 'cash', amountReceived: 1100 })
    expect(bill.number).toBe('INV-A-2627-00001')
    expect(bill).toMatchObject({ total: 1068.75, received: 1068.75, change: 31.25, credit: 0, status: 'paid', paymentMethod: 'cash', userName: 'Anu', customerId: null })
    // GST is inside the price: 900 at 5% holds 42.86.
    expect(bill.lines[0]).toMatchObject({ name: 'Kurti Blue M', quantity: 2, total: 900, tax: 42.86, taxable: 857.14, gstRate: 5, mrp: 499 })
    expect(bill.tax).toBe(42.86)
    expect(await stockOf(s.ctx, s.kurti)).toBe(8)
    expect(await stockOf(s.ctx, s.ribbon)).toBe(48.5)
    expect(await stockOf(s.ctx, s.tailoring)).toBe(0)
    const moves = await listStockMovements(s.ctx, s.kurti)
    expect(moves[0]).toMatchObject({ kind: 'sale', quantity: -2, refTable: 'invoices', refId: bill.id, unitCost: 300 })
    const read = await getBill(s.ctx, bill.id)
    expect(read).toMatchObject({ number: bill.number, total: 1068.75, change: 0 })
    expect(read!.lines).toEqual(bill.lines)
    expect(read!.payments).toEqual([{ method: 'cash', amount: 1068.75, reference: null, at: bill.payments[0].at }])
    const cost = await s.ctx.db.all<{ cost_paise: number | null }>('SELECT cost_paise FROM invoice_items WHERE invoice_id = ? ORDER BY line_no', [bill.id])
    expect(cost.map((c) => c.cost_paise)).toEqual([30000, 0, 0])
    expect((await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'upi', reference: 'UTR123' })).number).toBe('INV-A-2627-00002')
    expect(await checkTotals(s.ctx.db)).toEqual([])
    expect((await searchActivity(s.ctx, { area: 'bill' })).length).toBe(2)
  })

  it('writes nothing when any part fails', async () => {
    const s = await shop()
    await expect(saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }, { productId: s.saree, quantity: 4, unitPrice: 1200 }], paymentMethod: 'cash' })).rejects.toThrow('Only 3 Nos of Cotton Saree in stock.')
    expect(await s.ctx.db.all('SELECT id FROM invoices')).toEqual([])
    expect(await s.ctx.db.all('SELECT id FROM invoice_items')).toEqual([])
    expect(await s.ctx.db.all('SELECT id FROM bill_sequences')).toEqual([])
    expect(await stockOf(s.ctx, s.kurti)).toBe(10)
    // The number that failed bill would have had goes to the next bill.
    expect((await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })).number).toBe('INV-A-2627-00001')
  })

  it('counts the same product on two lines against the stock, and can sell short when the shop allows it', async () => {
    const s = await shop()
    const lines = [{ productId: s.saree, quantity: 2, unitPrice: 1200 }, { productId: s.saree, quantity: 2, unitPrice: 1200 }]
    await expect(saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'cash' })).rejects.toThrow(/Only 3 Nos/)
    await saveSettings(s.ctx, s.admin, { sellWhenShort: true })
    await saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'cash' })
    expect(await stockOf(s.ctx, s.saree)).toBe(-1)
  })

  it('refuses bad lines with a message fit to show', async () => {
    const s = await shop()
    const one = (line: object, extra: object = {}) => saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450, ...line }], paymentMethod: 'cash', ...extra })
    await expect(saveBill(s.ctx, s.cashier, { lines: [], paymentMethod: 'cash' })).rejects.toThrow('Add at least one item to the bill.')
    await expect(one({ quantity: 0 })).rejects.toThrow('Enter a quantity for Kurti Blue M.')
    await expect(one({ quantity: Number.NaN })).rejects.toThrow(/quantity/)
    await expect(one({ unitPrice: -1 })).rejects.toThrow(/price/)
    await expect(one({ productId: 'nope' })).rejects.toThrow(/no longer in Products/)
    await expect(one({}, { paymentMethod: 'barter' })).rejects.toThrow('Choose how the bill is paid.')
    await expect(one({}, { paymentMethod: 'upi', amountReceived: 500 })).rejects.toThrow('Only cash can give change. Enter the exact amount.')
    await updateProduct(s.ctx, s.admin, s.kurti, { active: false })
    await expect(one({})).rejects.toThrow('Kurti Blue M is no longer sold.')
  })

  it('lets only a Manager or Admin change a price or give a line discount, and nobody sell above MRP', async () => {
    const s = await shop()
    const lines = [{ productId: s.kurti, quantity: 1, unitPrice: 400 }]
    await expect(saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'cash' })).rejects.toThrow("Changing the price of Kurti Blue M needs a Manager's approval.")
    await expect(saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450, discount: 5 }], paymentMethod: 'cash' })).rejects.toThrow(/discount on Kurti Blue M needs/)
    expect((await saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'cash', approvedById: s.managerId })).total).toBe(400)
    expect((await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450, discount: 50 }], paymentMethod: 'cash' })).total).toBe(400)
    await expect(saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 500 }], paymentMethod: 'cash' })).rejects.toThrow('The price ₹500.00 for Kurti Blue M is above its MRP ₹499.00.')
    // An approval by someone who cannot approve counts for nothing.
    await expect(saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'cash', approvedById: s.cashier.id })).rejects.toThrow(/Manager/)
    await s.users.setPermissions(s.admin, s.cashier.id!, ['approve'])
    expect((await saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'cash' })).total).toBe(400)
    const log = await searchActivity(s.ctx, { area: 'bill' })
    expect(log.every((entry) => entry.important)).toBe(true)
  })

  it('lets a cashier give a bill discount up to the shop limit', async () => {
    const s = await shop()
    const lines = [{ productId: s.saree, quantity: 1, unitPrice: 1200 }]
    const bill = await saveBill(s.ctx, s.cashier, { lines, discount: 120, paymentMethod: 'cash' })
    expect(bill).toMatchObject({ total: 1080, discount: 120 })
    // GST on what was paid: 1080 at 12% holds 115.71.
    expect(bill.lines[0]).toMatchObject({ total: 1200, tax: 115.71, taxable: 964.29 })
    await expect(saveBill(s.ctx, s.cashier, { lines, discount: 121, paymentMethod: 'cash' })).rejects.toThrow("A discount above 10% needs a Manager's approval.")
    expect((await saveBill(s.ctx, s.cashier, { lines, discount: 200, paymentMethod: 'cash', approvedById: s.managerId })).total).toBe(1000)
  })

  it('rounds to the rupee when the shop does', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { roundOff: true })
    const bill = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.ribbon, quantity: 1.5, unitPrice: 12.5 }], paymentMethod: 'cash' })
    expect(bill).toMatchObject({ total: 19, roundOff: 0.25 })
    expect((await getBill(s.ctx, bill.id))!.roundOff).toBe(0.25)
  })

  it('takes a one-off item that is not in Products', async () => {
    const s = await shop()
    const bill = await saveBill(s.ctx, s.cashier, { lines: [{ productId: null, customName: 'Alteration', quantity: 1, unitPrice: 80, gstRate: 0 }], paymentMethod: 'cash' })
    expect(bill.lines[0]).toMatchObject({ productId: null, name: 'Alteration', total: 80 })
    await expect(saveBill(s.ctx, s.cashier, { lines: [{ productId: null, customName: ' ', quantity: 1, unitPrice: 80 }], paymentMethod: 'cash' })).rejects.toThrow('Give the item a name.')
    await expect(saveBill(s.ctx, s.cashier, { lines: [{ productId: null, customName: 'X', quantity: 1, unitPrice: 80, gstRate: 7 }], paymentMethod: 'cash' })).rejects.toThrow(/GST rate/)
  })

  it('splits a payment and takes change out of the cash part', async () => {
    const s = await shop()
    const lines = [{ productId: s.saree, quantity: 1, unitPrice: 1200 }]
    const bill = await saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'split', payments: [{ method: 'upi', amount: 700 }, { method: 'cash', amount: 600 }], reference: 'UTR9' })
    expect(bill).toMatchObject({ paymentMethod: 'split', received: 1200, change: 100, status: 'paid' })
    expect(bill.payments.map((p) => [p.method, p.amount, p.reference])).toEqual([['cash', 500, null], ['upi', 700, 'UTR9']])
    await expect(saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'split', payments: [{ method: 'upi', amount: 700 }, { method: 'cash', amount: 100 }] })).rejects.toThrow(/short by ₹400.00/)
  })
})

describe('credit', () => {
  it('puts what is unpaid on the customer account', async () => {
    const s = await shop()
    const bill = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash', amountReceived: 500, customerId: s.latha })
    expect(bill).toMatchObject({ status: 'partial', received: 500, credit: 700, customerName: 'Latha', customerPhone: '9847012345', paymentMethod: 'cash' })
    expect(await customerBalance(s.ctx, s.latha)).toBe(700)
    const all = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    expect(all).toMatchObject({ status: 'unpaid', received: 0, credit: 450, paymentMethod: 'credit', payments: [] })
    expect(await customerBalance(s.ctx, s.latha)).toBe(1150)
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('refuses credit without a customer and above the limit', async () => {
    const s = await shop()
    const lines = [{ productId: s.saree, quantity: 2, unitPrice: 1200 }]
    await expect(saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'credit' })).rejects.toThrow(/must be paid in full/)
    await expect(saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'cash', amountReceived: 100 })).rejects.toThrow(/must be paid in full/)
    await expect(saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'credit', customerId: s.latha })).rejects.toThrow('Latha would owe ₹2400.00, above the credit limit of ₹2000.00. A Manager must approve.')
    expect((await saveBill(s.ctx, s.cashier, { lines, paymentMethod: 'credit', customerId: s.latha, approvedById: s.managerId })).credit).toBe(2400)
    await expect(saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: 'gone' })).rejects.toThrow('This customer no longer exists.')
  })

  it('pays the oldest bill first and keeps the rest as an advance', async () => {
    const s = await shop()
    const first = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    const second = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'credit', customerId: s.latha })
    expect(await receivePayment(s.ctx, s.cashier, s.latha, { amount: 600, method: 'upi', reference: 'UTR1' })).toMatchObject({ toDues: 600, toAdvance: 0, balance: 1050 })
    expect(await customerOpenBills(s.ctx, s.latha)).toEqual([{ invoiceId: second.id, number: second.number, date: expect.any(String), credit: 1200, due: 1050 }])
    expect(await receivePayment(s.ctx, s.cashier, s.latha, { amount: 1250, method: 'cash' })).toMatchObject({ toDues: 1050, toAdvance: 200, balance: -200 })
    expect(await customerOpenBills(s.ctx, s.latha)).toEqual([])
    // The advance pays for the next credit bill.
    await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    expect(await customerBalance(s.ctx, s.latha)).toBe(250)
    expect((await customerOpenBills(s.ctx, s.latha)).map((b) => b.due)).toEqual([250])
    const ledger = await customerLedger(s.ctx, s.latha)
    expect(ledger.map((l) => [l.kind, l.amount, l.balance])).toEqual([['credit_sale', 450, 250], ['payment', -1250, -200], ['payment', -600, 1050], ['credit_sale', 1200, 1650], ['credit_sale', 450, 450]])
    expect(ledger[4].invoiceNumber).toBe(first.number)
    await expect(receivePayment(s.ctx, s.cashier, s.latha, { amount: 0, method: 'cash' })).rejects.toThrow('Enter the amount received.')
    await expect(receivePayment(s.ctx, s.cashier, s.latha, { amount: 10, method: 'shells' })).rejects.toThrow('Choose how it was paid.')
  })

  it('pays an advance back and writes off what will not be paid', async () => {
    const s = await shop()
    await receivePayment(s.ctx, s.cashier, s.latha, { amount: 300, method: 'cash' })
    await expect(refundAdvance(s.ctx, s.admin, s.latha, 400)).rejects.toThrow('Latha has only ₹300.00 as advance.')
    expect(await refundAdvance(s.ctx, s.admin, s.latha, 300)).toBe(0)
    await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    await expect(writeOffDues(s.ctx, s.admin, s.latha, 500, 'moved away')).rejects.toThrow('Latha owes only ₹450.00.')
    await expect(writeOffDues(s.ctx, s.admin, s.latha, 50, ' ')).rejects.toThrow('Write the reason.')
    expect(await writeOffDues(s.ctx, s.admin, s.latha, 50, 'moved away')).toBe(400)
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })
})

describe('customers', () => {
  it('adds, finds, changes and removes', async () => {
    const s = await shop()
    const bindu = await createCustomer(s.ctx, s.admin, { name: 'Bindu', phone: '+91 94460 55555', area: 'Kowdiar', openingBalance: 320 })
    expect(await getCustomer(s.ctx, bindu)).toMatchObject({ name: 'Bindu', phone: '9446055555', balance: 320, creditLimit: 0, active: true })
    await expect(createCustomer(s.ctx, s.admin, { name: 'Other', phone: '9446055555' })).rejects.toThrow('This phone number is already saved for Bindu.')
    await expect(createCustomer(s.ctx, s.admin, { name: '', phone: '' })).rejects.toThrow("Enter the customer's name.")
    await expect(createCustomer(s.ctx, s.admin, { name: 'X', phone: '12345' })).rejects.toThrow('A phone number has 10 digits.')
    expect((await listCustomers(s.ctx)).map((c) => c.name)).toEqual(['Bindu', 'Latha'])
    expect((await listCustomers(s.ctx, { search: '55555' })).map((c) => c.name)).toEqual(['Bindu'])
    expect((await listCustomers(s.ctx, { search: 'kowd' })).map((c) => c.name)).toEqual(['Bindu'])
    expect((await listCustomers(s.ctx, { search: 'lat' })).map((c) => c.name)).toEqual(['Latha'])
    expect((await listCustomers(s.ctx, { owing: true })).map((c) => c.name)).toEqual(['Bindu'])
    expect(await customerTotals(s.ctx)).toEqual({ customers: 2, owing: 1, owed: 320, advances: 0 })
    await updateCustomer(s.ctx, s.admin, bindu, { creditLimit: 5000, phone: '' })
    expect(await getCustomer(s.ctx, bindu)).toMatchObject({ creditLimit: 5000, phone: null, name: 'Bindu' })
    await expect(deleteCustomer(s.ctx, s.admin, bindu)).rejects.toThrow('Bindu still owes money. Collect or write it off first.')
    await receivePayment(s.ctx, s.admin, bindu, { amount: 320, method: 'cash' })
    await deleteCustomer(s.ctx, s.admin, bindu)
    expect(await getCustomer(s.ctx, bindu)).toBeNull()
    // Never a real delete.
    expect(await s.ctx.db.get('SELECT deleted_at FROM customers WHERE id = ?', [bindu])).toMatchObject({ deleted_at: expect.any(String) })
  })
})

describe('cancelling a bill', () => {
  it('brings the stock back, clears the account and hands the money back, without removing anything', async () => {
    const s = await shop()
    const bill = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }, { productId: s.kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash', amountReceived: 1000, customerId: s.latha })
    expect(await customerBalance(s.ctx, s.latha)).toBe(1100)
    await expect(cancelBill(s.ctx, s.cashier, bill.id, 'wrong customer')).rejects.toThrow("Cancelling a bill needs a Manager's approval.")
    await expect(cancelBill(s.ctx, s.admin, bill.id, '')).rejects.toThrow('Write the reason.')
    await cancelBill(s.ctx, s.cashier, bill.id, 'wrong customer', s.managerId)
    expect(await stockOf(s.ctx, s.saree)).toBe(3)
    expect(await stockOf(s.ctx, s.kurti)).toBe(10)
    expect(await customerBalance(s.ctx, s.latha)).toBe(0)
    const read = (await getBill(s.ctx, bill.id))!
    expect(read).toMatchObject({ status: 'cancelled', total: 2100, notes: 'Cancelled: wrong customer' })
    expect(read.lines).toHaveLength(2)
    expect(read.payments).toHaveLength(1)
    const day = localDay(s.ctx.now())
    expect(await salesTotals(s.ctx, day, day)).toEqual({ bills: 0, total: 0, tax: 0, discount: 0, credit: 0, cancelled: 1, byMethod: {} })
    await expect(cancelBill(s.ctx, s.admin, bill.id, 'again')).rejects.toThrow('This bill is already cancelled.')
    expect(await checkTotals(s.ctx.db)).toEqual([])
    // The number is not used again.
    expect((await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })).number).toBe('INV-A-2627-00002')
  })
})

describe('bill lists and totals', () => {
  it('lists newest first and finds by day, customer, number and status', async () => {
    const s = await shop()
    const a = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    s.wait(2000)
    const b = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'upi', customerId: s.latha })
    s.wait(2000)
    const c = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'credit', customerId: s.latha })
    const day = localDay(s.ctx.now())
    expect((await listBills(s.ctx)).map((x) => x.number)).toEqual([c.number, b.number, a.number])
    expect((await listBills(s.ctx, { from: day, to: day })).length).toBe(3)
    expect(await listBills(s.ctx, { from: '2027-01-01', to: '2027-01-31' })).toEqual([])
    expect((await listBills(s.ctx, { customerId: s.latha })).map((x) => x.number)).toEqual([c.number, b.number])
    expect((await listBills(s.ctx, { number: '2' })).map((x) => x.number)).toEqual([b.number])
    expect((await listBills(s.ctx, { number: b.number.toLowerCase() })).map((x) => x.id)).toEqual([b.id])
    expect((await listBills(s.ctx, { status: 'unpaid' })).map((x) => x.id)).toEqual([c.id])
    expect((await listBills(s.ctx, { limit: 1, offset: 1 })).map((x) => x.id)).toEqual([b.id])
    expect(await salesTotals(s.ctx, day, day)).toEqual({ bills: 3, total: 2100, tax: 21.43 + 128.57 + 21.43, discount: 0, credit: 450, cancelled: 0, byMethod: { cash: 450, upi: 1200 } })
  })
})

describe('unfinished bills', () => {
  it('keeps, replaces, lists and releases them without touching stock', async () => {
    const s = await shop()
    const cart = { lines: [{ productId: s.kurti, quantity: 2 }] }
    const id = await holdBill(s.ctx, s.cashier, { kind: 'parked', payload: cart, total: 900 })
    expect(await holdBill(s.ctx, s.cashier, { kind: 'parked', payload: { ...cart, note: 'x' }, total: 950, customerId: s.latha }, id)).toBe(id)
    const held = await holdBill(s.ctx, s.cashier, { kind: 'held', payload: cart, total: 900 })
    expect(await listHeldBills(s.ctx, 'parked')).toMatchObject([{ id, total: 950, customerName: 'Latha', payload: { note: 'x' }, userName: 'Anu' }])
    expect((await listHeldBills(s.ctx)).map((h) => h.kind)).toEqual(['parked', 'held'])
    expect(await stockOf(s.ctx, s.kurti)).toBe(10)
    await releaseHeldBill(s.ctx, s.cashier, id)
    await releaseHeldBill(s.ctx, s.cashier, held, true)
    expect(await listHeldBills(s.ctx)).toEqual([])
    expect((await searchActivity(s.ctx, { area: 'bill' })).map((e) => e.action).sort()).toEqual(['bill:discard', 'bill:hold'])
  })

  it('allows only nine waiting tabs', async () => {
    const s = await shop()
    for (let i = 0; i < 9; i += 1) await holdBill(s.ctx, s.cashier, { kind: 'parked', payload: {}, total: i })
    await expect(holdBill(s.ctx, s.cashier, { kind: 'parked', payload: {}, total: 1 })).rejects.toThrow('At most 9 bills can wait at once. Finish one first.')
    await holdBill(s.ctx, s.cashier, { kind: 'held', payload: {}, total: 1 })
  })
})

describe('print queue', () => {
  it('keeps a receipt until it prints', async () => {
    const s = await shop()
    const payload = new Uint8Array([27, 64, 0, 255, 10])
    const id = await addPrintJob(s.ctx, { kind: 'receipt', printer: '00:11:22:33:44:55', title: 'INV-A-2627-00001', payload })
    expect((await getPrintJob(s.ctx, id))!.payload).toEqual(payload)
    await printJobFailed(s.ctx, id, 'The printer is switched off or out of range.')
    expect(await pendingPrintJobs(s.ctx)).toMatchObject([{ id, status: 'failed', tries: 1, lastError: 'The printer is switched off or out of range.' }])
    await printJobDone(s.ctx, id)
    expect(await pendingPrintJobs(s.ctx)).toEqual([])
    const other = await addPrintJob(s.ctx, { kind: 'receipt', printer: 'x', payload })
    await dropPrintJob(s.ctx, other)
    expect(await pendingPrintJobs(s.ctx)).toEqual([])
    expect(await clearOldPrintJobs(s.ctx, 3)).toBe(0)
    s.wait(4 * 86_400_000)
    expect(await clearOldPrintJobs(s.ctx, 3)).toBe(2)
  })
})
