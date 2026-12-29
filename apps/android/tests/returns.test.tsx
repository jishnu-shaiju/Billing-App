import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { translate } from '@shop/core/i18n'
import { createCategory, createCustomer, createProduct, customerBalance, listSalesReturns, listStockMovements, returnedQuantities, saveBill, saveSettings, stockOf, type Actor } from '@shop/data'
import { LangProvider } from '../src/lang'
import { APP_ML } from '../src/ml'
import { RETURNS_ML } from '../src/ml/returns'
import { openShop } from '../src/platform/boot'
import type { Session } from '../src/screens/Main'
import { REFUND_NAMES, Returns } from '../src/screens/Returns'
import { fakePhone } from './fakePlatform'
import { phrasesIn } from './phrases'

const root = join(__dirname, '..')

async function shopWithABill() {
  const shop = await openShop(fakePhone().platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, admin, { roundOff: false })
  const dresses = await createCategory(shop.ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, admin, { name: 'Kurti Blue M', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const saree = await createProduct(shop.ctx, admin, { name: 'Cotton Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const latha = await createCustomer(shop.ctx, admin, { name: 'Latha', phone: '9847012345', creditLimit: 5000 })
  const bill = await saveBill(shop.ctx, admin, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }, { productId: saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash' })
  const session: Session = { shop, user: first.user, actor: admin, go: () => undefined }
  return { shop, admin, session, kurti, saree, latha, bill }
}

describe('the returns screen', () => {
  it("takes items back on one of today's bills, writes the damaged one off and shows the credit note", async () => {
    const user = userEvent.setup()
    const s = await shopWithABill()
    let back = 0
    render(<LangProvider><Returns session={s.session} onBack={() => { back += 1 }} /></LangProvider>)

    await user.click(await screen.findByRole('button', { name: new RegExp(s.bill.number) }))
    await user.click(await screen.findByLabelText('Kurti Blue M'))
    // The quantity starts at all that can come back.
    const quantity = screen.getByLabelText('Quantity of Kurti Blue M') as HTMLInputElement
    expect(quantity.value).toBe('2')
    await screen.findByText('₹900.00', { selector: 'dd strong' })
    await user.clear(quantity)
    await user.type(quantity, '1')
    await user.click(screen.getByLabelText('Kurti Blue M is damaged'))
    expect(screen.getByText('Damaged items are written off. They do not go back into stock.')).toBeTruthy()
    await user.click(screen.getByLabelText('Cotton Saree'))
    await screen.findByText('₹1,650.00', { selector: 'dd strong' })
    await user.click(screen.getByRole('button', { name: 'UPI' }))
    await user.type(screen.getByLabelText('Reference (optional)'), 'UTR77')
    await user.type(screen.getByLabelText('Reason'), 'Torn at the seam')
    await user.click(screen.getByRole('button', { name: 'Save the return' }))

    await screen.findByText('Return saved')
    expect(screen.getByText(/^CN-A-\d{4}-00001$/)).toBeTruthy()
    expect(screen.getByText('Give back ₹1,650.00 by UPI.')).toBeTruthy()
    const [note] = await listSalesReturns(s.shop.ctx)
    expect(note).toMatchObject({ invoiceId: s.bill.id, total: 1650, refund: 1650, refundMethod: 'upi', reason: 'Torn at the seam', userName: 'Sneha' })
    // The damaged kurti is not on the shelf again; the saree is.
    expect(await stockOf(s.shop.ctx, s.kurti)).toBe(8)
    expect(await stockOf(s.shop.ctx, s.saree)).toBe(3)
    expect((await listStockMovements(s.shop.ctx, s.kurti)).slice(0, 2).map((m) => m.kind).sort()).toEqual(['sale_return', 'wastage'])

    // Back at the start, the bill shows what is left; the return is in the list of past returns.
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await user.click(await screen.findByRole('button', { name: new RegExp(s.bill.number) }))
    await screen.findByLabelText('Kurti Blue M')
    expect(screen.getByText('Returned')).toBeTruthy()
    expect(screen.getByText(/1 returned before/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(await screen.findByRole('button', { name: 'Past returns' }))
    await screen.findByText('1 returns', { exact: false })
    await user.click(await screen.findByRole('button', { name: /CN-A-\d{4}-00001/ }))
    await screen.findByText('Reason: Torn at the seam', { exact: false })
    expect(screen.getByText('UPI (UTR77)')).toBeTruthy()
    expect(back).toBe(0)
  })

  it('finds a bill by its number and takes what is unpaid off the account before money goes back', async () => {
    const user = userEvent.setup()
    const s = await shopWithABill()
    const credit = await saveBill(s.shop.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 2, unitPrice: 450 }], customerId: s.latha, paymentMethod: 'cash', amountReceived: 500 })
    render(<LangProvider><Returns session={s.session} onBack={() => undefined} /></LangProvider>)
    await user.type(await screen.findByLabelText('Bill number'), '2')
    await waitFor(() => expect(screen.queryByRole('button', { name: new RegExp(s.bill.number) })).toBeNull())
    await user.click(await screen.findByRole('button', { name: new RegExp(credit.number) }))
    await user.click(await screen.findByLabelText('Kurti Blue M'))
    // 900 comes back: 400 was never paid, 500 goes back.
    const sums = (await screen.findByText('Taken off what is unpaid on this bill')).closest('dl') as HTMLElement
    expect(within(sums).getByText('−₹400.00')).toBeTruthy()
    expect(within(sums).getByText('₹500.00')).toBeTruthy()
    expect(screen.getByRole('button', { name: "Customer's account" })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Save the return' }))
    await screen.findByText('Give back ₹500.00 by Cash.')
    expect(await customerBalance(s.shop.ctx, s.latha)).toBe(0)
    expect(await returnedQuantities(s.shop.ctx, credit.id)).toEqual({ [credit.lines[0].id]: 2 })
  })

  it('starts from a bill, and asks a Cashier without the permission for a Manager', async () => {
    const user = userEvent.setup()
    const s = await shopWithABill()
    const cashierId = await s.shop.users.createUser(s.admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
    const cashier = { ...s.session.user, id: cashierId, username: 'anu', fullName: 'Anu', role: 'Cashier' as const, permissions: [] }
    let back = 0
    render(<LangProvider><Returns session={{ ...s.session, user: cashier, actor: { id: cashierId, name: 'Anu' } }} onBack={() => { back += 1 }} billId={s.bill.id} /></LangProvider>)
    await user.click(await screen.findByLabelText('Cotton Saree'))
    await user.type(screen.getByLabelText('Manager’s username'), 'sneha')
    await user.type(screen.getByLabelText('Manager’s password'), 'wrong-password-1')
    await user.click(screen.getByRole('button', { name: 'Save the return' }))
    await screen.findByRole('alert')
    expect(await listSalesReturns(s.shop.ctx)).toEqual([])
    await user.clear(screen.getByLabelText('Manager’s password'))
    await user.type(screen.getByLabelText('Manager’s password'), 'shop-owner-77')
    await user.click(screen.getByRole('button', { name: 'Save the return' }))
    await screen.findByText('Give back ₹1,200.00 by Cash.')
    expect((await listSalesReturns(s.shop.ctx))[0]).toMatchObject({ total: 1200, userName: 'Anu' })
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(back).toBe(1)
  })

  it('takes an item back without a bill, at a lower price, with a reason', async () => {
    const user = userEvent.setup()
    const s = await shopWithABill()
    render(<LangProvider><Returns session={s.session} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Return without a bill' }))
    await user.click(screen.getByRole('button', { name: 'Add an item' }))
    await user.type(screen.getByLabelText('Find a product'), 'Kurti')
    await user.click(await screen.findByRole('button', { name: /Kurti Blue M/ }))
    const price = screen.getByLabelText('Price paid back for one') as HTMLInputElement
    expect(price.value).toBe('450')
    await user.clear(price)
    await user.type(price, '400')
    await user.type(screen.getByLabelText('Reason'), 'Lost the bill')
    await user.click(screen.getByRole('button', { name: 'Save the return' }))
    await screen.findByText('Give back ₹400.00 by Cash.')
    expect(screen.getAllByText(/Without a bill/).length).toBeGreaterThan(0)
    expect((await listSalesReturns(s.shop.ctx))[0]).toMatchObject({ invoiceId: null, total: 400, reason: 'Lost the bill' })
    expect(await stockOf(s.shop.ctx, s.kurti)).toBe(9)
  })
})

describe('Malayalam for returns', () => {
  const known = (phrase: string) => Boolean(RETURNS_ML[phrase]) || Boolean(APP_ML[phrase]) || translate('ml', phrase) !== phrase || phrase === 'UPI'

  it('has every phrase the returns screen and its rules can show', () => {
    const phrases = new Set<string>(Object.values(REFUND_NAMES))
    for (const file of [join(root, 'src/screens/Returns.tsx'), join(root, '../../packages/data/src/returns.ts')]) for (const phrase of phrasesIn(readFileSync(file, 'utf8'))) phrases.add(phrase)
    expect([...phrases].filter((phrase) => !known(phrase)).sort()).toEqual([])
  })

  it('keeps every {placeholder}, and repeats nothing that is already translated', () => {
    const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
    expect(Object.entries(RETURNS_ML).filter(([english, malayalam]) => names(english) !== names(malayalam)).map(([english]) => english)).toEqual([])
    expect(Object.keys(RETURNS_ML).filter((english) => translate('ml', english) !== english)).toEqual([])
  })
})
