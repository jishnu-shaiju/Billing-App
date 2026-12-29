import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { gstinCheckChar } from '@shop/core/gstin'
import { DEFAULT_TALLY_LEDGERS } from '@shop/core/tally'
import {
  addExpense, aiExport, aiQuestions, B2B_REPORT, businessReport, cancelBill, cancelSupplierPayment, createCategory, createCustomer, createProduct, createSalesReturn, createSupplier, deleteSavedReport, documentSeries,
  getTallyOptions, gstPack, gstPackFile, listSavedReports, markSavedReportRun, monthEndPack, MONTH_PACK_REPORTS, paySupplier, receivePayment, REPORTS, reversePayment, savedReportFile, savedReportsDue, savePurchase, saveBill,
  saveReport, saveSettings, saveTallyOptions, searchActivity, shopContext, tallyData, tallyExport, Users,
  type Actor, type Ctx, type ReportRange,
} from '../src/index'
import { freshDatabase } from './helpers'

const DAY = 86_400_000
const GSTIN = `32ABCDE1234F1Z${gstinCheckChar('32ABCDE1234F1Z')}`
const OCTOBER: ReportRange = { from: '2026-10-01', to: '2026-10-31' }

async function shop() {
  let clock = new Date(2026, 9, 5, 10, 0, 0).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashier: Actor = { id: await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' }), name: 'Anu' }
  await saveSettings(ctx, admin, { storeName: 'Sneha Dresses', gstNumber: '32AAAAA0000A1Z5', roundOff: true })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 449.5, purchasePrice: 300, gstRate: 5, openingStock: 20, barcode: 'K1', hsn: '6204' })
  const saree = await createProduct(ctx, admin, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 5, barcode: 'S1', hsn: '5208' })
  const ribbon = await createProduct(ctx, admin, { name: 'Ribbon', categoryId: dresses, sellingPrice: 10, purchasePrice: 4, unit: 'Mtr', openingStock: 50, barcode: 'R1' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '9847012345', creditLimit: 5000 })
  const boutique = await createCustomer(ctx, admin, { name: 'Meera Boutique', phone: '9847055555', gstin: GSTIN, creditLimit: 50000 })
  const mills = await createSupplier(ctx, admin, { name: 'Kannur Mills' })
  return { ctx, admin, cashier, kurti, saree, ribbon, latha, boutique, mills, wait: (ms: number) => { clock += ms } }
}

/** A month of trade in October 2026: bills of every kind, a return, a purchase, money in and out, an expense. */
async function trade() {
  const s = await shop()
  const first = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 3, unitPrice: 449.5 }, { productId: s.ribbon, quantity: 5, unitPrice: 10 }], paymentMethod: 'cash', amountReceived: 1500 })
  await saveBill(s.ctx, s.admin, { lines: [{ productId: s.saree, quantity: 2, unitPrice: 1200 }, { productId: s.kurti, quantity: 1, unitPrice: 449.5 }], paymentMethod: 'credit', customerId: s.boutique })
  await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'split', payments: [{ method: 'cash', amount: 500 }, { method: 'upi', amount: 700 }] })
  await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 449.5 }], paymentMethod: 'cash', amountReceived: 400, customerId: s.latha })
  const wrong = await saveBill(s.ctx, s.cashier, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 449.5 }], paymentMethod: 'upi' })
  await cancelBill(s.ctx, s.admin, wrong.id, 'Wrong size')
  s.wait(DAY)
  await createSalesReturn(s.ctx, s.admin, { invoiceId: first.id, lines: [{ invoiceItemId: first.lines[0].id, quantity: 1 }], refundMethod: 'cash', reason: 'Too small' })
  await savePurchase(s.ctx, s.admin, { supplierId: s.mills, billNumber: 'KM/77', lines: [{ productId: s.kurti, quantity: 10, cost: 300 }, { productId: s.saree, quantity: 2, cost: 900 }], amountPaid: 1000, paymentMethod: 'bank' })
  s.wait(DAY)
  await paySupplier(s.ctx, s.admin, s.mills, { amount: 2000, method: 'upi', reference: 'UTR9' })
  const mistake = await paySupplier(s.ctx, s.admin, s.mills, { amount: 50, method: 'cash' })
  await cancelSupplierPayment(s.ctx, s.admin, mistake.id, 'Typed twice')
  await receivePayment(s.ctx, s.admin, s.latha, { amount: 300, method: 'upi' })
  const twice = await receivePayment(s.ctx, s.admin, s.latha, { amount: 75, method: 'cash' })
  await reversePayment(s.ctx, s.admin, twice.id, 'Entered twice')
  await addExpense(s.ctx, s.admin, { category: 'Rent', amount: 5000, paidFrom: 'bank', note: 'October' })
  s.wait(40 * DAY)
  return s
}

const sum = (rows: object[], key: string) => Math.round(rows.reduce((total: number, row) => total + (Number((row as Record<string, unknown>)[key]) || 0), 0) * 100) / 100
const report = (ctx: Ctx, id: string, range: ReportRange) => REPORTS.find((entry) => entry.id === id)!.run(ctx, range)
const sheetsOf = (bytes: Uint8Array) => {
  const files = unzipSync(bytes)
  const names = [...strFromU8(files['xl/workbook.xml']).matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1])
  return { names, text: (at: number) => strFromU8(files[`xl/worksheets/sheet${at + 1}.xml`]) }
}

describe('GST filing pack', () => {
  it('has the same sales as the GST by rate report and the same credit notes as the sales returns report', async () => {
    const s = await trade()
    const pack = await gstPack(s.ctx, OCTOBER)
    const byRate = await report(s.ctx, 'gst-rates', OCTOBER)
    expect(byRate.length).toBe(3)
    for (const row of byRate) {
      const mine = pack.sales.find((line) => line.rate === row.gstSlab)!
      expect(mine.taxable).toBe(row.taxableAmount)
      expect(Math.round((mine.cgst + mine.sgst + mine.igst) * 100)).toBe(Math.round(Number(row.gstAmount) * 100))
      expect(mine.cgst).toBe(row.cgst)
      expect(mine.sgst).toBe(row.sgst)
    }
    expect(sum(pack.sales, 'taxable')).toBe(sum(byRate, 'taxableAmount'))
    const back = await report(s.ctx, 'gst-returns', OCTOBER)
    expect(sum(pack.returns, 'taxable')).toBe(sum(back, 'taxableAmount'))
    expect(sum(pack.returns, 'cgst') + sum(pack.returns, 'sgst')).toBeCloseTo(sum(back, 'gstAmount'), 2)
    // The 3B summary, the B2C sheet and the HSN sheet are sales less credit notes.
    expect(sum(pack.summary.byRate, 'taxable')).toBeCloseTo(sum(byRate, 'taxableAmount') - sum(back, 'taxableAmount'), 2)
    expect(sum(pack.hsn, 'taxable')).toBeCloseTo(sum(pack.summary.byRate, 'taxable'), 2)
    expect(sum(pack.b2cs, 'taxable') + sum(pack.b2b, 'taxable')).toBeCloseTo(sum(pack.summary.byRate, 'taxable'), 2)
    expect(pack.summary.taxable + pack.summary.nilRated).toBeCloseTo(sum(pack.summary.byRate, 'taxable'), 2)
  })

  it('lists bills to a GSTIN one line per rate, with the place of supply', async () => {
    const s = await trade()
    const pack = await gstPack(s.ctx, OCTOBER)
    expect(pack.b2b).toHaveLength(2)
    expect(pack.b2b[0]).toMatchObject({ gstin: GSTIN, name: 'Meera Boutique', invoiceNumber: 'INV-A-2627-00002', date: '2026-10-05', invoiceValue: 2850, placeOfSupply: '32-Kerala', rate: 5, igst: 0 })
    expect(pack.b2b[1]).toMatchObject({ rate: 12, taxable: 2142.86, cgst: 128.57, sgst: 128.57 })
    const rows = await B2B_REPORT.run(s.ctx, OCTOBER)
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ gstin: GSTIN, customerName: 'Meera Boutique', invoiceNumber: 'INV-A-2627-00002', gstSlab: 12, taxableAmount: 2142.86, cgst: 128.57, sgst: 128.57, igst: 0 })
    expect(await B2B_REPORT.run(s.ctx, { from: '2026-11-01', to: '2026-11-30' })).toEqual([])
    expect(pack.cdnr).toEqual([])
    expect(pack.gstin).toBe('32AAAAA0000A1Z5')
  })

  it('puts a bill marked for another state under IGST', async () => {
    const s = await trade()
    await s.ctx.db.run("UPDATE invoices SET igst = 1 WHERE number = 'INV-A-2627-00002'")
    const pack = await gstPack(s.ctx, OCTOBER)
    expect(pack.b2b[1]).toMatchObject({ rate: 12, cgst: 0, sgst: 0, igst: 257.14 })
    expect(pack.summary.igst).toBeCloseTo(257.14 + pack.b2b[0].igst, 2)
    const byRate = await report(s.ctx, 'gst-rates', OCTOBER)
    expect(sum(pack.sales, 'cgst') + sum(pack.sales, 'sgst') + sum(pack.sales, 'igst')).toBeCloseTo(sum(byRate, 'gstAmount'), 2)
  })

  it('counts the documents issued by series, cancelled ones too', async () => {
    const s = await trade()
    const pack = await gstPack(s.ctx, OCTOBER)
    expect(pack.docs).toEqual([
      { kind: 'Invoices for outward supply', from: 'INV-A-2627-00001', to: 'INV-A-2627-00005', total: 5, cancelled: 1 },
      { kind: 'Credit Note', from: 'CN-A-2627-00001', to: 'CN-A-2627-00001', total: 1, cancelled: 0 },
    ])
    expect(documentSeries('Bills', [{ number: 'B-9', cancelled: 0 }, { number: 'A-2', cancelled: 1 }, { number: 'A-10', cancelled: 0 }, { number: 'odd', cancelled: 0 }])).toEqual([
      { kind: 'Bills', from: 'A-2', to: 'A-10', total: 2, cancelled: 1 },
      { kind: 'Bills', from: 'B-9', to: 'B-9', total: 1, cancelled: 0 },
      { kind: 'Bills', from: 'odd', to: 'odd', total: 1, cancelled: 0 },
    ])
  })

  it('is one workbook with a sheet that ties it to the reports', async () => {
    const s = await trade()
    const file = await gstPackFile(s.ctx, OCTOBER)
    expect(file.fileName).toBe('GST-filing-pack_2026-10-01_to_2026-10-31.xlsx')
    const book = sheetsOf(file.bytes)
    expect(book.names).toEqual(['3B summary', 'b2b', 'b2cs', 'cdnr', 'hsn', 'docs', 'check'])
    expect(book.text(1)).toContain(GSTIN)
    expect(book.text(4)).toContain('6204')
    expect(book.text(6)).toContain(String(sum(file.pack.sales, 'taxable')))
    expect(book.text(0)).toContain('Sneha Dresses')
  })

  it('refuses dates that make no sense', async () => {
    const s = await shop()
    await expect(gstPack(s.ctx, { from: '2026-10-31', to: '2026-10-01' })).rejects.toThrow('The first date must not be after the last date.')
    await expect(gstPack(s.ctx, { from: '2025-01-01', to: '2026-10-01' })).rejects.toThrow('Choose at most a year at a time.')
    await expect(gstPack(s.ctx, { from: 'x', to: '2026-10-01' })).rejects.toThrow('Choose the dates.')
    expect((await gstPack(s.ctx, OCTOBER)).sales).toEqual([])
  })
})

describe('Tally export', () => {
  it('writes vouchers that all balance', async () => {
    const s = await trade()
    for (const options of [undefined, { sales: 'bill', parties: 'one' }]) {
      const out = await tallyExport(s.ctx, OCTOBER, options)
      expect(out.build.vouchers.length).toBeGreaterThan(4)
      for (const voucher of out.build.vouchers) {
        const debits = voucher.entries.filter((entry) => entry.paise > 0).reduce((total, entry) => total + entry.paise, 0)
        const credits = voucher.entries.filter((entry) => entry.paise < 0).reduce((total, entry) => total - entry.paise, 0)
        expect(`${voucher.type} ${voucher.number}: ${debits}`).toBe(`${voucher.type} ${voucher.number}: ${credits}`)
        expect(debits).toBeGreaterThan(0)
      }
      expect(out.build.warnings).toEqual([])
    }
  })

  it('has every bill, credit note, purchase and payment once, and leaves out what was cancelled', async () => {
    const s = await trade()
    const { data, leftOut } = await tallyData(s.ctx, OCTOBER)
    expect(data.sales.map((sale) => sale.number)).toEqual(['INV-A-2627-00001', 'INV-A-2627-00002', 'INV-A-2627-00003', 'INV-A-2627-00004'])
    expect(data.sales[0]).toMatchObject({ day: '2026-10-05', total: 1399, roundOff: 0.5, customer: null, paid: [{ method: 'cash', amount: 1399 }] })
    expect(data.sales[1]).toMatchObject({ customer: 'Meera Boutique', paid: [] })
    expect(data.sales[2].paid).toEqual([{ method: 'cash', amount: 500 }, { method: 'upi', amount: 700 }])
    expect(data.sales[3]).toMatchObject({ total: 899, paid: [{ method: 'cash', amount: 400 }], customer: 'Latha' })
    expect(data.returns).toHaveLength(1)
    expect(data.returns[0]).toMatchObject({ number: 'CN-A-2627-00001', day: '2026-10-06', customer: null, dueAdjusted: 0, exchange: 0 })
    expect(data.returns[0].refunded).toEqual([{ method: 'cash', amount: data.returns[0].total }])
    expect(data.purchases).toHaveLength(1)
    expect(data.purchases[0]).toMatchObject({ day: '2026-10-06', total: 5166, supplier: 'Kannur Mills' })
    expect(data.purchases[0].number).toMatch(/^KM\/77\/.{6}$/)
    // A bank transfer goes to a bank ledger, not to cash. The payment typed twice and its cancelling entry are both left out.
    expect(data.payments.map((row) => [row.party, row.amount, row.method, row.day])).toEqual([['Kannur Mills', 1000, 'cheque', '2026-10-06'], ['Kannur Mills', 2000, 'upi', '2026-10-07']])
    expect(data.receipts.map((row) => [row.party, row.amount, row.method])).toEqual([['Latha', 300, 'upi']])
    expect(leftOut).toBe(0)
    const out = await tallyExport(s.ctx, OCTOBER, { sales: 'bill', parties: 'each' })
    expect(out.build.counts).toEqual({ Sales: 4, 'Credit Note': 1, Purchase: 1, Receipt: 1, Payment: 2 })
    expect(out.build.totals.sales).toBe(1399 + 2850 + 1200 + 899)
    const xml = strFromU8(out.vouchersFile.bytes)
    expect(xml.match(/<VOUCHER /g)).toHaveLength(9)
    expect(xml).toContain('<LEDGERNAME>Meera Boutique</LEDGERNAME>')
    expect(strFromU8(out.ledgersFile.bytes)).toContain('<LEDGER NAME="Output CGST 2.5%" ACTION="Create">')
    expect(out.vouchersFile.fileName).toBe('Tally-2-vouchers_2026-10-01_to_2026-10-31.xml')
    // One voucher per day by default.
    expect((await tallyExport(s.ctx, OCTOBER)).build.counts.Sales).toBe(1)
  })

  it('remembers the ledger names', async () => {
    const s = await trade()
    expect(await getTallyOptions(s.ctx)).toEqual({ sales: 'day', parties: 'each', ledgers: DEFAULT_TALLY_LEDGERS })
    await saveTallyOptions(s.ctx, s.admin, { sales: 'bill', parties: 'one', ledgers: { cash: 'Cash in hand', upi: 'SBI UPI 4471' } })
    const saved = await getTallyOptions(s.ctx)
    expect(saved).toMatchObject({ sales: 'bill', parties: 'one' })
    expect(saved.ledgers).toEqual({ ...DEFAULT_TALLY_LEDGERS, cash: 'Cash in hand', upi: 'SBI UPI 4471' })
    const out = await tallyExport(s.ctx, OCTOBER)
    expect(out.build.ledgers.map((ledger) => ledger.name)).toContain('SBI UPI 4471')
    expect(out.build.ledgers.map((ledger) => ledger.name)).not.toContain('Meera Boutique')
    expect(out.build.counts.Sales).toBe(4)
    await saveTallyOptions(s.ctx, s.admin, { ...saved, ledgers: { ...saved.ledgers, upi: 'Federal UPI' } })
    expect((await getTallyOptions(s.ctx)).ledgers.upi).toBe('Federal UPI')
    expect(await s.ctx.db.all("SELECT id FROM tally_choices WHERE key = 'ledger.upi'")).toHaveLength(1)
    await expect(saveTallyOptions(s.ctx, s.admin, { ledgers: { cash: 'Bank', upi: 'bank' } })).rejects.toThrow('Two ledgers have the same name. Give each its own name.')
    expect((await searchActivity(s.ctx, { area: 'reports' })).length).toBe(2)
  })
})

describe('month-end pack', () => {
  it('is a zip with every file, and each one opens', async () => {
    const s = await trade()
    const pack = await monthEndPack(s.ctx, '2026-10')
    expect(pack.fileName).toBe('Month-end-pack_2026-10-01_to_2026-10-31.zip')
    expect(pack.files).toEqual([
      '01-Sales-by-day.xlsx', '02-GST-by-rate.xlsx', '03-HSN-summary.xlsx', '04-Sales-returns.xlsx', '05-Purchases.xlsx', '06-Expenses-by-category.xlsx', '07-Expenses-one-by-one.xlsx', '08-Monthly-profit.xlsx',
      '09-Customer-dues.xlsx', '10-Supplier-dues.xlsx', '11-Stock-value.xlsx', '12-GST-filing-pack_2026-10-01_to_2026-10-31.xlsx', '13-Tally-1-ledgers_2026-10-01_to_2026-10-31.xml', '14-Tally-2-vouchers_2026-10-01_to_2026-10-31.xml', 'Read-me.txt',
    ])
    const inside = unzipSync(pack.zip)
    expect(Object.keys(inside).sort()).toEqual(pack.files.map((name) => `Month-end-pack_2026-10-01_to_2026-10-31/${name}`).sort())
    const open = (name: string) => inside[`Month-end-pack_2026-10-01_to_2026-10-31/${name}`]
    for (const name of pack.files.filter((file) => file.endsWith('.xlsx'))) expect(sheetsOf(open(name)).names.length).toBeGreaterThan(0)
    expect(sheetsOf(open('01-Sales-by-day.xlsx')).text(0)).toContain('2026-10-05')
    expect(sheetsOf(open('05-Purchases.xlsx')).text(0)).toContain('Kannur Mills')
    expect(sheetsOf(open('06-Expenses-by-category.xlsx')).text(0)).toContain('Rent')
    expect(sheetsOf(open('09-Customer-dues.xlsx')).text(0)).toContain('Meera Boutique')
    expect(sheetsOf(open('10-Supplier-dues.xlsx')).text(0)).toContain('Kannur Mills')
    expect(sheetsOf(open('11-Stock-value.xlsx')).text(0)).toContain('Kurti')
    expect(strFromU8(open('14-Tally-2-vouchers_2026-10-01_to_2026-10-31.xml'))).toContain('<ENVELOPE>')
    expect(strFromU8(open('Read-me.txt'))).toContain('Sneha Dresses, GSTIN 32AAAAA0000A1Z5')
    expect(pack.vouchers).toBeGreaterThan(0)
    expect(MONTH_PACK_REPORTS.every((item) => REPORTS.some((entry) => entry.id === item.id))).toBe(true)
  })

  it('still opens for a month with nothing in it, without Tally files', async () => {
    const s = await shop()
    const pack = await monthEndPack(s.ctx, '2026-08')
    expect(pack.files).toHaveLength(13)
    expect(pack.files).not.toContain('13-Tally-1-ledgers_2026-08-01_to_2026-08-31.xml')
    expect(sheetsOf(unzipSync(pack.zip)['Month-end-pack_2026-08-01_to_2026-08-31/01-Sales-by-day.xlsx']).text(0)).toContain('Nothing recorded')
    await expect(monthEndPack(s.ctx, 'October')).rejects.toThrow('Choose the month.')
  })
})

describe('AI export', () => {
  it('has the figures and the questions, and no names or phone numbers of people', async () => {
    const s = await trade()
    const out = await aiExport(s.ctx, OCTOBER)
    expect(out.fileName).toBe('AI-export_2026-10-01_to_2026-10-31.md')
    expect(out.text).toContain('# Shop business report: 2026-10-01 to 2026-10-31')
    expect(out.text).toContain('## Sales by day')
    expect(out.text).toContain('Kurti')
    expect(out.text).toContain('Kannur Mills')
    expect(out.text).toContain('## Questions to ask')
    expect(out.text).toContain('Which customer codes bought less')
    expect(out.text).toContain('C-0002')
    for (const secret of ['Latha', 'Meera', '9847012345', 'Anu', 'Sneha', GSTIN, 'elivery']) expect(out.text).not.toContain(secret)
    expect(aiQuestions().flatMap((group) => group.questions).length).toBe(12)
    expect(strFromU8(out.bytes)).toBe(out.text)
  })

  it('adds the period up the same way the reports do', async () => {
    const s = await trade()
    const built = await businessReport(s.ctx, OCTOBER)
    const daily = await report(s.ctx, 'sales-daily', OCTOBER)
    expect(built.current.bills).toBe(4)
    expect(built.current.sales).toBe(sum(daily, 'totalAmount'))
    expect(built.current.tax).toBe(sum(daily, 'totalTax'))
    expect(built.current.returns).toBe(450)
    expect(built.current.netSales).toBe(built.current.sales - 450)
    expect(built.current).toMatchObject({ walkInBills: 2, customerBills: 2 })
    expect(built.previous.bills).toBe(0)
    expect(built.sales.byDay).toHaveLength(31)
    expect(built.sales.byDay[4]).toMatchObject({ date: '2026-10-05', weekday: 'Monday', bills: 4 })
    expect(built.sales.byWeekday.reduce((total, row) => total + row.days, 0)).toBe(31)
    expect(built.customers).toMatchObject({ uniqueCustomers: 2, newCustomers: 2, returningCustomers: 0 })
    expect(built.customers.credit.customers).toBe(2)
    expect(built.purchases).toMatchObject({ bills: 1, amount: 5166 })
    expect(built.purchases.supplierDues.total).toBe(5166 - 3000)
    expect(built.staff.people.map((person) => [person.code, person.bills])).toEqual([['S-01', 2], ['S-02', 2]])
    expect(built.returns.reasons).toEqual([{ reason: 'Too small', count: 1 }])
  })
})

describe('saved reports', () => {
  it('keeps a report under a name and builds its file again', async () => {
    const s = await trade()
    const saved = await saveReport(s.ctx, s.admin, { name: '  Last month  by day ', reportId: 'sales-daily', preset: 'lastMonth' })
    expect(saved).toMatchObject({ name: 'Last month by day', reportId: 'sales-daily', reportTitle: 'Sales by day', preset: 'lastMonth', schedule: 'none', format: 'xlsx', lastRunAt: null, userName: 'Sneha' })
    // The clock now stands in the middle of November 2026.
    const file = await savedReportFile(s.ctx, saved)
    expect(file.fileName).toBe('Last-month-by-day_2026-10-01_to_2026-10-31.xlsx')
    expect(file.range).toEqual(OCTOBER)
    expect(file.rows).toHaveLength(1)
    expect(sheetsOf(file.bytes).text(0)).toContain('Sneha Dresses: Sales by day')
    const csv = await saveReport(s.ctx, s.admin, { name: 'Stock now', reportId: 'stock-value', preset: 'today', format: 'csv' })
    const now = await savedReportFile(s.ctx, csv)
    expect(now.fileName).toMatch(/^Stock-now_2026-11-\d\d\.csv$/)
    expect(strFromU8(now.bytes)).toContain('"Kurti"')
    expect((await listSavedReports(s.ctx)).map((row) => row.name)).toEqual(['Last month by day', 'Stock now'])
    const changed = await saveReport(s.ctx, s.admin, { name: 'Last month by day', reportId: 'sales-daily', preset: 'thisMonth' }, saved.id)
    expect(changed).toMatchObject({ id: saved.id, preset: 'thisMonth' })
    await deleteSavedReport(s.ctx, s.admin, csv.id)
    expect((await listSavedReports(s.ctx)).map((row) => row.name)).toEqual(['Last month by day'])
    expect((await s.ctx.db.all('SELECT id FROM saved_reports')).length).toBe(2)
    // The name is free again once its report is removed.
    await saveReport(s.ctx, s.admin, { name: 'stock NOW', reportId: 'stock-low', preset: 'today' })
    expect((await searchActivity(s.ctx, { area: 'reports' })).length).toBe(5)
  })

  it('says what is wrong in plain words', async () => {
    const s = await shop()
    const good = { name: 'Daily', reportId: 'sales-daily', preset: 'today' as const }
    await saveReport(s.ctx, s.admin, good)
    await expect(saveReport(s.ctx, s.admin, { ...good, name: ' ' })).rejects.toThrow('Give the saved report a name.')
    await expect(saveReport(s.ctx, s.admin, { ...good, name: 'Other', reportId: 'nope' })).rejects.toThrow('Choose a report to save.')
    await expect(saveReport(s.ctx, s.admin, { ...good, name: 'Other', preset: 'someday' as never })).rejects.toThrow('Choose a date range for the saved report.')
    await expect(saveReport(s.ctx, s.admin, { ...good, name: 'Other', schedule: 'hourly' as never })).rejects.toThrow('Choose how often to save the report.')
    await expect(saveReport(s.ctx, s.admin, { ...good, name: 'Other', format: 'pdf' as never })).rejects.toThrow('Choose Excel or CSV.')
    await expect(saveReport(s.ctx, s.admin, { ...good, name: 'DAILY' })).rejects.toThrow('A saved report named DAILY already exists.')
    await expect(saveReport(s.ctx, s.admin, good, '00000000-0000-7000-8000-000000000000')).rejects.toThrow('That saved report no longer exists.')
    await expect(deleteSavedReport(s.ctx, s.admin, '00000000-0000-7000-8000-000000000000')).rejects.toThrow('That saved report no longer exists.')
  })

  it('knows which scheduled reports are due: once a day, a week from Monday, a month', async () => {
    const s = await shop() // Monday 5 October 2026
    const daily = await saveReport(s.ctx, s.admin, { name: 'Daily', reportId: 'sales-daily', preset: 'yesterday', schedule: 'daily' })
    const weekly = await saveReport(s.ctx, s.admin, { name: 'Weekly', reportId: 'sales-daily', preset: 'lastWeek', schedule: 'weekly' })
    const monthly = await saveReport(s.ctx, s.admin, { name: 'Monthly', reportId: 'gst-rates', preset: 'lastMonth', schedule: 'monthly' })
    await saveReport(s.ctx, s.admin, { name: 'By hand', reportId: 'sales-daily', preset: 'today' })
    const due = async () => (await savedReportsDue(s.ctx)).map((row) => row.name)
    expect(await due()).toEqual(['Daily', 'Monthly', 'Weekly'])
    for (const saved of [daily, weekly, monthly]) await markSavedReportRun(s.ctx, saved.id, `${saved.name}.xlsx`, null)
    expect(await due()).toEqual([])
    expect((await listSavedReports(s.ctx))[0]).toMatchObject({ name: 'By hand', lastRunAt: null })
    s.wait(DAY)
    expect(await due()).toEqual(['Daily'])
    // A failure is noted, and the report stays due.
    await markSavedReportRun(s.ctx, daily.id, null, 'The phone is full.')
    expect(await due()).toEqual(['Daily'])
    expect((await listSavedReports(s.ctx)).find((row) => row.id === daily.id)).toMatchObject({ lastError: 'The phone is full.', lastFile: 'Daily.xlsx' })
    await markSavedReportRun(s.ctx, daily.id, 'Daily-2.xlsx', null)
    expect((await listSavedReports(s.ctx)).find((row) => row.id === daily.id)).toMatchObject({ lastError: null, lastFile: 'Daily-2.xlsx' })
    s.wait(6 * DAY) // the next Monday
    expect(await due()).toEqual(['Daily', 'Weekly'])
    s.wait(21 * DAY) // 2 November
    expect(await due()).toEqual(['Daily', 'Monthly', 'Weekly'])
  })
})
