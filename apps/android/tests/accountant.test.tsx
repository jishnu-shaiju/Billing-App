import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { createCategory, createCustomer, createProduct, createSupplier, getTallyOptions, listSavedReports, saveBill, savePurchase, saveReport, saveSettings, type Actor } from '@shop/data'
import { writeDueSavedReports } from '../src/flows/accountantFiles'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import { AccountantFiles } from '../src/screens/AccountantFiles'
import { Reports } from '../src/screens/Reports'
import type { Session } from '../src/screens/Main'
import { fakePhone } from './fakePlatform'

async function shopWithTrade() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const actor: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, actor, { storeName: 'Sneha Dresses', roundOff: false })
  const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, actor, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1', hsn: '6204' })
  const saree = await createProduct(shop.ctx, actor, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 4, barcode: 'S1', hsn: '5208' })
  const latha = await createCustomer(shop.ctx, actor, { name: 'Latha', phone: '9847012345', creditLimit: 5000 })
  const mills = await createSupplier(shop.ctx, actor, { name: 'Kannur Mills' })
  await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash', amountReceived: 900 })
  await saveBill(shop.ctx, actor, { lines: [{ productId: saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'credit', customerId: latha })
  await savePurchase(shop.ctx, actor, { supplierId: mills, billNumber: 'KM/1', lines: [{ productId: kurti, quantity: 5, cost: 300 }] })
  const session = { shop, user: first.user, actor, go: () => undefined } as unknown as Session
  return { phone, shop, actor, session }
}

const month = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}` }

describe('Files for the accountant', () => {
  it('sends the GST pack, the Tally files with remembered names, the month-end pack and the AI file', async () => {
    const user = userEvent.setup()
    const { phone, shop, session } = await shopWithTrade()
    render(<LangProvider><AccountantFiles session={session} onBack={() => undefined} /></LangProvider>)
    await user.selectOptions(screen.getByLabelText('Dates'), 'thisMonth')

    await user.click(screen.getByRole('button', { name: /GST filing pack/ }))
    await screen.findByText(/GST-filing-pack_.*\.xlsx is ready to send\./)
    const gst = phone.shared[0].tempName!
    expect(strFromU8(unzipSync(phone.temp.get(gst)!)['xl/workbook.xml'])).toContain('name="hsn"')

    await user.click(screen.getByRole('button', { name: /Tally files/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Tally files' })
    await within(sheet).findByText('Sales vouchers: 1')
    expect(within(sheet).getByText('Purchases: 1')).toBeTruthy()
    await user.selectOptions(within(sheet).getByLabelText('Sales vouchers'), 'bill')
    await within(sheet).findByText('Sales vouchers: 2')
    await user.click(within(sheet).getByLabelText('Change the ledger names'))
    const upi = within(sheet).getByLabelText('UPI')
    await user.clear(upi)
    await user.type(upi, 'SBI UPI')
    await user.click(within(sheet).getByRole('button', { name: 'Send the Tally files' }))
    await screen.findByText(/Tally_.*\.zip is ready to send\./)
    const tally = unzipSync(phone.temp.get(phone.shared[1].tempName!)!)
    expect(Object.keys(tally).filter((name) => name.endsWith('.xml'))).toHaveLength(2)
    expect(strFromU8(tally['Read-me.txt'])).toContain('3 vouchers')
    expect(await getTallyOptions(shop.ctx)).toMatchObject({ sales: 'bill', ledgers: { upi: 'SBI UPI' } })

    await user.click(screen.getByRole('button', { name: /File for an AI tool/ }))
    const questions = await screen.findByRole('dialog', { name: 'Questions to ask' })
    expect(within(questions).getByText(/Which customer codes bought less/)).toBeTruthy()
    await user.click(within(questions).getByRole('button', { name: 'Send the questions' }))
    await user.click(within(questions).getByRole('button', { name: 'Close' }))
    const ai = new TextDecoder().decode(phone.temp.get(phone.shared[2].tempName!))
    expect(ai).toContain('# Shop business report')
    expect(ai).not.toContain('Latha')
    expect(phone.shared[3].text).toContain('1. Compare this period with the period before')

    const field = screen.getByLabelText('Month') as HTMLInputElement
    await user.clear(field)
    await user.type(field, month())
    await user.click(screen.getByRole('button', { name: 'Send the month-end pack' }))
    await screen.findByText(/Month-end-pack_.*\.zip is ready to send\./)
    const pack = unzipSync(phone.temp.get(phone.shared[4].tempName!)!)
    const names = Object.keys(pack).map((name) => name.split('/')[1])
    expect(names).toContain('01-Sales-by-day.xlsx')
    expect(names).toContain('11-Stock-value.xlsx')
    expect(names).toContain('Read-me.txt')
    expect(phone.shared.map((file) => file.mimeType)).toEqual(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip', 'text/markdown', undefined, 'application/zip'])
  })

  it('is closed to a cashier without the reports permission', async () => {
    const { session } = await shopWithTrade()
    const cashier = { ...session, user: { ...session.user, role: 'Cashier', permissions: [] } } as unknown as Session
    render(<LangProvider><AccountantFiles session={cashier} onBack={() => undefined} /></LangProvider>)
    expect(screen.getByText('Only a Manager or the owner can open this.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /GST filing pack/ })).toBeNull()
  })
})

describe('Reports: compare, chart and saved reports', () => {
  it('compares with the period before, draws a chart, and saves the report to run again', async () => {
    const user = userEvent.setup()
    const { shop, session } = await shopWithTrade()
    render(<LangProvider><Reports session={session} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: /Sales by product/ }))
    await screen.findByRole('table')
    expect(screen.getByRole('img', { name: 'Chart: Sales' })).toBeTruthy()
    await user.click(screen.getByLabelText('Compare with the period before'))
    const totals = await screen.findByRole('table', { name: 'Compared with the period before' })
    expect(within(totals).getAllByText('2,100.00').length).toBe(1)
    expect(within(totals).getByText('Period before')).toBeTruthy()
    // Nothing was sold in the period before, so each line shows no earlier figure.
    expect(screen.getAllByRole('columnheader', { name: 'Change' }).length).toBe(2)

    await user.click(screen.getByRole('button', { name: 'Save this report' }))
    const sheet = await screen.findByRole('dialog', { name: 'Save this report' })
    const name = within(sheet).getByLabelText('Name')
    expect((name as HTMLInputElement).value).toBe('Sales by product, This month')
    await user.clear(name)
    await user.type(name, 'Best sellers')
    await user.selectOptions(within(sheet).getByLabelText('Write a file on its own'), 'daily')
    await user.click(within(sheet).getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved as Best sellers. It is at the top of Reports.')
    expect(await listSavedReports(shop.ctx)).toMatchObject([{ name: 'Best sellers', reportId: 'sales-products', preset: 'thisMonth', schedule: 'daily', format: 'xlsx' }])

    await user.click(screen.getByRole('button', { name: 'Back' }))
    const saved = await screen.findByRole('button', { name: /^Best sellers/ })
    await user.click(saved)
    expect(await screen.findByRole('heading', { name: 'Sales by product' })).toBeTruthy()
    expect((screen.getByLabelText('Dates') as HTMLSelectElement).value).toBe('thisMonth')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(await screen.findByRole('button', { name: 'Remove Best sellers' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Best sellers/ })).toBeNull())
    expect(await listSavedReports(shop.ctx)).toEqual([])
  })

  it('writes the scheduled files beside the backups once, and keeps what went wrong', async () => {
    const { phone, shop, actor } = await shopWithTrade()
    await saveReport(shop.ctx, actor, { name: 'Stock every day', reportId: 'stock-value', preset: 'today', schedule: 'daily', format: 'csv' })
    await saveReport(shop.ctx, actor, { name: 'By hand', reportId: 'sales-daily', preset: 'today' })
    expect(await writeDueSavedReports(shop)).toBe(1)
    const [name] = [...phone.backups.keys()]
    expect(name).toMatch(/^Report_Stock-every-day_\d{4}-\d\d-\d\d\.csv$/)
    expect(new TextDecoder().decode(phone.backups.get(name))).toContain('"Kurti"')
    expect((await listSavedReports(shop.ctx)).find((row) => row.name === 'Stock every day')).toMatchObject({ lastFile: name, lastError: null })
    expect(await writeDueSavedReports(shop)).toBe(0)
    expect(phone.backups.size).toBe(1)

    await saveReport(shop.ctx, actor, { name: 'GST every month', reportId: 'gst-rates', preset: 'lastMonth', schedule: 'monthly' })
    const real = phone.platform.files.backupSink
    phone.platform.files.backupSink = async () => { throw new Error("The phone's storage is not available.") }
    expect(await writeDueSavedReports(shop)).toBe(0)
    expect((await listSavedReports(shop.ctx)).find((row) => row.name === 'GST every month')).toMatchObject({ lastRunAt: null, lastError: "The phone's storage is not available." })
    phone.platform.files.backupSink = real
    expect(await writeDueSavedReports(shop)).toBe(1)
    expect([...phone.backups.keys()].some((file) => /^Report_GST-every-month_.*\.xlsx$/.test(file))).toBe(true)
  })
})
