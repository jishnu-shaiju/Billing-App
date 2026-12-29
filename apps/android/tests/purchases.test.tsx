import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  createCategory, createProduct, getProduct, listPurchases, listSupplierPayments, listSupplierReturns, listSuppliers, stockOf, supplierBalance, type Actor, type SignedInUser,
} from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import type { Session } from '../src/screens/Main'
import { Purchases } from '../src/screens/Purchases'
import { Suppliers } from '../src/screens/Suppliers'
import { fakePhone } from './fakePlatform'

async function shopWithProducts() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const { user } = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'owner-pass-77' })
  const actor: Actor = { id: user.id, name: user.fullName }
  const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, actor, { name: 'Kurti Blue', categoryId: dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, openingStock: 4, barcode: 'K100' })
  const session: Session = { shop, user, actor, go: () => undefined }
  return { shop, session, user, actor, kurti }
}

const show = (session: Session, what: 'suppliers' | 'purchases') =>
  render(<LangProvider>{what === 'suppliers' ? <Suppliers session={session} onBack={() => undefined} /> : <Purchases session={session} onBack={() => undefined} />}</LangProvider>)

describe('suppliers and purchases on the phone', () => {
  it('adds a supplier, receives goods on their bill, sends some back, pays, and cancels', async () => {
    const user = userEvent.setup()
    const { shop, session, kurti } = await shopWithProducts()

    // A new supplier who is already owed 500.
    const first = show(session, 'suppliers')
    await user.click(await screen.findByRole('button', { name: 'Add' }))
    await user.type(await screen.findByLabelText('Name'), 'Kochi Textiles')
    await user.type(screen.getByLabelText('Phone'), '0484 2345678')
    await user.type(screen.getByLabelText('Days to pay a bill (0 = not agreed)'), '30')
    await user.type(screen.getByLabelText('The shop already owes (₹)'), '500')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Kochi Textiles')
    const [kochi] = await listSuppliers(shop.ctx)
    expect(kochi).toMatchObject({ name: 'Kochi Textiles', paymentDays: 30, balance: 500 })
    first.unmount()

    // Goods received: 10 kurtis at 280 before GST, a new selling price, 1000 paid by UPI.
    const second = show(session, 'purchases')
    await user.click(await screen.findByRole('button', { name: 'New purchase' }))
    await user.selectOptions(await screen.findByLabelText('Supplier'), kochi.id)
    await user.type(screen.getByLabelText("Supplier's bill number"), 'KT-118')
    await user.type(screen.getByLabelText('Find a product'), 'K100{Enter}')
    const sheet = await screen.findByRole('dialog', { name: 'Kurti Blue' })
    const quantity = within(sheet).getByLabelText('Quantity (Nos)')
    await user.clear(quantity)
    await user.type(quantity, '10')
    const cost = within(sheet).getByLabelText('Cost of one, before GST (₹)')
    expect((cost as HTMLInputElement).value).toBe('300')
    await user.clear(cost)
    await user.type(cost, '280')
    await user.type(within(sheet).getByLabelText('New selling price (optional)'), '460')
    await within(sheet).findByText('Costs 6.7% less than last time (₹300.00).')
    await user.click(within(sheet).getByRole('button', { name: 'Add to the purchase' }))
    await screen.findByText('₹2,940.00', { selector: '.total-bar strong' })
    await user.click(screen.getByRole('button', { name: 'UPI' }))
    await user.type(screen.getByLabelText('Amount paid now (₹)'), '1000')
    await screen.findByText('₹1,940.00 goes on the account')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // The saved purchase is shown.
    await screen.findByText('Went on the account')
    const [purchase] = await listPurchases(shop.ctx)
    expect(purchase).toMatchObject({ supplierName: 'Kochi Textiles', billNumber: 'KT-118', total: 2940, paidNow: 1000, paymentMethod: 'upi', status: 'saved' })
    expect(await stockOf(shop.ctx, kurti)).toBe(14)
    expect(await getProduct(shop.ctx, kurti)).toMatchObject({ purchasePrice: 280, sellingPrice: 460 })
    expect(await supplierBalance(shop.ctx, kochi.id)).toBe(2440)

    // Two go back as damaged, taken off what is owed.
    await user.click(screen.getByRole('button', { name: 'Send goods back' }))
    const back = await screen.findByRole('dialog', { name: 'Send goods back' })
    await user.type(await within(back).findByLabelText('Kurti Blue · up to 10 Nos'), '2')
    await user.click(within(back).getByRole('button', { name: 'Save the return' }))
    await screen.findByText('DN-A-2627-00001')
    expect(await listSupplierReturns(shop.ctx)).toMatchObject([{ number: 'DN-A-2627-00001', total: 588, reason: 'Damaged', settlement: 'credit' }])
    expect(await stockOf(shop.ctx, kurti)).toBe(12)
    expect(await supplierBalance(shop.ctx, kochi.id)).toBe(1852)

    // The owner cancels the return and then the purchase, each with a reason.
    await user.click(screen.getByRole('button', { name: 'Cancel this return' }))
    let why = await screen.findByRole('dialog', { name: 'Cancel this return' })
    await user.type(within(why).getByLabelText('Reason'), 'not sent after all')
    await user.click(within(why).getByRole('button', { name: 'Cancel this return' }))
    await waitFor(async () => expect(await stockOf(shop.ctx, kurti)).toBe(14))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await user.click(screen.getByRole('button', { name: 'Cancel this purchase' }))
    why = await screen.findByRole('dialog', { name: 'Cancel this purchase' })
    await user.type(within(why).getByLabelText('Reason'), 'entered twice')
    await user.click(within(why).getByRole('button', { name: 'Cancel this purchase' }))
    await waitFor(async () => expect((await listPurchases(shop.ctx))[0].status).toBe('cancelled'))
    expect(await stockOf(shop.ctx, kurti)).toBe(4)
    expect(await supplierBalance(shop.ctx, kochi.id)).toBe(500)
    await screen.findByText('Cancelled: entered twice')
    second.unmount()

    // Back on the supplier's page: pay 200 of the 500 in cash.
    show(session, 'suppliers')
    await user.click(await screen.findByRole('button', { name: /Kochi Textiles/ }))
    await screen.findByText('Unpaid bills, oldest first')
    await user.click(screen.getByRole('button', { name: 'Pay the supplier' }))
    const pay = await screen.findByRole('dialog', { name: 'Pay the supplier' })
    const amount = within(pay).getByLabelText('Amount (₹)')
    expect((amount as HTMLInputElement).value).toBe('500')
    await user.clear(amount)
    await user.type(amount, '200')
    await user.click(within(pay).getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await supplierBalance(shop.ctx, kochi.id)).toBe(300))
    expect((await listSupplierPayments(shop.ctx))[0]).toMatchObject({ amount: 200, method: 'cash', supplierName: 'Kochi Textiles' })
    await screen.findByText('₹300.00', { selector: '.tile strong' })

    // Paying more than is owed is refused in plain words.
    await user.click(screen.getByRole('button', { name: 'Pay the supplier' }))
    const again = await screen.findByRole('dialog', { name: 'Pay the supplier' })
    const more = within(again).getByLabelText('Amount (₹)')
    await user.clear(more)
    await user.type(more, '900')
    await user.click(within(again).getByRole('button', { name: 'Save' }))
    await within(again).findByText('₹900.00 is more than the shop owes Kochi Textiles (₹300.00).')
  }, 60000)

  it('keeps a cashier without the permission out, and hides cancelling from one who has it', async () => {
    const user = userEvent.setup()
    const { shop, session, actor, kurti } = await shopWithProducts()
    const cashierId = await shop.users.createUser(actor, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
    const cashier = (permissions: string[]): Session => ({ ...session, user: { ...session.user, id: cashierId, username: 'anu', fullName: 'Anu', role: 'Cashier', permissions } as SignedInUser, actor: { id: cashierId, name: 'Anu' } })

    const closed = show(cashier([]), 'purchases')
    await screen.findByText('You are not allowed to open this. Ask the owner.')
    expect(screen.queryByRole('button', { name: 'New purchase' })).toBeNull()
    closed.unmount()
    const alsoClosed = show(cashier([]), 'suppliers')
    await screen.findByText('You are not allowed to open this. Ask the owner.')
    alsoClosed.unmount()

    // With the permission the cashier adds a supplier from the purchase screen and saves a purchase on credit.
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    show(cashier(['suppliers']), 'purchases')
    await user.click(await screen.findByRole('button', { name: 'New purchase' }))
    await user.click(await screen.findByRole('button', { name: 'New supplier' }))
    await user.type(await screen.findByLabelText('Name'), 'Anil Traders')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const select = await screen.findByLabelText('Supplier')
    const [anil] = await listSuppliers(shop.ctx)
    await waitFor(() => expect((select as HTMLSelectElement).value).toBe(anil.id))
    await user.type(screen.getByLabelText('Find a product'), 'kurti')
    await user.click(await screen.findByRole('button', { name: /Kurti Blue/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Kurti Blue' })
    const cost = within(sheet).getByLabelText('Cost of one, before GST (₹)')
    await user.clear(cost)
    await user.type(cost, '470')
    await within(sheet).findByText('This costs more than it sells for. Raise the selling price.')
    await user.clear(cost)
    await user.type(cost, '310')
    await user.click(within(sheet).getByRole('button', { name: 'Add to the purchase' }))
    await screen.findByText('₹325.50 goes on the account')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Went on the account')
    expect(await supplierBalance(shop.ctx, anil.id)).toBe(325.5)
    expect(await stockOf(shop.ctx, kurti)).toBe(5)
    expect(screen.getByRole('button', { name: 'Send goods back' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cancel this purchase' })).toBeNull()
  }, 60000)
})
