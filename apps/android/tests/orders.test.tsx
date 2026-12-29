import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import {
  alterationCounts, createCustomer, getEstimate, listAlterations, listEstimates, localDay, markAlterationBilled, saveEstimate, searchActivity,
  type Actor, type Alteration, type Estimate, type SignedInUser,
} from '@shop/data'
import { LangProvider } from '../src/lang'
import { APP_ML } from '../src/ml'
import { ORDERS_ML } from '../src/ml/orders'
import { openShop, type Shop } from '../src/platform/boot'
import { Alterations, alterationSlip } from '../src/screens/Alterations'
import { estimateAsText, estimateLines, Estimates } from '../src/screens/Estimates'
import type { Session } from '../src/screens/Main'
import { fakePhone } from './fakePlatform'

async function makeShop() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  return { phone, shop, admin, session: sessionOf(shop, first.user) }
}
const sessionOf = (shop: Shop, user: SignedInUser): Session => ({ shop, user, actor: { id: user.id, name: user.fullName }, go: () => undefined })
const moneyRows = async (shop: Shop) => {
  const out: Record<string, number> = {}
  for (const table of ['stock_movements', 'customer_ledger', 'cash_movements', 'invoices']) out[table] = (await shop.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0
  return out
}

describe('the alteration orders screen', () => {
  it('takes a new order, marks it ready and delivered, shares, and hands it to the bill', async () => {
    const user = userEvent.setup()
    const { phone, shop, admin, session } = await makeShop()
    await createCustomer(shop.ctx, admin, { name: 'Latha', phone: '9847012345' })
    const before = await moneyRows(shop)
    const billed: Alteration[] = []
    render(<LangProvider><Alterations session={session} onBack={() => undefined} onBill={(order) => billed.push(order)} /></LangProvider>)

    // Nothing yet: the empty screen offers a new order.
    await screen.findByText('No orders here.')
    await user.click(screen.getByRole('button', { name: 'Take a new order' }))

    // Pick the customer from the list, write the work, two measurements, the charge and the advance.
    await user.click(await screen.findByRole('button', { name: 'Choose a customer' }))
    const picker = within(await screen.findByRole('dialog'))
    await user.click(await picker.findByRole('button', { name: /Latha/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((screen.getByLabelText('Customer name') as HTMLInputElement).value).toBe('Latha')
    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('9847012345')
    await user.type(screen.getByLabelText('What is to be done'), 'Shorten the churidar top')
    await user.click(screen.getByRole('button', { name: 'Length' }))
    await user.type(screen.getByLabelText('Length'), '38')
    await user.click(screen.getByRole('button', { name: 'Sleeve' }))
    await user.type(screen.getByLabelText('Sleeve'), '15.5')
    // A chip tapped by mistake is taken off again.
    await user.click(screen.getByRole('button', { name: 'Waist' }))
    await user.click(screen.getByRole('button', { name: 'Remove Waist' }))
    await user.type(screen.getByLabelText('Charge (₹)'), '150')
    await user.type(screen.getByLabelText('Advance noted (₹)'), '50')
    screen.getByText('Take the advance on a bill or in Customers › Money received so it reaches the cash register.')
    // Promised three days from today unless changed.
    const now = shop.ctx.now()
    expect((screen.getByLabelText('Promised for') as HTMLInputElement).value).toBe(localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3, 12)))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // The order page, with its number.
    await screen.findByRole('heading', { name: 'A-0001' })
    const [order] = await listAlterations(shop.ctx, { view: 'open' })
    expect(order).toMatchObject({ number: 'A-0001', customerName: 'Latha', customerPhone: '9847012345', work: 'Shorten the churidar top', charge: 150, advanceNoted: 50, status: 'open', measurements: [{ name: 'Length', value: '38' }, { name: 'Sleeve', value: '15.5' }] })
    expect(order.customerId).not.toBeNull()

    // The slip goes through the phone's share screen.
    await user.click(screen.getByRole('button', { name: 'Share the slip' }))
    await waitFor(() => expect(phone.shared.length).toBe(1))
    expect(phone.shared[0].title).toBe('A-0001')
    for (const part of ['Alteration order A-0001', 'Latha · 9847012345', 'To do: Shorten the churidar top', 'Measurements: Length 38, Sleeve 15.5', 'Charge: ₹150', 'Advance noted: ₹50', 'Promised for: ']) expect(phone.shared[0].text).toContain(part)

    // Ready: the customer can be told.
    expect(screen.queryByRole('button', { name: 'Make the bill' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Mark ready' }))
    await user.click(await screen.findByRole('button', { name: 'Tell the customer it is ready' }))
    await waitFor(() => expect(phone.shared.length).toBe(2))
    expect(phone.shared[1].text).toContain('Latha, your order A-0001 at ')
    expect(phone.shared[1].text).toContain('is ready. Please collect it. Charge: ₹150. Thank you.')
    expect(await alterationCounts(shop.ctx)).toMatchObject({ open: 0, ready: 1 })

    // Delivered: now the bill.
    await user.click(screen.getByRole('button', { name: 'Mark delivered' }))
    await screen.findByText('Not billed yet.')
    expect(screen.queryByRole('button', { name: 'Cancel the order' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Make the bill' }))
    expect(billed.map((o) => [o.number, o.status, o.charge])).toEqual([['A-0001', 'delivered', 150]])

    // The order itself moved no money and no stock.
    expect(await moneyRows(shop)).toEqual(before)
    expect((await searchActivity(shop.ctx, { area: 'alteration' })).map((a) => a.action).sort()).toEqual(['alteration:create', 'alteration:delivered', 'alteration:ready'])

    // After the bill screen says it is billed, the list shows it so.
    await markAlterationBilled(shop.ctx, admin, order.id, null)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(await screen.findByRole('button', { name: 'Delivered' }))
    const row = await screen.findByRole('button', { name: /A-0001 · Latha/ })
    within(row).getByText('Billed')
  })

  it('types a customer who is not in the list, and cancels with a reason', async () => {
    const user = userEvent.setup()
    const { shop, session } = await makeShop()
    render(<LangProvider><Alterations session={session} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'New order' }))
    await user.type(screen.getByLabelText('Customer name'), 'Mini')
    await user.type(screen.getByLabelText('What is to be done'), 'Stitch a blouse')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('heading', { name: 'A-0001' })
    await user.click(screen.getByRole('button', { name: 'Cancel the order' }))
    const sheet = within(await screen.findByRole('dialog'))
    await user.type(sheet.getByLabelText('Reason'), 'Customer took the cloth back')
    await user.click(sheet.getByRole('button', { name: 'Yes, cancel it' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark ready' })).toBeNull())
    const all = await listAlterations(shop.ctx, { view: 'all' })
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ status: 'cancelled', cancelReason: 'Customer took the cloth back', customerId: null, customerName: 'Mini' })

    // Back on the list: the tiles count nothing, and the order is under All.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByText('No orders here.')
    await user.click(screen.getByRole('button', { name: 'All' }))
    within(await screen.findByRole('button', { name: /A-0001 · Mini/ })).getByText('Cancelled')
    // Found by the number.
    await user.type(screen.getByLabelText('Find an order'), 'zzz')
    await screen.findByText('Nothing found.')
  })

  it('writes the slip in Malayalam words when the screen is in Malayalam', () => {
    const t = (text: string, vars?: Record<string, string | number | null | undefined>) => (ORDERS_ML[text] ?? text).replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ''))
    const slip = alterationSlip(t, { number: 'A-0007', customerName: 'Mini', customerPhone: null, work: 'Hem', measurements: [], charge: 80, advanceNoted: 0, promisedDay: '2026-12-31' } as unknown as Alteration, 'Sneha Stores')
    expect(slip.split('\n')).toEqual(['Sneha Stores', 'ആൾട്ടറേഷൻ ഓർഡർ A-0007', 'Mini', 'ചെയ്യേണ്ടത്: Hem', 'കൂലി: ₹80', expect.stringContaining('കൊടുക്കേണ്ട ദിവസം: 31')])
  })
})

describe('the estimates screen', () => {
  const cart = {
    lines: [
      { key: 'a', productId: null, name: 'Kurti Blue M', unit: 'Nos', listPrice: 450, unitPrice: 450, quantity: 2, discount: 0, gstRate: 5, stock: null },
      { key: 'b', productId: null, name: 'Lining cloth', unit: 'Mtr', listPrice: 60, unitPrice: 60, quantity: 1.5, discount: 10, gstRate: 5, stock: null },
    ],
    customerId: null, customerName: 'Mini', discount: 30,
  }

  it('lists a saved estimate, shows it, shares it, hands it to the bill and cancels it', async () => {
    const user = userEvent.setup()
    const { phone, shop, admin, session } = await makeShop()
    const used: Estimate[] = []
    const view = render(<LangProvider><Estimates session={session} onBack={() => undefined} onUse={(estimate) => used.push(estimate)} /></LangProvider>)

    // Nothing yet: the hint says where estimates are made.
    await screen.findByText('To make an estimate, add the items on the Bill screen and choose "Save as estimate".')
    view.unmount()

    // The Bill screen saves one.
    const before = await moneyRows(shop)
    const saved = await saveEstimate(shop.ctx, admin, { payload: cart, total: 950, customerName: 'Mini', customerPhone: '9447011111' })
    expect(saved.number).toBe('E-0001')
    render(<LangProvider><Estimates session={session} onBack={() => undefined} onUse={(estimate) => used.push(estimate)} /></LangProvider>)
    const row = await screen.findByRole('button', { name: /E-0001 · Mini/ })
    within(row).getByText('₹950')
    within(row).getByText(/^till /)
    await user.click(row)

    // Its lines, read only.
    await screen.findByRole('heading', { name: 'E-0001' })
    await screen.findByText('Kurti Blue M')
    screen.getByText('2 Nos × ₹450')
    screen.getByText('1.5 Mtr × ₹60 · less ₹10')
    screen.getByText('₹80.00')
    screen.getByText('This is an estimate, not a bill.')

    // Share as text.
    await user.click(screen.getByRole('button', { name: 'Share the estimate' }))
    await waitFor(() => expect(phone.shared.length).toBe(1))
    expect(phone.shared[0].title).toBe('Estimate E-0001')
    const text = phone.shared[0].text ?? ''
    for (const part of ['Estimate E-0001', 'Date: ', 'Valid until: ', 'For: Mini', '1. Kurti Blue M — 2 Nos × ₹450 = ₹900', '2. Lining cloth — 1.5 Mtr × ₹60 = ₹80', 'Discount: ₹30', 'Total: ₹950.00', 'This is an estimate, not a bill.']) expect(text).toContain(part)
    expect(text.trim().endsWith('This is an estimate, not a bill.')).toBe(true)

    // Make the bill: the estimate is handed over as it is; the screen itself changes nothing.
    await user.click(screen.getByRole('button', { name: 'Make the bill' }))
    expect(used).toHaveLength(1)
    expect(used[0]).toMatchObject({ id: saved.id, number: 'E-0001', total: 950, status: 'open' })
    expect(used[0].payload).toEqual(cart)
    expect((await getEstimate(shop.ctx, saved.id))?.status).toBe('open')

    // Cancel it.
    await user.click(screen.getByRole('button', { name: 'Cancel the estimate' }))
    const sheet = within(await screen.findByRole('dialog'))
    await user.type(sheet.getByLabelText('Reason (optional)'), 'Too costly')
    await user.click(sheet.getByRole('button', { name: 'Yes, cancel it' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Make the bill' })).toBeNull())
    expect(await listEstimates(shop.ctx, { view: 'open' })).toEqual([])
    expect((await listEstimates(shop.ctx, { view: 'all' }))[0]).toMatchObject({ number: 'E-0001', status: 'cancelled', cancelReason: 'Too costly' })
    expect(await moneyRows(shop)).toEqual(before)

    // The list: gone from the open ones, still under All.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByText('No estimates here.')
    await user.click(screen.getByRole('button', { name: 'All' }))
    within(await screen.findByRole('button', { name: /E-0001 · Mini/ })).getByText('Cancelled')
  })

  it('shows an expired estimate in red words and survives a payload it cannot read', async () => {
    const { shop, admin, session } = await makeShop()
    await saveEstimate(shop.ctx, admin, { payload: cart, total: 950, customerName: 'Old one', validUntil: '2020-01-01' })
    await saveEstimate(shop.ctx, admin, { payload: { something: 'else' }, total: 10 })
    render(<LangProvider><Estimates session={session} onBack={() => undefined} onUse={() => undefined} /></LangProvider>)
    const row = await screen.findByRole('button', { name: /E-0001 · Old one/ })
    expect(within(row).getByText(/^Expired · /).className).toBe('badge bad')
    await screen.findByRole('button', { name: /E-0002/ })
    expect(estimateLines({ something: 'else' })).toEqual([])
    expect(estimateLines(null)).toEqual([])
    expect(estimateLines({ lines: [null, { name: 'X', quantity: '2', unitPrice: 5 }] })).toEqual([
      { name: '', unit: null, unitPrice: 0, quantity: 0, discount: 0, amount: 0 },
      { name: 'X', unit: null, unitPrice: 5, quantity: 2, discount: 0, amount: 10 },
    ])
    const t = (text: string, vars?: Record<string, string | number | null | undefined>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ''))
    const words = estimateAsText(t, (await listEstimates(shop.ctx, { search: 'E-0002' }))[0], 'Sneha Stores')
    expect(words.split('\n')[0]).toBe('Sneha Stores')
    expect(words).toContain('Total: ₹10.00')
  })

  it('has Malayalam for every phrase of both screens', () => {
    for (const phrase of ['In work', 'Due now', 'Not billed', 'Length', 'Chest', 'Waist', 'Hip', 'Shoulder', 'Sleeve', 'Share the estimate']) expect(APP_ML[phrase], phrase).toBeTruthy()
  })
})
