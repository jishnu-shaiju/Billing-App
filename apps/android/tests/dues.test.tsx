import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { addDays } from '@shop/core/customerDues'
import { addLedgerRow, createCustomer, creditRules, customerBalance, customerDues, getCustomer, localDay, receivePayment, saveSettings, type Actor, type Ctx, type SignedInUser } from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop, type Shop } from '../src/platform/boot'
import { Customers } from '../src/screens/Customers'
import { Dues, escapeHtml, receiptMessage, wishMessage } from '../src/screens/Dues'
import type { Session } from '../src/screens/Main'
import { fakePhone } from './fakePlatform'

const DAY = 86_400_000
const sessionOf = (shop: Shop, user: SignedInUser): Session => ({ shop, user, actor: { id: user.id, name: user.fullName }, go: () => undefined })

async function makeShop() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await shop.users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const cashierUser = (await shop.users.listUsers()).find((u) => u.id === cashierId) as SignedInUser
  await saveSettings(shop.ctx, admin, { storeName: 'Sneha Dresses', phone: '0484 2345678', upiId: 'sneha@okbank' })
  const latha = await createCustomer(shop.ctx, admin, { name: 'Latha', phone: '9847012345' })
  const binu = await createCustomer(shop.ctx, admin, { name: '<b>Binu</b> & Sons', creditLimit: 100 })
  // A bill on credit 50 days ago, and one each today.
  const then: Ctx = { ...shop.ctx, now: () => new Date(Date.now() - 50 * DAY) }
  await addLedgerRow(then, admin, { customerId: latha, amount: 1000, kind: 'credit_sale' })
  await addLedgerRow(shop.ctx, admin, { customerId: latha, amount: 400, kind: 'credit_sale' })
  await addLedgerRow(shop.ctx, admin, { customerId: binu, amount: 300, kind: 'credit_sale' })
  return { phone, shop, admin, latha, binu, adminSession: sessionOf(shop, first.user), cashierSession: sessionOf(shop, cashierUser) }
}

describe('money to collect', () => {
  it('shows who owes, collects, notes a promise, corrects a mistake, reminds and prints', async () => {
    const user = userEvent.setup()
    const { phone, shop, latha, adminSession } = await makeShop()
    render(<LangProvider><Dues session={adminSession} onBack={() => undefined} /></LangProvider>)

    const row = await screen.findByRole('group', { name: 'Latha' })
    expect(within(row).getByText('₹1,400.00')).toBeTruthy()
    expect(within(row).getByText(/20 days late/)).toBeTruthy()
    expect(screen.getByText('₹1,700')).toBeTruthy()
    expect(within(screen.getByRole('group', { name: '<b>Binu</b> & Sons' })).getByText('₹200 over the limit')).toBeTruthy()

    // Filters.
    await user.click(screen.getByRole('button', { name: 'Overdue' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: '<b>Binu</b> & Sons' })).toBeNull())
    expect(screen.getByRole('group', { name: 'Latha' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'All' }))
    await screen.findByRole('group', { name: '<b>Binu</b> & Sons' })

    // The dues list as a page: names are escaped.
    await user.click(screen.getByRole('button', { name: 'Print' }))
    await waitFor(() => expect(phone.pages).toHaveLength(1))
    expect(phone.pages[0].jobName).toBe('Money to collect')
    expect(phone.pages[0].html).toContain('&lt;b&gt;Binu&lt;/b&gt; &amp; Sons')
    expect(phone.pages[0].html).not.toContain('<b>Binu')
    expect(phone.pages[0].html).toContain('₹1,700.00')

    // Collect ₹500 and send the receipt.
    await user.click(within(screen.getByRole('group', { name: 'Latha' })).getByRole('button', { name: 'Collect' }))
    let sheet = await screen.findByRole('dialog', { name: 'Money received' })
    const amount = within(sheet).getByLabelText('Amount (₹)') as HTMLInputElement
    expect(amount.value).toBe('1400')
    await user.clear(amount)
    await user.type(amount, '500')
    await user.click(within(sheet).getByRole('button', { name: 'Save' }))
    await within(sheet).findByText('₹500.00 received from Latha.')
    expect(within(sheet).getByText('Still owes ₹900.00.')).toBeTruthy()
    await user.click(within(sheet).getByRole('button', { name: 'Send the receipt' }))
    await waitFor(() => expect(phone.shared).toHaveLength(1))
    expect(phone.shared[0].text).toContain('Received with thanks from Latha: *₹500.00* in cash.')
    expect(phone.shared[0].text).toContain('Balance still due: ₹900.00.')
    await user.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(await customerBalance(shop.ctx, latha)).toBe(900)

    // A promise to pay.
    await user.click(within(await screen.findByRole('group', { name: 'Latha' })).getByRole('button', { name: 'Promise' }))
    sheet = await screen.findByRole('dialog', { name: 'Promise to pay' })
    await user.type(within(sheet).getByLabelText('Amount promised (₹, empty = only a day to call again)'), '300')
    const day = addDays(localDay(new Date()), 2)
    fireEvent.change(within(sheet).getByLabelText('On which day'), { target: { value: day } })
    await user.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await within(await screen.findByRole('group', { name: 'Latha' })).findByText(/Promised ₹300 for/)).toBeTruthy()
    expect((await customerDues(shop.ctx, latha))!.row.promise).toMatchObject({ amount: 300, promiseDate: day, state: 'open' })

    // The account: open bills with due dates, and the payment taken back.
    await user.click(within(screen.getByRole('group', { name: 'Latha' })).getByRole('button', { name: 'Account' }))
    await screen.findByText('Unpaid bills, oldest first')
    expect(screen.getByText('Pays within 30 days of a bill')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Remove this payment' }))
    sheet = await screen.findByRole('dialog', { name: 'Remove this payment' })
    await user.type(within(sheet).getByLabelText('Reason'), 'Wrong customer')
    await user.click(within(sheet).getByRole('button', { name: 'Remove this payment' }))
    await screen.findByText('Payment taken back')
    expect(await customerBalance(shop.ctx, latha)).toBe(1400)
    expect(screen.queryByRole('button', { name: 'Remove this payment' })).toBeNull()

    // A reminder: 20 days late starts gently; sent here as the final one, in Malayalam.
    await user.click(screen.getByRole('button', { name: 'Send a reminder' }))
    sheet = await screen.findByRole('dialog', { name: 'Send a reminder' })
    await waitFor(() => expect((within(sheet).getByLabelText('The message') as HTMLTextAreaElement).value).toContain('Hello Latha,'))
    expect(within(sheet).getByRole('button', { name: 'Gentle' }).getAttribute('aria-pressed')).toBe('true')
    await user.click(within(sheet).getByRole('button', { name: 'Final' }))
    await user.click(within(sheet).getByRole('button', { name: 'മലയാളം' }))
    await user.click(within(sheet).getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(phone.shared).toHaveLength(2))
    expect(phone.shared[1].text).toContain('നമസ്കാരം Latha,')
    expect(phone.shared[1].text).toContain('₹1,400.00')
    expect(phone.shared[1].text).toContain('sneha@okbank')
    await waitFor(async () => expect((await customerDues(shop.ctx, latha))!.row.lastReminder).toMatchObject({ level: 'final' }))

    // The statement as a page.
    await user.click(screen.getByRole('button', { name: 'Print the statement' }))
    await waitFor(() => expect(phone.pages).toHaveLength(2))
    expect(phone.pages[1].jobName).toBe('Account statement')
    expect(phone.pages[1].html).toContain('Payment taken back')
    expect(phone.pages[1].html).toContain('Wrong customer')

    // The UPI QR for exactly what is owed.
    await user.click(screen.getByRole('button', { name: 'UPI QR code' }))
    sheet = await screen.findByRole('dialog', { name: 'UPI QR code' })
    await within(sheet).findByText('sneha@okbank')
  }, 30000)

  it('lets a Manager or the owner change the credit rules, and hides corrections from a cashier', async () => {
    const user = userEvent.setup()
    const { shop, admin, latha, adminSession, cashierSession } = await makeShop()
    const first = render(<LangProvider><Dues session={adminSession} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Credit rules' }))
    const sheet = await screen.findByRole('dialog', { name: 'Credit rules' })
    const stop = within(sheet).getByLabelText('Stop new credit when a bill is this many days late (0 = never)')
    await user.clear(stop)
    await user.type(stop, '10')
    await user.click(within(sheet).getByRole('button', { name: 'Save' }))
    await within(await screen.findByRole('group', { name: 'Latha' })).findByText('Credit stopped')
    expect(await creditRules(shop.ctx)).toEqual({ defaultDays: 30, blockDays: 10, reminderGapDays: 7 })
    first.unmount()

    await receivePayment(shop.ctx, admin, latha, { amount: 100, method: 'cash' })
    render(<LangProvider><Dues session={cashierSession} onBack={() => undefined} /></LangProvider>)
    const row = await screen.findByRole('group', { name: 'Latha' })
    expect(screen.queryByRole('button', { name: 'Credit rules' })).toBeNull()
    await user.click(within(row).getByRole('button', { name: 'Account' }))
    await screen.findByText('Unpaid bills, oldest first')
    expect(screen.getByText('New credit is stopped for this customer until the old bill is paid.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove this payment' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull()
  }, 30000)
})

describe('the customers screen', () => {
  it('opens the dues of a customer, shows the tiles and merges duplicates', async () => {
    const user = userEvent.setup()
    const { shop, admin, latha, adminSession } = await makeShop()
    const twin = await createCustomer(shop.ctx, admin, { name: 'latha', area: 'Town', openingBalance: 250 })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<LangProvider><Customers session={adminSession} /></LangProvider>)

    await user.click(await screen.findByRole('button', { name: 'Over the limit, birthdays, not seen, duplicates' }))
    await screen.findByText('Who owes')
    expect(within(screen.getByRole('button', { name: /Over the limit/ })).getByText('1')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Over the limit/ }))
    await screen.findByText('₹200 over the limit')

    await user.click(screen.getByRole('button', { name: 'Merge duplicates' }))
    await user.click(await screen.findByLabelText(/Latha · 9847012345/))
    await user.click(screen.getByRole('button', { name: 'Merge into Latha' }))
    await screen.findByText('Merged into Latha.')
    expect(confirm).toHaveBeenCalled()
    expect(await customerBalance(shop.ctx, latha)).toBe(1650)
    expect(await getCustomer(shop.ctx, twin)).toBeNull()
    expect((await getCustomer(shop.ctx, latha))!.area).toBe('Town')
    confirm.mockRestore()

    // From the tiles into the customer, and on to their dues.
    await user.click(screen.getByRole('button', { name: /Who owes/ }))
    await user.click(await screen.findByRole('button', { name: /Latha/ }))
    await user.click(await screen.findByRole('button', { name: 'Dues and follow-up' }))
    await screen.findByText('Buying so far')
    expect(screen.getAllByText(/20 days late/).length).toBeGreaterThan(0)
  }, 30000)
})

describe('words for the customer and printed pages', () => {
  it('writes the receipt and the wishes in English or Malayalam', () => {
    const at = new Date(2026, 11, 29)
    const receipt = receiptMessage('ml', { shopName: 'Sneha Dresses', shopPhone: '0484 2345678', customerName: 'Latha', amount: 500, method: 'upi', at, balance: -100 })
    expect(receipt).toContain('Latha-ൽ നിന്ന് *₹500.00* UPI വഴി ലഭിച്ചു')
    expect(receipt).toContain('₹100.00')
    expect(receiptMessage('en', { shopName: 'Sneha Dresses', customerName: 'Latha', amount: 500, method: 'cash', at, balance: 0 })).toContain('Your account is now clear.')
    expect(wishMessage('en', 'birthday', 'Latha Kumari', 'Sneha Dresses')).toBe('Happy birthday, Latha! 🎂 Wishing you a wonderful year. — Sneha Dresses')
    expect(wishMessage('ml', 'anniversary', 'Latha', 'Sneha Dresses')).toContain('വിവാഹ വാർഷിക ആശംസകൾ')
  })

  it('escapes every value that goes into a page', () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'y'`)).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;')
    expect(escapeHtml(null)).toBe('')
  })
})
