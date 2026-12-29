import { describe, expect, it } from 'vitest'
import {
  addExpense, adjustStock, cancelBill, cancelPurchase, createSalesReturn, monthsOf, profitOf, createCategory, createCustomer, createProduct, createSupplier, paySupplier, receivePayment, REPORTS, savePurchase, salesForProfit, SALES_REPORTS, saveBill, saveSettings, shopContext, Users, wastageValue,
  type Actor, type Ctx, type ReportRange,
} from '../src/index'
import { freshDatabase } from './helpers'

const DAY = 86_400_000

async function shop() {
  let clock = new Date(2026, 9, 5, 10, 0, 0).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashier: Actor = { id: await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' }), name: 'Anu' }
  await saveSettings(ctx, admin, { roundOff: false, lowStockDefault: 2 })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const extras = await createCategory(ctx, admin, { name: 'Extras' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1', hsn: '6204' })
  const saree = await createProduct(ctx, admin, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1', hsn: '5208' })
  const ribbon = await createProduct(ctx, admin, { name: 'Ribbon', categoryId: extras, sellingPrice: 10, purchasePrice: 4, unit: 'Mtr', openingStock: 50, barcode: 'R1' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '9847012345', creditLimit: 5000 })
  const run = (id: string, range: ReportRange) => SALES_REPORTS.find((report) => report.id === id)!.run(ctx, range)
  return { ctx, admin, cashier, kurti, saree, ribbon, latha, run, wait: (ms: number) => { clock += ms } }
}

/** Day one: two bills (one on credit) and a cancelled one. Day two (40 days on): one bill. */
async function trade() {
  const s = await shop()
  await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }, { productId: s.ribbon, quantity: 5, unitPrice: 10 }], paymentMethod: 'cash', amountReceived: 950 })
  await saveBill(s.ctx, s.admin, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'credit', customerId: s.latha })
  const wrong = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'upi' })
  await cancelBill(s.ctx, s.admin, wrong.id, 'Wrong size')
  s.wait(40 * DAY + 5 * 3_600_000)
  await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'upi', customerId: s.latha })
  return s
}

const ALL: ReportRange = { from: '2026-10-01', to: '2026-12-31' }
const FIRST: ReportRange = { from: '2026-10-05', to: '2026-10-05' }

describe('sales reports', () => {
  it('adds up each day and each month, leaving cancelled bills out', async () => {
    const s = await trade()
    expect(await s.run('sales-daily', ALL)).toEqual([
      { period: '2026-10-05', invoiceCount: 2, totalAmount: 2150, totalTax: 171.43, discount: 0, averageBill: 1075 },
      { period: '2026-11-14', invoiceCount: 1, totalAmount: 450, totalTax: 21.43, discount: 0, averageBill: 450 },
    ])
    expect((await s.run('sales-monthly', ALL)).map((row) => [row.period, row.totalAmount])).toEqual([['2026-10', 2150], ['2026-11', 450]])
    expect(await s.run('sales-daily', { from: '2026-10-06', to: '2026-11-13' })).toEqual([])
    expect((await s.run('sales-hourly', ALL)).map((row) => [row.hour, row.invoiceCount])).toEqual([['10:00', 2], ['15:00', 1]])
  })

  it('lists products by sales and works out profit from the cost at the time of sale', async () => {
    const s = await trade()
    expect((await s.run('sales-products', ALL)).map((row) => [row.productName, row.quantitySold, row.totalSales])).toEqual([['Kurti', 3, 1350], ['Saree', 1, 1200], ['Ribbon', 5, 50]])
    const profit = await s.run('profit-products', ALL)
    // Kurti: 1350 holds 64.29 GST; 1285.71 less 3 x 300.
    expect(profit.find((row) => row.productName === 'Kurti')).toEqual({ productName: 'Kurti', quantitySold: 3, taxableAmount: 1285.71, cost: 900, profit: 385.71, marginPercent: 30 })
    const byCategory = await s.run('profit-categories', ALL)
    expect(byCategory.map((row) => row.categoryName).sort()).toEqual(['Dresses', 'Extras'])
    expect(byCategory.find((row) => row.categoryName === 'Extras')).toMatchObject({ taxableAmount: 50, cost: 20, profit: 30, marginPercent: 60 })
  })

  it('splits what was taken by payment method, with credit as its own line', async () => {
    const s = await trade()
    expect(await s.run('payment-methods', ALL)).toEqual([
      { paymentMethod: 'cash', invoiceCount: 1, totalAmount: 950 },
      { paymentMethod: 'upi', invoiceCount: 1, totalAmount: 450 },
      { paymentMethod: 'credit', invoiceCount: 1, totalAmount: 1200 },
    ])
  })

  it('gives GST by rate and by HSN code, and the two agree', async () => {
    const s = await trade()
    const rates = await s.run('gst-rates', ALL)
    expect(rates).toEqual([
      { gstSlab: 0, taxableAmount: 50, cgst: 0, sgst: 0, gstAmount: 0, totalAmount: 50 },
      { gstSlab: 5, taxableAmount: 1285.71, cgst: 32.15, sgst: 32.14, gstAmount: 64.29, totalAmount: 1350 },
      { gstSlab: 12, taxableAmount: 1071.43, cgst: 64.29, sgst: 64.28, gstAmount: 128.57, totalAmount: 1200 },
    ])
    const hsn = await s.run('gst-hsn', ALL)
    expect(hsn.map((row) => [row.hsn, row.quantity, row.taxableAmount])).toEqual([['', 5, 50], ['5208', 1, 1071.43], ['6204', 3, 1285.71]])
    expect(hsn[0].description).toBe('No HSN code')
    const sum = (rows: typeof hsn, key: string) => Math.round(rows.reduce((total, row) => total + Number(row[key]), 0) * 100)
    expect(sum(hsn, 'taxableAmount')).toBe(sum(rates, 'taxableAmount'))
  })

  it('shows sales by customer and by cashier, and the cancelled bills', async () => {
    const s = await trade()
    expect(await s.run('customer-sales', ALL)).toEqual([
      { customerName: 'Latha', invoiceCount: 2, totalAmount: 1650, due: 1200, lastVisit: '2026-11-14' },
      { customerName: 'Walk-in', invoiceCount: 1, totalAmount: 950, due: 0, lastVisit: '2026-10-05' },
    ])
    expect(await s.run('staff-cashiers', ALL)).toEqual([
      { cashier: 'Anu', invoiceCount: 2, totalAmount: 1400, discount: 0, averageBill: 700, itemsPerBill: 1.5 },
      { cashier: 'Sneha', invoiceCount: 1, totalAmount: 1200, discount: 0, averageBill: 1200, itemsPerBill: 1 },
    ])
    expect(await s.run('staff-cancelled', ALL)).toEqual([{ billNo: 'INV-A-2627-00003', date: '2026-10-05', amount: 450, cashier: 'Anu', reason: 'Wrong size' }])
  })
})

describe('customers who owe', () => {
  it('puts each debt in its age column, payments settling the oldest first', async () => {
    const s = await trade()
    await saveBill(s.ctx, s.admin, { lines: [{ productId: s.ribbon, quantity: 10, unitPrice: 10 }], paymentMethod: 'credit', customerId: s.latha })
    await receivePayment(s.ctx, s.admin, s.latha, { amount: 500, method: 'cash' })
    expect(await s.run('customer-dues', ALL)).toEqual([
      { customerName: 'Latha', phone: '9847012345', totalDue: 800, days0to30: 100, days31to60: 700, days61to90: 0, over90: 0, bills: 2, oldestBill: '2026-10-05' },
    ])
    await receivePayment(s.ctx, s.admin, s.latha, { amount: 800, method: 'upi' })
    expect(await s.run('customer-dues', ALL)).toEqual([])
  })
})

describe('stock reports', () => {
  it('values the stock, lists what is low, and follows each product through the range', async () => {
    const s = await trade()
    const value = await s.run('stock-value', ALL)
    expect(value.find((row) => row.productName === 'Kurti')).toEqual({ productName: 'Kurti', categoryName: 'Dresses', stockQty: 7, purchasePrice: 300, valueAtCost: 2100, valueAtPrice: 3150 })
    expect((await s.run('stock-low', ALL)).map((row) => [row.productName, row.stockQty, row.lowStockThreshold])).toEqual([['Saree', 2, 2]])
    // The cancelled bill took one Kurti out and put it back: sold shows the two that stayed sold.
    expect((await s.run('stock-movement', FIRST)).find((row) => row.productName === 'Kurti')).toMatchObject({ sold: 2, closing: 8 })
    expect((await s.run('stock-movement', { from: '2026-11-14', to: '2026-11-14' })).find((row) => row.productName === 'Kurti')).toMatchObject({ opening: 8, sold: 1, closing: 7 })
  })

  it('counts all stock taken out without a sale as lost, at cost', async () => {
    const s = await trade()
    await adjustStock(s.ctx, s.admin, s.kurti, -2, 'Damaged')
    await adjustStock(s.ctx, s.admin, s.ribbon, -3, 'Used in the shop')
    const lost = await s.run('stock-wastage', ALL)
    expect(lost).toEqual([
      { date: '2026-11-14', productName: 'Kurti', quantity: 2, reason: 'Damaged', valueAtCost: 600 },
      { date: '2026-11-14', productName: 'Ribbon', quantity: 3, reason: 'Used in the shop', valueAtCost: 12 },
    ])
    expect(await wastageValue(s.ctx, ALL)).toBe(612)
  })
})

describe('sales for the profit report', () => {
  it('gives sales, the GST in them and the cost of what was sold', async () => {
    const s = await trade()
    expect(await salesForProfit(s.ctx, ALL)).toEqual({ bills: 3, sales: 2600, tax: 192.86, costOfGoods: 1820, linesWithoutCost: 0 })
  })
})

describe('supplier reports', () => {
  it('list purchases, what is owed and what was paid', async () => {
    const s = await shop()
    const supplier = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles', phone: '9847000000', paymentDays: 15 })
    await savePurchase(s.ctx, s.admin, { supplierId: supplier, billNumber: 'KT-9', lines: [{ productId: s.kurti, quantity: 10, cost: 300 }], amountPaid: 1000, paymentMethod: 'upi' })
    await paySupplier(s.ctx, s.admin, supplier, { amount: 500, method: 'cash' })
    const day = '2026-10-05'
    const range = { from: day, to: day }
    // 3000 + 5% GST = 3150.
    expect(await REPORTS.find((r) => r.id === 'supplier-purchases')!.run(s.ctx, range)).toEqual([{ date: day, supplierName: 'Kochi Textiles', billNo: 'KT-9', taxableAmount: 3000, gstAmount: 150, totalAmount: 3150, paid: 1000 }])
    expect(await REPORTS.find((r) => r.id === 'supplier-owed')!.run(s.ctx, range)).toMatchObject([{ supplierName: 'Kochi Textiles', balance: 1650, dueDate: '2026-10-20' }])
    const paid = await REPORTS.find((r) => r.id === 'supplier-payments')!.run(s.ctx, range)
    expect(paid.map((row) => [row.paymentMethod, row.amount, row.billNo])).toEqual([['upi', 1000, 'KT-9'], ['cash', 500, '']])
  })
})

describe('monthly profit', () => {
  it('is sales without GST less cost of goods, stock lost and expenses, month by month', async () => {
    const s = await trade()
    // November: one Kurti sold (450 holds 21.43 GST; cost 300), two damaged (600), rent 50 from the owner's pocket.
    await adjustStock(s.ctx, s.admin, s.kurti, -2, 'Damaged')
    await addExpense(s.ctx, s.admin, { category: 'Rent', amount: 50, paidFrom: 'owner' })
    const rows = await REPORTS.find((r) => r.id === 'profit-monthly')!.run(s.ctx, { from: '2026-10-01', to: '2026-11-30' })
    expect(rows).toEqual([
      { period: '2026-10', netSales: 1978.57, costOfGoods: 1520, stockLost: 0, expenses: 0, salaries: 0, profit: 458.57, note: '' },
      { period: '2026-11', netSales: 428.57, costOfGoods: 300, stockLost: 600, expenses: 50, salaries: 0, profit: -521.43, note: '' },
    ])
    expect(await profitOf(s.ctx, { from: '2026-10-01', to: '2026-11-30' })).toMatchObject({ netSales: 2407.14, profit: -62.86 })
  })

  it('takes a return off the sales and off the cost', async () => {
    const s = await shop()
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash' })
    await createSalesReturn(s.ctx, s.admin, { invoiceId: bill.id, lines: [{ invoiceItemId: bill.lines[0].id, quantity: 1 }], refundMethod: 'cash' })
    expect(await profitOf(s.ctx, { from: '2026-10-05', to: '2026-10-05' })).toMatchObject({ netSales: 428.57, costOfGoods: 300, profit: 128.57 })
    expect(await REPORTS.find((r) => r.id === 'gst-returns')!.run(s.ctx, { from: '2026-10-05', to: '2026-10-05' })).toMatchObject([{ creditNote: 'CN-A-2627-00001', billNo: bill.number, gstSlab: 5, taxableAmount: 428.57, gstAmount: 21.43, totalValue: 450 }])
  })

  it('cuts months to the range', () => {
    expect(monthsOf({ from: '2026-12-15', to: '2027-02-03' })).toEqual([
      { month: '2026-12', from: '2026-12-15', to: '2026-12-31' }, { month: '2027-01', from: '2027-01-01', to: '2027-01-31' }, { month: '2027-02', from: '2027-02-01', to: '2027-02-03' },
    ])
  })
})

describe('expiry from purchases', () => {
  it('keeps the batch of a purchase line for the expiry report and drops it when the purchase is cancelled', async () => {
    const s = await shop()
    const supplier = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles' })
    const purchase = await savePurchase(s.ctx, s.admin, { supplierId: supplier, lines: [{ productId: s.ribbon, quantity: 20, cost: 4, batchNo: 'B7', expiryDate: '2026-10-20' }] })
    const expiry = () => REPORTS.find((r) => r.id === 'stock-expiry')!.run(s.ctx, { from: '', to: '' })
    expect(await expiry()).toMatchObject([{ productName: 'Ribbon', batch: 'B7', expiryDate: '2026-10-20', daysLeft: 15, quantity: 20, valueAtCost: 80 }])
    await cancelPurchase(s.ctx, s.admin, purchase.id, 'Entered twice')
    expect(await expiry()).toEqual([])
  })
})
