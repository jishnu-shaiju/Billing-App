import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { LANG_KEY } from '@shop/core/i18n'
import {
  addBatch, createCategory, createProduct, expiryReport, flagShelfEmpty, getProduct, getStockCount, inTransaction, insertRow, listRepacks, listSeasons, listStockCounts, listStockMovements, localDay,
  saveBill, saveSettings, stockOf, type Actor, type SignedInUser,
} from '@shop/data'
import { LangProvider } from '../src/lang'
import { STOCK_ML } from '../src/ml/stock'
import { openShop, type Shop } from '../src/platform/boot'
import type { Session } from '../src/screens/Main'
import { Stock } from '../src/screens/Stock'
import { whyNote } from '../src/screens/stock/Reorder'
import { fakePhone } from './fakePlatform'

const sessionOf = (shop: Shop, user: SignedInUser): Session => ({ shop, user, actor: { id: user.id, name: user.fullName }, go: () => undefined })

async function makeShop() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await shop.users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const cashierUser = (await shop.users.listUsers()).find((u) => u.id === cashierId) as SignedInUser
  await saveSettings(shop.ctx, admin, { storeName: 'Sneha Stores', roundOff: false })
  const grocery = await createCategory(shop.ctx, admin, { name: 'Grocery' })
  const farms = await insertRow(shop.ctx, 'suppliers', { name: 'Fresh Farms', phone: '98470 11111' })
  const rice = await createProduct(shop.ctx, admin, { name: 'Rice sack', categoryId: grocery, sellingPrice: 60, purchasePrice: 40, unit: 'Kg', openingStock: 50, barcode: 'R1', shelfLocation: 'A1', supplierId: farms })
  const pack = await createProduct(shop.ctx, admin, { name: 'Rice 1 kg pack', categoryId: grocery, sellingPrice: 65, openingStock: 0, barcode: 'R2', shelfLocation: 'A1', supplierId: farms })
  const soap = await createProduct(shop.ctx, admin, { name: 'Bath soap', categoryId: grocery, sellingPrice: 30, purchasePrice: 20, openingStock: 12, barcode: 'S1', lowStock: 15 })
  const printed: Array<{ html: string; jobName: string }> = []
  phone.platform.files.printHtml = async (html, jobName) => { printed.push({ html, jobName }) }
  return { phone, shop, admin, adminSession: sessionOf(shop, first.user), cashierSession: sessionOf(shop, cashierUser), cashier: { id: cashierId, name: 'Anu' } as Actor, grocery, farms, rice, pack, soap, printed }
}

const show = (session: Session) => render(<LangProvider><Stock session={session} onBack={() => undefined} /></LangProvider>)
const menu = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }))

beforeEach(() => {
  window.confirm = () => true
})

describe('the stock screen', () => {
  it('shows where the stock stands and saves quick edits together with a reason', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    show(s.adminSession)
    // 50 × 40 + 12 × 20 at purchase price.
    expect(await screen.findByText('₹2,240')).toBeTruthy()
    expect(screen.getByText('1 low · 1 out')).toBeTruthy()

    await menu(user, 'Stock table')
    await user.type(await screen.findByLabelText('Stock of Rice sack'), '48.5')
    await user.type(screen.getByLabelText('Stock of Bath soap'), '14')
    await user.click(screen.getByRole('button', { name: 'Save 2 changes' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Save the stock changes' }))
    expect(sheet.getByText('50 → 48.5 Kg')).toBeTruthy()
    await user.selectOptions(sheet.getByLabelText('Reason'), 'Damaged')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await stockOf(s.shop.ctx, s.rice)).toBe(48.5))
    expect(await stockOf(s.shop.ctx, s.soap)).toBe(14)
    expect((await listStockMovements(s.shop.ctx, s.rice))[0]).toMatchObject({ kind: 'adjust', quantity: -1.5, reason: 'Damaged' })
    await waitFor(() => expect(screen.queryByRole('button', { name: /Save \d+ changes/ })).toBeNull())

    // Add or remove with a reason, from the row.
    await user.click(screen.getByRole('button', { name: /Rice sack/ }))
    const adjust = within(await screen.findByRole('dialog', { name: 'Add or remove stock' }))
    await user.type(adjust.getByLabelText('How many (Kg)'), '0.5')
    await user.selectOptions(adjust.getByLabelText('Reason'), 'Used in the shop')
    await user.click(adjust.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await stockOf(s.shop.ctx, s.rice)).toBe(48))
  })

  it('warns about stock below zero and lists what is low or out', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    await saveSettings(s.shop.ctx, s.admin, { sellWhenShort: true })
    await saveBill(s.shop.ctx, s.cashier, { lines: [{ productId: s.soap, quantity: 14, unitPrice: 30 }], paymentMethod: 'cash' })
    show(s.adminSession)
    await user.click(await screen.findByRole('button', { name: '1 products show less than zero in stock. Count them.' }))
    expect(await screen.findByLabelText('Stock of Bath soap')).toBeTruthy()
    expect(screen.queryByLabelText('Stock of Rice sack')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Low or out' }))
    expect(await screen.findByLabelText('Stock of Rice 1 kg pack')).toBeTruthy()
    expect(screen.getByLabelText('Stock of Bath soap')).toBeTruthy()
    expect(screen.queryByLabelText('Stock of Rice sack')).toBeNull()
  })

  it('counts a shelf: Same, a typed count, short and over at cost, and stock changes only at the finish', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    show(s.adminSession)
    await menu(user, 'Count stock')
    await user.click(await screen.findByRole('button', { name: 'One shelf' }))
    await user.selectOptions(screen.getByLabelText('Shelf'), 'A1')

    await user.click(screen.getByRole('button', { name: 'Print a blank count sheet' }))
    await waitFor(() => expect(s.printed).toHaveLength(1))
    expect(s.printed[0].jobName).toBe('Stock count sheet')
    expect(s.printed[0].html).toContain('<td>Rice sack</td>')
    expect(s.printed[0].html).not.toContain('Bath soap')

    await user.click(screen.getByRole('button', { name: 'Start counting' }))
    await user.type(await screen.findByLabelText('Counted of Rice sack'), '47')
    await user.tab()
    // A counted line leaves the "To count" view; the totals show it.
    await screen.findByText('Short (1)')
    expect(screen.getByText('₹120')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Same: Rice 1 kg pack' }))
    await screen.findByText('2 of 2')
    expect(await stockOf(s.shop.ctx, s.rice)).toBe(50)
    await screen.findByText('Everything here is counted.')

    await user.click(screen.getByRole('button', { name: 'Finish count' }))
    await screen.findByText('Count finished. 1 products corrected. Short ₹120, over ₹0.')
    expect(await stockOf(s.shop.ctx, s.rice)).toBe(47)
    expect((await listStockMovements(s.shop.ctx, s.rice))[0]).toMatchObject({ kind: 'count', quantity: -3 })
    expect((await listStockCounts(s.shop.ctx))[0]).toMatchObject({ status: 'finished', shortValue: 120, linesCounted: 2 })
  })

  it('asks to count again when the item was sold after it was counted', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    show(s.adminSession)
    await menu(user, 'Count stock')
    await user.click(await screen.findByRole('button', { name: 'Start counting' }))
    await user.type(await screen.findByLabelText('Counted of Rice sack'), '50')
    await user.tab()
    await screen.findByText('1 of 3')
    await new Promise((resolve) => setTimeout(resolve, 5))
    await saveBill(s.shop.ctx, s.cashier, { lines: [{ productId: s.rice, quantity: 2, unitPrice: 60 }], paymentMethod: 'cash' })
    await user.click(screen.getByRole('button', { name: 'Finish count' }))
    await screen.findByText('Rice sack was sold or received after you counted it. Count it again.')
    expect(await stockOf(s.shop.ctx, s.rice)).toBe(48)
    const open = (await listStockCounts(s.shop.ctx))[0]
    expect(open.status).toBe('open')
    expect((await getStockCount(s.shop.ctx, open.id)).summary.recount).toBe(1)
  })

  it('writes stock off with a reason and shows the loss by reason and product', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    await saveBill(s.shop.ctx, s.cashier, { lines: [{ productId: s.rice, quantity: 10, unitPrice: 60 }], paymentMethod: 'cash' })
    show(s.adminSession)
    await menu(user, 'Wastage')
    await screen.findByText('Nothing was lost in these days.')
    await user.click(screen.getByRole('button', { name: 'Write off stock' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Write off stock' }))
    await user.type(sheet.getByLabelText('Product'), 'soap')
    await user.click(await sheet.findByRole('button', { name: /Bath soap/ }))
    await user.type(sheet.getByLabelText('How much was lost (Nos)'), '3')
    expect(sheet.getByText('Worth ₹60 at purchase price')).toBeTruthy()
    await user.click(sheet.getByRole('button', { name: 'Expired' }))
    await user.click(sheet.getByRole('button', { name: 'Write off' }))
    await screen.findByText('By reason')
    expect(await stockOf(s.shop.ctx, s.soap)).toBe(9)
    expect((await listStockMovements(s.shop.ctx, s.soap))[0]).toMatchObject({ kind: 'wastage', quantity: -3, reason: 'Expired', unitCost: 20 })
    // ₹60 lost against ₹600 of sales.
    expect(screen.getByText('10%')).toBeTruthy()
    expect(screen.getAllByText('₹60').length).toBeGreaterThan(1)
  })

  it('repacks bulk into packs, fills the form again from an earlier one, and undoes it', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    show(s.adminSession)
    await menu(user, 'Repack')
    await user.type(await screen.findByLabelText('Bulk product (used up)'), 'sack')
    await user.click(await screen.findByRole('button', { name: /Rice sack/ }))
    await user.type(screen.getByLabelText('Pack product (made)'), 'pack')
    await user.click(await screen.findByRole('button', { name: /Rice 1 kg pack/ }))
    await user.type(screen.getByLabelText('Bulk used (Kg)'), '10.2')
    await user.type(screen.getByLabelText('Packs made'), '10')
    await user.type(screen.getByLabelText('One pack holds (Kg, optional)'), '1')
    expect(screen.getByText('0.2 Kg (2%)')).toBeTruthy()
    expect(screen.getAllByText('₹40.80').length).toBe(2)
    await user.click(screen.getByRole('button', { name: 'Save the repack' }))
    await screen.findByText('Repacked: 10 packs of Rice 1 kg pack.')
    expect(await stockOf(s.shop.ctx, s.rice)).toBe(39.8)
    expect(await stockOf(s.shop.ctx, s.pack)).toBe(10)
    expect((await getProduct(s.shop.ctx, s.pack))!.purchasePrice).toBe(40.8)

    await user.click(await screen.findByRole('button', { name: 'Same again' }))
    await waitFor(() => expect((screen.getByLabelText('Bulk used (Kg)') as HTMLInputElement).value).toBe('10.2'))
    expect((screen.getByLabelText('Packs made') as HTMLInputElement).value).toBe('10')

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await screen.findByText('The repack was undone.')
    expect(await stockOf(s.shop.ctx, s.rice)).toBe(50)
    expect(await stockOf(s.shop.ctx, s.pack)).toBe(0)
    expect((await getProduct(s.shop.ctx, s.pack))!.purchasePrice).toBe(0)
    expect((await listRepacks(s.shop.ctx))[0].undoneAt).not.toBeNull()
  })

  it('lists what to reorder by supplier with why, shares or copies the order, and marks a shelf refilled', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    await flagShelfEmpty(s.shop.ctx, s.cashier, s.rice)
    show(s.adminSession)
    await menu(user, 'Reorder list')
    const farms = within(await screen.findByRole('region', { name: 'Fresh Farms' }))
    expect(farms.getByText(/Shelf marked empty by Anu/)).toBeTruthy()
    expect(farms.getByText(/Out of stock/)).toBeTruthy()
    const none = within(screen.getByRole('region', { name: 'No supplier' }))
    expect(none.getByText(/Low: 12 left, low at 15/)).toBeTruthy()
    expect((none.getByLabelText('Quantity of Bath soap') as HTMLInputElement).value).toBe('18')

    const packQty = farms.getByLabelText('Quantity of Rice 1 kg pack')
    await user.clear(packQty)
    await user.type(packQty, '24')
    await user.click(farms.getByLabelText('Order Rice sack'))
    await user.click(farms.getByRole('button', { name: 'Share the order' }))
    await waitFor(() => expect(s.phone.shared).toHaveLength(1))
    expect(s.phone.shared[0].title).toBe('Order for Fresh Farms')
    expect(s.phone.shared[0].text).toContain('*Order from Sneha Stores*')
    expect(s.phone.shared[0].text).toContain('1. Rice 1 kg pack — *24 Nos*')
    expect(s.phone.shared[0].text).not.toContain('Rice sack')

    await user.click(farms.getByRole('button', { name: 'Copy the order' }))
    await screen.findByText('The order is copied. Paste it where you want.')
    expect(await navigator.clipboard.readText()).toContain('1. Rice 1 kg pack — *24 Nos*')

    await user.click(farms.getByRole('button', { name: 'Shelf refilled' }))
    await waitFor(() => expect(screen.queryByText(/Shelf marked empty/)).toBeNull())
  })

  it('keeps festival seasons', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    show(s.adminSession)
    await menu(user, 'Reorder list')
    await user.click(await screen.findByRole('button', { name: 'Festival seasons' }))
    await screen.findByText('No seasons yet.')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'New season' }))
    await user.type(sheet.getByLabelText('Name of the season'), 'Onam')
    await user.type(sheet.getByLabelText('First day'), '2027-08-20')
    await user.type(sheet.getByLabelText('Last day'), '2027-09-05')
    await user.type(sheet.getByLabelText('By how much (%)'), '40')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await screen.findByText('+40%')
    expect(await listSeasons(s.shop.ctx)).toEqual([expect.objectContaining({ name: 'Onam', startDate: '2027-08-20', endDate: '2027-09-05', extraPercent: 40, categoryId: null })])
    expect(screen.getByText('20/08/2027 – 05/09/2027 · Every product')).toBeTruthy()
  })

  it('warns about expiry and notes the dates read off a shelf', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    const day = (add: number) => localDay(new Date(Date.now() + add * 86_400_000))
    await inTransaction(s.shop.ctx, async (tx) => {
      await addBatch(tx, s.admin, { productId: s.soap, batchNo: 'S1', expiryDate: day(-3), quantity: 4, receivedDate: day(-40) })
      await addBatch(tx, s.admin, { productId: s.soap, batchNo: 'S2', expiryDate: day(10), quantity: 8, receivedDate: day(-5) })
    })
    show(s.adminSession)
    await user.click(await screen.findByRole('button', { name: '1 batches are past their expiry date.' }))
    await screen.findByText('Past the date (1)')
    expect(screen.getByText('Expired 3 days ago')).toBeTruthy()
    expect(screen.getByText('10 days left')).toBeTruthy()
    expect(screen.getByText(/Batch S2/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Check a shelf' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Check a shelf' }))
    await user.type(sheet.getByLabelText('Product'), 'rice sack')
    await user.click(await sheet.findByRole('button', { name: /Rice sack/ }))
    await user.type(await sheet.findByLabelText('Expiry date 1'), day(6))
    await user.type(sheet.getByLabelText('How many (Kg)'), '5')
    await user.click(sheet.getByRole('button', { name: 'Save the dates' }))
    await screen.findByText(/Shelf check ·/)
    expect((await expiryReport(s.shop.ctx)).find((row) => row.productId === s.rice)).toMatchObject({ fromShelf: true, daysLeft: 6, quantity: 5 })
  })

  it('lets a cashier without the stock permission look but not change', async () => {
    const user = userEvent.setup()
    const s = await makeShop()
    show(s.cashierSession)
    await screen.findByRole('button', { name: /^Stock table/ })
    expect(screen.queryByRole('button', { name: /^Count stock/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Wastage/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Repack/ })).toBeNull()
    await menu(user, 'Stock table')
    await screen.findByText('Rice sack')
    expect(screen.queryByLabelText('Stock of Rice sack')).toBeNull()
  })

  it('speaks Malayalam', async () => {
    localStorage.setItem(LANG_KEY, 'ml')
    const s = await makeShop()
    show(s.adminSession)
    expect(await screen.findByRole('button', { name: new RegExp(`^${STOCK_ML['Stock table']}`) })).toBeTruthy()
    expect(screen.getByText(STOCK_ML['Stock at purchase price'])).toBeTruthy()
  })

  it('puts the reorder rule\'s notes into the screen language', () => {
    const t = (text: string, vars?: Record<string, string | number | null | undefined>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ''))
    expect(whyNote(t, 'Onam: +40%')).toBe('Onam: +40%')
    expect(whyNote(t, 'Last year these weeks sold 1.5× usual')).toBe('Last year these weeks sold 1.5 times the usual')
    expect(whyNote(t, 'Last year these weeks sold 30% less than usual')).toBe('Last year these weeks sold 30% less than usual')
    expect(whyNote(t, 'Saturdays and Sundays sell 35% more')).toBe('Sunday, Saturday sell 35% more')
  })
})
