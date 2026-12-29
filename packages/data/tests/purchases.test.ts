import { describe, expect, it } from 'vitest'
import {
  cancelPurchase, cancelSupplierReturn, checkTotals, createCategory, createProduct, createSupplier, getProduct, getPurchase, getSupplierReturn, lastPurchaseFrom, lastPurchaseOf, listPurchases, listStockMovements,
  listSupplierPayments, listSupplierReturns, localDay, newId, paySupplier, purchaseTotals, savePurchase, saveSupplierReturn, searchActivity, shopContext, stockOf, supplierBalance, supplierLedger,
  supplierOpenPurchases, supplierProducts, supplierReturnableLines, Users,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

const DAY = 86_400_000

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashier: Actor = { id: await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' }), name: 'Anu' }
  const manager: Actor = { id: await users.createUser(admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' }), name: 'Manu' }
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti Blue M', categoryId: dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1', hsn: '6204' })
  const saree = await createProduct(ctx, admin, { name: 'Cotton Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const ribbon = await createProduct(ctx, admin, { name: 'Ribbon', categoryId: dresses, sellingPrice: 12.5, unit: 'Mtr', openingStock: 50, barcode: 'R1' })
  const tailoring = await createProduct(ctx, admin, { name: 'Stitching charge', categoryId: dresses, sellingPrice: 150, trackStock: false, barcode: 'T1' })
  const kochi = await createSupplier(ctx, admin, { name: 'Kochi Textiles', paymentDays: 30 })
  const anil = await createSupplier(ctx, admin, { name: 'Anil Traders' })
  const openTill = async () => {
    const id = newId()
    const at = ctx.now().toISOString()
    await ctx.db.run("INSERT INTO cash_sessions (id, status, opened_at, created_at, updated_at, device_id) VALUES (?, 'open', ?, ?, ?, ?)", [id, at, at, at, ctx.device.id])
    return id
  }
  const count = async (table: string) => (await ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0
  return { ctx, admin, cashier, manager, kurti, saree, ribbon, tailoring, kochi, anil, openTill, count, today: () => localDay(ctx.now()), wait: (ms: number) => { clock += ms } }
}

describe('saving a purchase', () => {
  it('writes the purchase, lines, stock, cost, account and payment together', async () => {
    const s = await shop()
    const till = await s.openTill()
    const purchase = await savePurchase(s.ctx, s.cashier, {
      supplierId: s.kochi, billNumber: ' KT/118 ', billDate: '2026-12-27', notes: 'two cartons',
      lines: [{ productId: s.kurti, quantity: 10, cost: 280, batchNo: 'B7', expiryDate: '2028-01-31' }, { productId: s.ribbon, quantity: 20.5, cost: 8.25 }],
      amountPaid: 1000, paymentMethod: 'cash',
    })
    // The cost is before GST: 10 × 280 = 2800, plus 5% = 140. Ribbon: 20.5 × 8.25 = 169.13, no GST.
    expect(purchase).toMatchObject({
      supplierId: s.kochi, supplierName: 'Kochi Textiles', billNumber: 'KT/118', billDate: '2026-12-27', receivedDate: s.today(), taxable: 2969.13, tax: 140, discount: 0, total: 3109.13, paidNow: 1000, paymentMethod: 'cash',
      status: 'saved', userName: 'Anu', notes: 'two cartons', returned: 0,
    })
    expect(purchase.lines).toMatchObject([
      { lineNo: 1, productId: s.kurti, name: 'Kurti Blue M', unit: 'Nos', hsn: '6204', quantity: 10, cost: 280, gstRate: 5, taxable: 2800, tax: 140, total: 2940, mrp: null, sellingPrice: null, batchNo: 'B7', expiryDate: '2028-01-31' },
      { lineNo: 2, productId: s.ribbon, name: 'Ribbon', unit: 'Mtr', quantity: 20.5, cost: 8.25, gstRate: 0, taxable: 169.13, tax: 0, total: 169.13 },
    ])
    expect(await getPurchase(s.ctx, purchase.id)).toEqual(purchase)
    expect(await stockOf(s.ctx, s.kurti)).toBe(20)
    expect(await stockOf(s.ctx, s.ribbon)).toBe(70.5)
    expect((await listStockMovements(s.ctx, s.kurti))[0]).toMatchObject({ kind: 'purchase', quantity: 10, refTable: 'purchases', refId: purchase.id, unitCost: 280, userId: s.cashier.id })
    expect(await getProduct(s.ctx, s.kurti)).toMatchObject({ purchasePrice: 280, sellingPrice: 450, mrp: 499, supplierId: s.kochi })
    expect(await getProduct(s.ctx, s.ribbon)).toMatchObject({ purchasePrice: 8.25, supplierId: s.kochi })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(2109.13)
    expect((await supplierLedger(s.ctx, s.kochi)).map((l) => [l.kind, l.amount, l.balance, l.purchaseId, l.billNumber, l.method])).toEqual([
      ['payment', -1000, 2109.13, purchase.id, 'KT/118', 'cash'], ['purchase', 3109.13, 3109.13, purchase.id, 'KT/118', null],
    ])
    expect(await listSupplierPayments(s.ctx)).toMatchObject([{ supplierId: s.kochi, amount: 1000, method: 'cash', purchaseId: purchase.id, billNumber: 'KT/118', cashSessionId: till, reference: 'KT/118' }])
    const log = (await searchActivity(s.ctx, { area: 'purchase:save' }))[0]
    expect(log).toMatchObject({ important: true, userName: 'Anu' })
    expect(log.details).toMatchObject({ id: purchase.id, total: 3109.13, paid: 1000, items: 2, priceChanges: [{ name: 'Kurti Blue M', what: 'cost', from: 300, to: 280 }, { name: 'Ribbon', what: 'cost', from: 0, to: 8.25 }] })
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('puts the whole bill on the account when nothing is paid, and takes the supplier\'s discount off', async () => {
    const s = await shop()
    const purchase = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.saree, quantity: 2, cost: 850 }], discount: 4 })
    // 1700 + 12% = 1904, less 4.
    expect(purchase).toMatchObject({ taxable: 1700, tax: 204, discount: 4, total: 1900, paidNow: 0, paymentMethod: null, billNumber: null })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(1900)
    expect(await listSupplierPayments(s.ctx)).toEqual([])
    expect(await getProduct(s.ctx, s.saree)).toMatchObject({ purchasePrice: 850 })
    await expect(savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.saree, quantity: 1, cost: 10 }], discount: 12 })).rejects.toThrow('The discount is more than the bill.')
  })

  it('sets a new selling price and MRP when given, and logs the price change', async () => {
    const s = await shop()
    const purchase = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 5, cost: 320, sellingPrice: 480, mrp: 549, gstRate: 12 }] })
    expect(purchase.lines[0]).toMatchObject({ sellingPrice: 480, mrp: 549, gstRate: 12, tax: 192, total: 1792 })
    // The GST rate of the supplier's bill does not change the product's own rate.
    expect(await getProduct(s.ctx, s.kurti)).toMatchObject({ purchasePrice: 320, sellingPrice: 480, mrp: 549, gstRate: 5 })
    const log = (await searchActivity(s.ctx, { area: 'products:setPrice' }))[0]
    expect(log).toMatchObject({ important: true, details: { id: s.kurti, from: 450, to: 480, purchaseId: purchase.id } })
    await expect(savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 1, cost: 320, sellingPrice: 600 }] })).rejects.toThrow('The selling price of Kurti Blue M cannot be above its MRP.')
    await expect(savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 1, cost: 320, mrp: 400 }] })).rejects.toThrow('The selling price of Kurti Blue M cannot be above its MRP.')
    await expect(savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 1, cost: 320, sellingPrice: 0 }] })).rejects.toThrow('The selling price of Kurti Blue M is not a valid amount.')
    await expect(savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 1, cost: 320, mrp: -1 }] })).rejects.toThrow('The MRP of Kurti Blue M is not a valid amount.')
    expect(await getProduct(s.ctx, s.kurti)).toMatchObject({ sellingPrice: 480, mrp: 549 })
  })

  it('keeps the cost of a product that came free, keeps its own supplier, and moves no stock for a product that is not counted', async () => {
    const s = await shop()
    await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 1, cost: 290 }] })
    const purchase = await savePurchase(s.ctx, s.admin, { supplierId: s.anil, lines: [{ productId: s.kurti, quantity: 2, cost: 0 }, { productId: s.tailoring, quantity: 1, cost: 40 }, { productId: s.kurti, quantity: 1, cost: 295 }] })
    expect(purchase.total).toBe(349.75)
    // The later line of the same product is the cost that stays.
    expect(await getProduct(s.ctx, s.kurti)).toMatchObject({ purchasePrice: 295, supplierId: s.kochi })
    expect(await stockOf(s.ctx, s.kurti)).toBe(14)
    expect(await stockOf(s.ctx, s.tailoring)).toBe(0)
    expect(await listStockMovements(s.ctx, s.tailoring)).toEqual([])
    expect(await getProduct(s.ctx, s.tailoring)).toMatchObject({ purchasePrice: 40 })
  })

  it('refuses a supplier bill number already saved for that supplier', async () => {
    const s = await shop()
    const lines = [{ productId: s.kurti, quantity: 1, cost: 100 }]
    const first = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, billNumber: 'KT-9', lines })
    await expect(savePurchase(s.ctx, s.admin, { supplierId: s.kochi, billNumber: ' kt-9', lines })).rejects.toThrow(`Bill kt-9 of Kochi Textiles is already saved (goods received on ${s.today()}).`)
    await savePurchase(s.ctx, s.admin, { supplierId: s.anil, billNumber: 'KT-9', lines })
    // Bills without a number are not compared.
    await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines })
    await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines })
    await cancelPurchase(s.ctx, s.admin, first.id, 'wrong supplier')
    await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, billNumber: 'KT-9', lines })
    expect(await s.count('purchases')).toBe(5)
  })

  it('refuses a purchase that is wrong, and then writes nothing', async () => {
    const s = await shop()
    const line = { productId: s.kurti, quantity: 1, cost: 100 }
    const save = (input: Partial<Parameters<typeof savePurchase>[2]>) => savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [line], ...input })
    await expect(save({ supplierId: newId() })).rejects.toThrow('Choose the supplier.')
    await expect(save({ lines: [] })).rejects.toThrow('Add at least one item to the purchase.')
    await expect(save({ lines: [{ ...line, productId: newId() }] })).rejects.toThrow('An item on this purchase is no longer in Products.')
    await expect(save({ lines: [{ ...line, quantity: 0 }] })).rejects.toThrow('Enter a quantity for Kurti Blue M.')
    await expect(save({ lines: [{ ...line, cost: -1 }] })).rejects.toThrow('Enter what Kurti Blue M cost.')
    await expect(save({ lines: [{ ...line, cost: Number.NaN }] })).rejects.toThrow('Enter what Kurti Blue M cost.')
    await expect(save({ lines: [{ ...line, gstRate: 7 }] })).rejects.toThrow('Choose a GST rate for Kurti Blue M.')
    await expect(save({ lines: [{ ...line, expiryDate: '31-01-2028' }] })).rejects.toThrow('The expiry date of Kurti Blue M is not a valid date.')
    await expect(save({ amountPaid: 105.01, paymentMethod: 'cash' })).rejects.toThrow('The amount paid (₹105.01) is more than the bill (₹105.00).')
    await expect(save({ amountPaid: -1 })).rejects.toThrow('The amount paid is not a valid amount.')
    await expect(save({ amountPaid: 50 })).rejects.toThrow('Choose how it was paid.')
    await expect(save({ amountPaid: 50, paymentMethod: 'credit' })).rejects.toThrow('Choose how it was paid.')
    await expect(save({ receivedDate: '2027-01-15' })).rejects.toThrow('The date the goods came cannot be after today.')
    await expect(save({ receivedDate: 'yesterday' })).rejects.toThrow('The date the goods came is not a valid date.')
    await expect(save({ billDate: '2026-13-45' })).rejects.toThrow("The date on the supplier's bill is not a valid date.")
    await expect(save({ discount: -2 })).rejects.toThrow('The discount is not a valid amount.')
    // A problem on the second line undoes the first.
    await expect(save({ lines: [line, { ...line, quantity: -3 }] })).rejects.toThrow('Enter a quantity')
    expect(await s.count('purchases')).toBe(0)
    expect(await s.count('purchase_items')).toBe(0)
    expect(await s.count('supplier_payments')).toBe(0)
    expect(await stockOf(s.ctx, s.kurti)).toBe(10)
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(0)
    expect(await getProduct(s.ctx, s.kurti)).toMatchObject({ purchasePrice: 300 })
  })
})

describe('cancelling a purchase', () => {
  it('needs a Manager, and takes the stock, the bill and the payment back without removing anything', async () => {
    const s = await shop()
    const till = await s.openTill()
    const purchase = await savePurchase(s.ctx, s.cashier, { supplierId: s.kochi, billNumber: 'KT-1', lines: [{ productId: s.kurti, quantity: 10, cost: 280 }, { productId: s.ribbon, quantity: 5, cost: 8 }], amountPaid: 500, paymentMethod: 'cash' })
    await expect(cancelPurchase(s.ctx, s.cashier, purchase.id, 'entered twice')).rejects.toThrow('Only a Manager or the owner can cancel a purchase.')
    await expect(cancelPurchase(s.ctx, s.manager, purchase.id, '')).rejects.toThrow('Write the reason.')
    await expect(cancelPurchase(s.ctx, s.manager, newId(), 'x')).rejects.toThrow('This purchase no longer exists.')
    await cancelPurchase(s.ctx, s.manager, purchase.id, 'entered twice')
    expect(await getPurchase(s.ctx, purchase.id)).toMatchObject({ status: 'cancelled', cancelReason: 'entered twice', total: 2980 })
    expect(await stockOf(s.ctx, s.kurti)).toBe(10)
    expect(await stockOf(s.ctx, s.ribbon)).toBe(50)
    expect((await listStockMovements(s.ctx, s.kurti)).map((m) => [m.kind, m.quantity])).toEqual([['cancel', -10], ['purchase', 10], ['opening', 10]])
    expect((await listStockMovements(s.ctx, s.kurti))[0]).toMatchObject({ refTable: 'purchases', refId: purchase.id, reason: 'entered twice', unitCost: 280 })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(0)
    expect((await supplierLedger(s.ctx, s.kochi)).map((l) => [l.kind, l.amount, l.balance])).toEqual([['payment', 500, 0], ['purchase', -2980, -500], ['payment', -500, 2480], ['purchase', 2980, 2980]])
    expect((await listSupplierPayments(s.ctx)).map((p) => [p.amount, p.cancelled, p.cashSessionId, p.purchaseId])).toEqual([[-500, false, till, purchase.id], [500, true, till, purchase.id]])
    expect(await supplierOpenPurchases(s.ctx, s.kochi)).toEqual([])
    expect((await searchActivity(s.ctx, { area: 'purchase:cancel' }))[0]).toMatchObject({ important: true, userName: 'Manu' })
    await expect(cancelPurchase(s.ctx, s.manager, purchase.id, 'again')).rejects.toThrow('This purchase is already cancelled.')
    expect(await s.count('purchases')).toBe(1)
    expect(await s.count('purchase_items')).toBe(2)
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('lets a cashier cancel with a Manager\'s approval, and leaves other bills as they were', async () => {
    const s = await shop()
    const keep = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, billNumber: 'KT-1', lines: [{ productId: s.kurti, quantity: 1, cost: 100, gstRate: 0 }] })
    const wrong = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, billNumber: 'KT-2', lines: [{ productId: s.kurti, quantity: 3, cost: 100, gstRate: 0 }], amountPaid: 300, paymentMethod: 'upi' })
    await expect(cancelPurchase(s.ctx, s.cashier, wrong.id, 'mistake', s.cashier.id)).rejects.toThrow('Only a Manager')
    await cancelPurchase(s.ctx, s.cashier, wrong.id, 'mistake', s.manager.id)
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(100)
    expect(await supplierOpenPurchases(s.ctx, s.kochi)).toEqual([{ purchaseId: keep.id, billNumber: 'KT-1', date: s.today(), amount: 100, due: 100 }])
    expect((await listPurchases(s.ctx, { hideCancelled: true })).map((p) => p.id)).toEqual([keep.id])
    expect((await listPurchases(s.ctx)).length).toBe(2)
  })
})

describe('sending goods back to a supplier', () => {
  it('makes a debit note, takes the stock out and takes the value off what is owed', async () => {
    const s = await shop()
    const purchase = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, billNumber: 'KT-1', lines: [{ productId: s.kurti, quantity: 6, cost: 280 }, { productId: s.kurti, quantity: 4, cost: 300 }, { productId: s.ribbon, quantity: 10, cost: 8 }] })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(3104)
    // Kurti came on two lines: 6 at 280 and 4 at 300, so one costs 288 on average.
    expect(await supplierReturnableLines(s.ctx, purchase.id)).toEqual([
      { productId: s.kurti, name: 'Kurti Blue M', unit: 'Nos', cost: 288, gstRate: 5, bought: 10, alreadyReturned: 0, stock: 20, canReturn: 10 },
      { productId: s.ribbon, name: 'Ribbon', unit: 'Mtr', cost: 8, gstRate: 0, bought: 10, alreadyReturned: 0, stock: 60, canReturn: 10 },
    ])
    const back = await saveSupplierReturn(s.ctx, s.cashier, { supplierId: s.kochi, purchaseId: purchase.id, reason: 'Damaged', notes: 'torn', settlement: 'credit', lines: [{ productId: s.kurti, quantity: 3, cost: 1 }] })
    expect(back).toMatchObject({ number: 'DN-A-2627-00001', supplierName: 'Kochi Textiles', purchaseId: purchase.id, billNumber: 'KT-1', returnDate: s.today(), reason: 'Damaged', notes: 'torn', settlement: 'credit', refundMethod: null, taxable: 864, tax: 43.2, total: 907.2, status: 'saved', userName: 'Anu' })
    expect(back.lines).toMatchObject([{ lineNo: 1, productId: s.kurti, name: 'Kurti Blue M', quantity: 3, cost: 288, gstRate: 5, taxable: 864, tax: 43.2, total: 907.2 }])
    expect(await getSupplierReturn(s.ctx, back.id)).toEqual(back)
    expect(await stockOf(s.ctx, s.kurti)).toBe(17)
    expect((await listStockMovements(s.ctx, s.kurti))[0]).toMatchObject({ kind: 'purchase_return', quantity: -3, refTable: 'supplier_returns', refId: back.id, unitCost: 288, reason: 'Damaged', note: 'DN-A-2627-00001' })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(2196.8)
    expect((await supplierLedger(s.ctx, s.kochi))[0]).toMatchObject({ kind: 'return', amount: -907.2, reference: 'DN-A-2627-00001', purchaseId: purchase.id, paymentId: null })
    expect(await listSupplierPayments(s.ctx)).toEqual([])
    expect((await getPurchase(s.ctx, purchase.id))?.returned).toBe(907.2)
    expect((await supplierReturnableLines(s.ctx, purchase.id))[0]).toMatchObject({ alreadyReturned: 3, stock: 17, canReturn: 7 })
    expect(await supplierOpenPurchases(s.ctx, s.kochi)).toEqual([{ purchaseId: purchase.id, billNumber: 'KT-1', date: s.today(), amount: 3104, due: 2196.8 }])
    await expect(saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, purchaseId: purchase.id, reason: 'Damaged', settlement: 'credit', lines: [{ productId: s.kurti, quantity: 8 }] })).rejects.toThrow('Only 7 Nos of Kurti Blue M is left to return from that purchase.')
    await expect(saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, purchaseId: purchase.id, reason: 'Damaged', settlement: 'credit', lines: [{ productId: s.saree, quantity: 1 }] })).rejects.toThrow('Cotton Saree was not on that purchase.')
    await expect(saveSupplierReturn(s.ctx, s.admin, { supplierId: s.anil, purchaseId: purchase.id, reason: 'Damaged', settlement: 'credit', lines: [{ productId: s.kurti, quantity: 1 }] })).rejects.toThrow('That purchase is not from Anil Traders.')
    await expect(cancelPurchase(s.ctx, s.admin, purchase.id, 'x')).rejects.toThrow('Goods from this purchase were returned to the supplier. Cancel that return first.')
    expect((await saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, purchaseId: purchase.id, reason: 'Expired', settlement: 'credit', lines: [{ productId: s.ribbon, quantity: 2.5 }] })).number).toBe('DN-A-2627-00002')
    expect((await listSupplierReturns(s.ctx, { purchaseId: purchase.id })).map((r) => [r.number, r.total])).toEqual([['DN-A-2627-00002', 20], ['DN-A-2627-00001', 907.2]])
    expect((await searchActivity(s.ctx, { area: 'purchase:return' })).length).toBe(2)
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('with money back, leaves what is owed as it was and counts the money coming in', async () => {
    const s = await shop()
    const till = await s.openTill()
    await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.saree, quantity: 2, cost: 900 }], amountPaid: 2016, paymentMethod: 'bank' })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(0)
    // No purchase named: the product's own cost and GST rate.
    const back = await saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, reason: 'Wrong item', settlement: 'refund', refundMethod: 'cash', lines: [{ productId: s.saree, quantity: 1 }] })
    expect(back).toMatchObject({ settlement: 'refund', refundMethod: 'cash', total: 1008, purchaseId: null, billNumber: null })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(0)
    expect(await stockOf(s.ctx, s.saree)).toBe(4)
    expect((await listSupplierPayments(s.ctx))[0]).toMatchObject({ amount: -1008, method: 'cash', cashSessionId: till, reference: back.number, purchaseId: null })
    expect((await supplierLedger(s.ctx, s.kochi)).slice(0, 2).map((l) => [l.kind, l.amount])).toEqual([['payment', 1008], ['return', -1008]])
    // A return for credit after everything was paid: the supplier owes the shop.
    await saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, reason: 'Other', settlement: 'credit', lines: [{ productId: s.saree, quantity: 1, cost: 500, gstRate: 0 }] })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(-500)
    expect(await supplierOpenPurchases(s.ctx, s.kochi)).toEqual([])
    await expect(saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, reason: 'Other', settlement: 'refund', refundMethod: 'card', lines: [{ productId: s.saree, quantity: 1 }] })).rejects.toThrow('Choose how the supplier paid the money back.')
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('refuses a return that is wrong', async () => {
    const s = await shop()
    const line = { productId: s.saree, quantity: 1 }
    const save = (input: Partial<Parameters<typeof saveSupplierReturn>[2]>) => saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, reason: 'Damaged', settlement: 'credit', lines: [line], ...input })
    await expect(save({ supplierId: newId() })).rejects.toThrow('Choose the supplier the goods go back to.')
    await expect(save({ reason: ' ' })).rejects.toThrow('Choose why the goods are going back.')
    await expect(save({ lines: [] })).rejects.toThrow('Enter the quantity of at least one item that goes back.')
    await expect(save({ lines: [line, line] })).rejects.toThrow('Cotton Saree is on the return twice.')
    await expect(save({ lines: [{ ...line, quantity: 0 }] })).rejects.toThrow('Enter how much of Cotton Saree goes back.')
    await expect(save({ lines: [{ ...line, quantity: 4 }] })).rejects.toThrow('Only 3 Nos of Cotton Saree in stock.')
    await expect(save({ lines: [{ ...line, cost: -4 }] })).rejects.toThrow('Enter what Cotton Saree cost.')
    await expect(save({ lines: [{ ...line, gstRate: 9 }] })).rejects.toThrow('Choose a GST rate for Cotton Saree.')
    await expect(save({ lines: [{ productId: newId(), quantity: 1 }] })).rejects.toThrow('A product on the return is no longer in Products.')
    await expect(save({ purchaseId: newId() })).rejects.toThrow('This purchase no longer exists.')
    expect(await s.count('supplier_returns')).toBe(0)
    expect(await stockOf(s.ctx, s.saree)).toBe(3)
    // A refused return uses no debit note number.
    expect((await save({})).number).toBe('DN-A-2627-00001')
  })

  it('takes back a return entered by mistake, by a Manager', async () => {
    const s = await shop()
    const purchase = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.saree, quantity: 2, cost: 900 }] })
    const credit = await saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, purchaseId: purchase.id, reason: 'Damaged', settlement: 'credit', lines: [{ productId: s.saree, quantity: 2 }] })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(0)
    await expect(cancelSupplierReturn(s.ctx, s.cashier, credit.id, 'wrong')).rejects.toThrow('Only a Manager or the owner can cancel a return to a supplier.')
    await expect(cancelSupplierReturn(s.ctx, s.manager, credit.id, '')).rejects.toThrow('Write the reason.')
    await cancelSupplierReturn(s.ctx, s.manager, credit.id, 'wrong')
    await expect(cancelSupplierReturn(s.ctx, s.manager, credit.id, 'wrong')).rejects.toThrow('This return is already cancelled.')
    expect(await getSupplierReturn(s.ctx, credit.id)).toMatchObject({ status: 'cancelled', number: credit.number })
    expect(await stockOf(s.ctx, s.saree)).toBe(5)
    expect((await listStockMovements(s.ctx, s.saree))[0]).toMatchObject({ kind: 'cancel', quantity: 2, refTable: 'supplier_returns', refId: credit.id })
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(2016)
    expect((await supplierReturnableLines(s.ctx, purchase.id))[0]).toMatchObject({ alreadyReturned: 0, canReturn: 2 })
    expect((await getPurchase(s.ctx, purchase.id))?.returned).toBe(0)
    expect(await supplierOpenPurchases(s.ctx, s.kochi)).toMatchObject([{ purchaseId: purchase.id, due: 2016 }])
    // With the return gone the purchase itself can be cancelled.
    const refund = await saveSupplierReturn(s.ctx, s.admin, { supplierId: s.kochi, reason: 'Damaged', settlement: 'refund', refundMethod: 'upi', lines: [{ productId: s.saree, quantity: 1 }] })
    await cancelSupplierReturn(s.ctx, s.admin, refund.id, 'not sent')
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(2016)
    expect((await listSupplierPayments(s.ctx)).map((p) => [p.amount, p.method])).toEqual([[1008, 'upi'], [-1008, 'upi']])
    await cancelPurchase(s.ctx, s.admin, purchase.id, 'not ours')
    expect(await supplierBalance(s.ctx, s.kochi)).toBe(0)
    expect(await stockOf(s.ctx, s.saree)).toBe(3)
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })
})

describe('lists of purchases', () => {
  it('finds purchases by day, supplier and bill number, and adds a period up', async () => {
    const s = await shop()
    const day1 = s.today()
    const a = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, billNumber: 'KT-100', lines: [{ productId: s.kurti, quantity: 2, cost: 280 }], amountPaid: 88, paymentMethod: 'upi' })
    s.wait(2 * DAY)
    const day3 = s.today()
    const b = await savePurchase(s.ctx, s.admin, { supplierId: s.anil, billNumber: 'AT-7', lines: [{ productId: s.saree, quantity: 1, cost: 900 }] })
    const c = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, billNumber: 'KT-101', receivedDate: day1, lines: [{ productId: s.kurti, quantity: 1, cost: 310 }] })
    const d = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.ribbon, quantity: 1, cost: 9 }] })
    await cancelPurchase(s.ctx, s.admin, d.id, 'test')
    expect((await listPurchases(s.ctx)).map((p) => p.id)).toEqual([d.id, b.id, c.id, a.id])
    expect((await listPurchases(s.ctx, { from: day1, to: day1 })).map((p) => p.id)).toEqual([c.id, a.id])
    expect((await listPurchases(s.ctx, { from: day3 })).map((p) => p.id)).toEqual([d.id, b.id])
    expect((await listPurchases(s.ctx, { supplierId: s.kochi, hideCancelled: true })).map((p) => p.id)).toEqual([c.id, a.id])
    expect((await listPurchases(s.ctx, { search: 'kt-10' })).map((p) => p.id)).toEqual([c.id, a.id])
    expect((await listPurchases(s.ctx, { search: 'anil' })).map((p) => p.id)).toEqual([b.id])
    expect((await listPurchases(s.ctx, { limit: 1, offset: 1 })).map((p) => p.id)).toEqual([b.id])
    expect((await listPurchases(s.ctx))[0]).toMatchObject({ status: 'cancelled', supplierName: 'Kochi Textiles', total: 9 })
    expect(await getPurchase(s.ctx, newId())).toBeNull()

    expect(await purchaseTotals(s.ctx, day1, day1)).toEqual({ count: 2, taxable: 870, tax: 43.5, total: 913.5, paidNow: 88, returned: 0 })
    expect(await purchaseTotals(s.ctx, day1, day3)).toEqual({ count: 3, taxable: 1770, tax: 151.5, total: 1921.5, paidNow: 88, returned: 0 })
    expect(await purchaseTotals(s.ctx, day1, day3, s.anil)).toMatchObject({ count: 1, total: 1008 })
    await saveSupplierReturn(s.ctx, s.admin, { supplierId: s.anil, purchaseId: b.id, reason: 'Damaged', settlement: 'credit', lines: [{ productId: s.saree, quantity: 1 }] })
    expect(await purchaseTotals(s.ctx, day3, day3)).toMatchObject({ count: 1, total: 1008, returned: 1008 })
    expect(await purchaseTotals(s.ctx, '2020-01-01', '2020-12-31')).toEqual({ count: 0, taxable: 0, tax: 0, total: 0, paidNow: 0, returned: 0 })
  })

  it('knows what a product cost last time and from whom, and a supplier\'s last order and products', async () => {
    const s = await shop()
    expect(await lastPurchaseOf(s.ctx, s.kurti)).toBeNull()
    expect(await lastPurchaseFrom(s.ctx, s.kochi)).toBeNull()
    const first = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 5, cost: 280 }, { productId: s.ribbon, quantity: 10, cost: 8 }] })
    s.wait(DAY)
    const second = await savePurchase(s.ctx, s.admin, { supplierId: s.anil, lines: [{ productId: s.kurti, quantity: 2, cost: 295 }] })
    s.wait(DAY)
    const third = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 3, cost: 285 }] })
    const wrong = await savePurchase(s.ctx, s.admin, { supplierId: s.kochi, lines: [{ productId: s.kurti, quantity: 1, cost: 999 }] })
    await cancelPurchase(s.ctx, s.admin, wrong.id, 'typo')
    expect(await lastPurchaseOf(s.ctx, s.kurti)).toMatchObject({ purchaseId: third.id, supplierId: s.kochi, supplierName: 'Kochi Textiles', cost: 285, quantity: 3, gstRate: 5 })
    expect(await lastPurchaseOf(s.ctx, s.kurti, s.anil)).toMatchObject({ purchaseId: second.id, cost: 295 })
    expect(await lastPurchaseOf(s.ctx, s.saree)).toBeNull()
    expect((await lastPurchaseFrom(s.ctx, s.kochi))?.id).toBe(third.id)
    expect((await lastPurchaseFrom(s.ctx, s.kochi))?.lines.map((l) => [l.productId, l.quantity, l.cost])).toEqual([[s.kurti, 3, 285]])
    // The cancelled purchase left its cost on the product; it is not counted as a purchase.
    expect(await supplierProducts(s.ctx, s.kochi)).toEqual([
      { productId: s.kurti, name: 'Kurti Blue M', unit: 'Nos', stock: 20, currentCost: 999, lastCost: 285, previousCost: 280, lastDate: third.receivedDate, times: 2 },
      { productId: s.ribbon, name: 'Ribbon', unit: 'Mtr', stock: 60, currentCost: 8, lastCost: 8, previousCost: null, lastDate: first.receivedDate, times: 1 },
    ])
    expect(await supplierProducts(s.ctx, s.anil)).toMatchObject([{ productId: s.kurti, lastCost: 295, times: 1 }])
    await paySupplier(s.ctx, s.admin, s.anil, { amount: 100, method: 'cash' })
    expect(await supplierBalance(s.ctx, s.anil)).toBe(519.5)
  })
})
