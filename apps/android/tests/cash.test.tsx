import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { translate } from '@shop/core/i18n'
import {
  addExpense, cashDaySummary, expenseTotals, getOpenCashDay, listCashDays, listExpenses, localDay, openCashDay, openCashDaySummary,
  type Actor, type CashDaySummary, type SignedInUser,
} from '@shop/data'
import { LangProvider } from '../src/lang'
import { APP_ML } from '../src/ml'
import { CASH_ML } from '../src/ml/cash'
import { openShop, type Shop } from '../src/platform/boot'
import { CashRegister } from '../src/screens/CashRegister'
import { Expenses } from '../src/screens/Expenses'
import type { Session } from '../src/screens/Main'
import { fakePhone } from './fakePlatform'

async function makeShop() {
  const shop = await openShop(fakePhone().platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await shop.users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const cashierUser = (await shop.users.listUsers()).find((u) => u.id === cashierId) as SignedInUser
  return { shop, adminSession: sessionOf(shop, first.user), cashierSession: sessionOf(shop, cashierUser) }
}
const sessionOf = (shop: Shop, user: SignedInUser): Session => ({ shop, user, actor: { id: user.id, name: user.fullName }, go: () => undefined })

describe('the cash register screen', () => {
  it('opens the day, takes cash in and out, and closes with a count by notes', async () => {
    const user = userEvent.setup()
    const { shop, adminSession } = await makeShop()
    const printed: CashDaySummary[] = []
    render(<LangProvider><CashRegister session={adminSession} onBack={() => undefined} onPrint={(summary) => printed.push(summary)} /></LangProvider>)

    // Open with a typed amount.
    await screen.findByText('The day is not open. Count the cash in the drawer to begin.')
    await user.type(screen.getByLabelText('Cash in the drawer (₹)'), '1000')
    await user.click(screen.getByRole('button', { name: 'Open the day' }))
    await screen.findByText('The day so far')
    expect((await getOpenCashDay(shop.ctx))?.openingCash).toBe(1000)

    // Cash in, with one of the offered reasons.
    await user.click(screen.getByRole('button', { name: 'Cash in' }))
    let sheet = within(await screen.findByRole('dialog'))
    await user.click(sheet.getByRole('button', { name: 'Added by owner' }))
    await user.type(sheet.getByLabelText('Amount (₹)'), '500')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Cash out, with a typed reason; then a wrong one, which is cancelled.
    await user.click(screen.getByRole('button', { name: 'Cash out' }))
    sheet = within(await screen.findByRole('dialog'))
    await user.type(sheet.getByLabelText('Reason'), 'Auto to the bank')
    await user.type(sheet.getByLabelText('Amount (₹)'), '80')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await user.click(screen.getByRole('button', { name: 'Cash out' }))
    sheet = within(await screen.findByRole('dialog'))
    await user.type(sheet.getByLabelText('Reason'), 'Wrong one')
    await user.type(sheet.getByLabelText('Amount (₹)'), '5000')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    expect((await sheet.findByRole('alert')).textContent).toBe('Only ₹1420.00 should be in the drawer.')
    await user.clear(sheet.getByLabelText('Amount (₹)'))
    await user.type(sheet.getByLabelText('Amount (₹)'), '50')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await screen.findByText('Wrong one')
    const cancelButtons = screen.getAllByRole('button', { name: 'Cancel entry' })
    await user.click(cancelButtons[cancelButtons.length - 1])
    sheet = within(await screen.findByRole('dialog'))
    await user.type(sheet.getByLabelText('Reason'), 'Not needed')
    await user.click(sheet.getByRole('button', { name: 'Cancel entry' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(async () => expect((await openCashDaySummary(shop.ctx))?.expectedCash).toBe(1420))
    expect(await screen.findByText('Should be in the drawer')).toBeTruthy()
    await screen.findByText('₹1,420.00')

    // The day so far can be printed.
    await user.click(screen.getByRole('button', { name: 'Print' }))
    expect(printed[0]).toMatchObject({ expectedCash: 1420, cashIn: 500, cashOut: 80 })

    // Close: count by notes, 2 × 500 + 4 × 100 = 1400, short by 20 (inside the limit of 50).
    await user.click(screen.getByRole('button', { name: 'Close the day' }))
    await user.type(await screen.findByLabelText('How many of ₹500'), '2')
    await user.type(screen.getByLabelText('How many of ₹100'), '4')
    expect(screen.getByText('₹1,400.00')).toBeTruthy()
    expect(screen.queryByText('Should be in the drawer')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Check' }))
    await screen.findByText('Short by')
    expect(screen.getByText('₹20.00')).toBeTruthy()
    const float = screen.getByLabelText('Cash left in the drawer for tomorrow (₹)')
    await user.clear(float)
    await user.type(float, '400')
    await user.click(screen.getByRole('button', { name: '₹1,000.00 to the owner' }))
    await user.click(screen.getByRole('button', { name: 'Close the day' }))

    // The closed day is shown, and is in the past days.
    await screen.findByText('Day closed')
    expect(await getOpenCashDay(shop.ctx)).toBeNull()
    const [day] = await listCashDays(shop.ctx)
    expect(day).toMatchObject({ status: 'closed', expectedCash: 1420, countedCash: 1400, difference: -20, floatLeft: 400, restTo: 'owner', closedBy: 'Sneha', closingCounts: { 500: 2, 100: 4 } })
    expect(screen.getByText('Taken by the owner')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByText('short ₹20.00')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    // The next day starts from what was left.
    await screen.findByText('The last day left ₹400.00 in the drawer.')
    expect((screen.getByLabelText('Cash in the drawer (₹)') as HTMLInputElement).value).toBe('400')
  }, 60000)

  it('hides the drawer sum from a Cashier until the count, and asks for a Manager when the difference is large', async () => {
    const user = userEvent.setup()
    const { shop, cashierSession } = await makeShop()
    await openCashDay(shop.ctx, cashierSession.actor, { openingCash: 1000 })
    render(<LangProvider><CashRegister session={cashierSession} onBack={() => undefined} /></LangProvider>)

    await screen.findByText('The cash that should be in the drawer is shown after it is counted.')
    expect(screen.queryByText('Should be in the drawer')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Close the day' }))
    await user.click(await screen.findByRole('button', { name: 'Type the total' }))
    await user.type(screen.getByLabelText('Cash counted (₹)'), '800')
    await user.click(screen.getByRole('button', { name: 'Check' }))
    await screen.findByText('The difference is more than ₹50. Write the reason.')
    expect(screen.getByText('Should be in the drawer')).toBeTruthy()
    await user.type(screen.getByLabelText('Reason'), 'Gave wrong change')
    await user.type(screen.getByLabelText('Manager’s username'), 'sneha')
    await user.type(screen.getByLabelText('Manager’s password'), 'not-the-password')
    await user.click(screen.getByRole('button', { name: 'Close the day' }))
    await screen.findByRole('alert')
    expect((await getOpenCashDay(shop.ctx))?.status).toBe('open')
    await user.clear(screen.getByLabelText('Manager’s password'))
    await user.type(screen.getByLabelText('Manager’s password'), 'shop-owner-77')
    await user.click(screen.getByRole('button', { name: 'Close the day' }))
    await screen.findByText('Day closed')
    const [day] = await listCashDays(shop.ctx)
    expect(day).toMatchObject({ status: 'closed', difference: -200, differenceApprovedBy: 'Sneha', closedBy: 'Anu', notes: 'Gave wrong change' })
    expect(screen.getByText('Difference approved by Sneha')).toBeTruthy()
  }, 60000)
})

describe('the expenses screen', () => {
  it('adds an expense from the drawer and one from the bank, shows the totals, and lets a Manager change and remove', async () => {
    const user = userEvent.setup()
    const { shop, adminSession } = await makeShop()
    const day = await openCashDay(shop.ctx, adminSession.actor, { openingCash: 1000 })
    const today = localDay(shop.ctx.now())
    render(<LangProvider><Expenses session={adminSession} onBack={() => undefined} /></LangProvider>)
    await screen.findByText('No expenses here.')

    // From the drawer (chosen by itself while the day is open).
    await user.click(screen.getByRole('button', { name: 'Add' }))
    let sheet = within(await screen.findByRole('dialog'))
    await user.click(sheet.getByRole('button', { name: 'Tea & snacks' }))
    await user.type(sheet.getByLabelText('Amount (₹)'), '40')
    await waitFor(() => expect(sheet.getByRole('button', { name: 'Cash drawer' }).getAttribute('aria-pressed')).toBe('true'))
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // From the bank, a new category typed.
    await user.click(screen.getByRole('button', { name: 'Add' }))
    sheet = within(await screen.findByRole('dialog'))
    await user.type(sheet.getByLabelText('What was it for?'), 'Shop rent')
    await user.type(sheet.getByLabelText('Amount (₹)'), '8000')
    await user.click(sheet.getByRole('button', { name: 'Bank' }))
    expect((sheet.getByLabelText('Date') as HTMLInputElement).value).toBe(today)
    await user.type(sheet.getByLabelText('Note'), 'December')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await screen.findByText('₹8,040.00')
    expect(await expenseTotals(shop.ctx, today, today)).toEqual({ total: 8040, byCategory: [{ category: 'Shop rent', total: 8000 }, { category: 'Tea & snacks', total: 40 }] })
    // The tea came off the drawer once; the rent did not.
    expect(await cashDaySummary(shop.ctx, day.id)).toMatchObject({ expectedCash: 960, expensesCash: 40, cashOut: 40 })

    // Change the tea to 45 with a reason.
    await user.click(screen.getByRole('button', { name: /Cash drawer/ }))
    sheet = within(await screen.findByRole('dialog'))
    const amount = sheet.getByLabelText('Amount (₹)')
    await user.clear(amount)
    await user.type(amount, '45')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    expect(await listExpenses(shop.ctx, { paidFrom: 'drawer' })).toMatchObject([{ amount: 40 }])   // a reason is needed
    await user.type(sheet.getByLabelText('Why is it changed?'), 'It was 45')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await openCashDaySummary(shop.ctx))?.expectedCash).toBe(955)

    // Remove the rent with a reason.
    await user.click(await screen.findByRole('button', { name: /December/ }))
    sheet = within(await screen.findByRole('dialog'))
    await user.click(sheet.getByRole('button', { name: 'Remove this expense…' }))
    await user.type(sheet.getByLabelText('Why is it removed?'), 'Entered in the wrong shop')
    await user.click(sheet.getByRole('button', { name: 'Remove the expense' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await screen.findByText('₹45.00', { selector: 'strong' })
    expect((await expenseTotals(shop.ctx, today, today)).total).toBe(45)

    // A monthly limit on the category.
    // The first is the category's total; the second is the expense itself.
    await user.click(screen.getAllByRole('button', { name: /^Tea & snacks/ })[0])
    sheet = within(await screen.findByRole('dialog'))
    await user.type(sheet.getByLabelText('Most to spend in a month (₹). Empty: no limit'), '40')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await screen.findByText('Over the monthly limit of ₹40')
  }, 60000)

  it('lets a Cashier add but not change, and says so when the day is not open', async () => {
    const user = userEvent.setup()
    const { shop, cashierSession, adminSession } = await makeShop()
    await addExpense(shop.ctx, adminSession.actor, { category: 'Electricity', amount: 1200, paidFrom: 'upi' })
    render(<LangProvider><Expenses session={cashierSession} onBack={() => undefined} /></LangProvider>)
    await screen.findAllByText('Electricity')
    // Nothing to tap on the rows.
    expect(screen.queryByRole('button', { name: /Electricity/ })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Add' }))
    const sheet = within(await screen.findByRole('dialog'))
    // No day open: the owner's pocket is chosen, and the drawer explains itself.
    await waitFor(() => expect(sheet.getByRole('button', { name: 'Owner’s pocket' }).getAttribute('aria-pressed')).toBe('true'))
    await user.click(sheet.getByRole('button', { name: 'Cash drawer' }))
    await sheet.findByText('The day is not open: open it in Cash register first, or choose another way it was paid.')
    await user.click(sheet.getByRole('button', { name: 'Transport' }))
    await user.type(sheet.getByLabelText('Amount (₹)'), '60')
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    expect((await sheet.findByRole('alert')).textContent).toBe('Open the day before paying an expense from the drawer.')
    await user.click(sheet.getByRole('button', { name: 'Owner’s pocket' }))
    await user.click(sheet.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await listExpenses(shop.ctx)).map((e) => [e.category, e.amount, e.paidFrom, e.userName])).toEqual([['Transport', 60, 'owner', 'Anu'], ['Electricity', 1200, 'upi', 'Sneha']])
  }, 60000)
})

describe('Malayalam for cash and expenses', () => {
  it('keeps every {placeholder}, and does not repeat what the old dictionary already has', () => {
    const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
    expect(Object.entries(CASH_ML).filter(([english, malayalam]) => names(english) !== names(malayalam)).map(([english]) => english)).toEqual([])
    expect(Object.keys(CASH_ML).filter((phrase) => translate('ml', phrase) !== phrase)).toEqual([])
  })
})
