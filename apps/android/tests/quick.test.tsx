import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { createCategory, createCustomer, createProduct, listCustomers, saveBill, saveSettings, updateCustomer, localDay, type Actor } from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import { Customers } from '../src/screens/Customers'
import type { Session } from '../src/screens/Main'
import { More } from '../src/screens/More'
import { Sale } from '../src/screens/Sale'
import { savedTextSize } from '../src/theme'
import { fakePhone } from './fakePlatform'

async function makeShop() {
  localStorage.clear()
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const actor: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, actor, { storeName: 'Sneha Dresses', roundOff: false })
  const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const kids = await createCategory(shop.ctx, actor, { name: 'Kids wear' })
  const kurti = await createProduct(shop.ctx, actor, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const saree = await createProduct(shop.ctx, actor, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const frock = await createProduct(shop.ctx, actor, { name: 'Frock', categoryId: kids, sellingPrice: 300, gstRate: 5, openingStock: 5, barcode: 'F1' })
  const session = { shop, user: first.user, actor, go: () => undefined } as unknown as Session
  return { phone, shop, actor, session, kurti, saree, frock, dresses, kids }
}

afterEach(() => { cleanup(); document.documentElement.style.fontSize = '' })

describe('a quicker bill', () => {
  it('puts an often-sold item on the bill with one tap', async () => {
    const user = userEvent.setup()
    const { shop, actor, session, kurti } = await makeShop()
    await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash' })
    render(<LangProvider><Sale session={session} active /></LangProvider>)
    const often = await screen.findByLabelText('Often sold')
    await user.click(within(often).getByRole('button', { name: /Kurti/ }))
    expect(await screen.findByRole('button', { name: 'Quantity of Kurti' })).toBeTruthy()
    expect(screen.getByText('₹450.00')).toBeTruthy()
  })

  it('shows the products of a category to tap, without typing', async () => {
    const user = userEvent.setup()
    const { session } = await makeShop()
    render(<LangProvider><Sale session={session} active /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Kids wear' }))
    await user.click(await screen.findByRole('button', { name: /Frock/ }))
    expect(await screen.findByRole('button', { name: 'Quantity of Frock' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Saree/ })).toBeNull()
  })

  it('puts a line back that was taken off by mistake', async () => {
    const user = userEvent.setup()
    const { session } = await makeShop()
    render(<LangProvider><Sale session={session} active /></LangProvider>)
    await user.type(screen.getByLabelText('Find a product'), 'Saree')
    await user.click(await screen.findByRole('button', { name: /Saree/ }))
    await user.click(screen.getByRole('button', { name: 'One less of Saree' }))
    expect(screen.queryByRole('button', { name: 'Quantity of Saree' })).toBeNull()
    expect(screen.getByText('Saree was taken off the bill.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Put it back' }))
    expect(screen.getByRole('button', { name: 'Quantity of Saree' }).textContent).toBe('1')
    expect(screen.queryByText('Saree was taken off the bill.')).toBeNull()
  })

  it('repeats the last bill at today’s prices', async () => {
    const user = userEvent.setup()
    const { shop, actor, session, kurti, saree } = await makeShop()
    await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 2, unitPrice: 400 }, { productId: saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash' })
    render(<LangProvider><Sale session={session} active /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Repeat the last bill' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Quantity of Kurti' }).textContent).toBe('2'))
    expect(screen.getByRole('button', { name: 'Quantity of Saree' }).textContent).toBe('1')
    // 2 × 450 (the price now, not the 400 of that day) + 1200
    expect(screen.getByText('₹2,100.00')).toBeTruthy()
  })

  it('says so when there is no bill to repeat', async () => {
    const user = userEvent.setup()
    const { session } = await makeShop()
    render(<LangProvider><Sale session={session} active /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Repeat the last bill' }))
    expect(await screen.findByText('There is no earlier bill to repeat.')).toBeTruthy()
  })

  it('makes a new customer from the top of the customer sheet, with what was typed', async () => {
    const user = userEvent.setup()
    const { shop, session } = await makeShop()
    render(<LangProvider><Sale session={session} active /></LangProvider>)
    await user.click(screen.getByRole('button', { name: 'Customer' }))
    await user.type(await screen.findByLabelText('Find a customer'), '9847011111')
    expect(await screen.findByText('No customer found. Add them as a new customer.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Add a new customer' }))
    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('9847011111')
    await user.type(screen.getByLabelText('Name'), 'Mini')
    await user.click(screen.getByRole('button', { name: 'Save and choose' }))
    expect(await screen.findByRole('button', { name: 'Mini' })).toBeTruthy()
    expect(await listCustomers(shop.ctx, { search: 'Mini' })).toMatchObject([{ name: 'Mini', phone: '9847011111' }])
  })
})

describe('the customer page', () => {
  it('shows what was bought before, and a greeting on the birthday', async () => {
    const user = userEvent.setup()
    const { phone, shop, actor, session, kurti, saree } = await makeShop()
    const latha = await createCustomer(shop.ctx, actor, { name: 'Latha', phone: '9847012345' })
    await updateCustomer(shop.ctx, actor, latha, { birthday: `1990-${localDay(shop.ctx.now()).slice(5)}` })
    await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }, { productId: saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash', customerId: latha })
    render(<LangProvider><Customers session={session} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: /Latha/ }))
    expect(await screen.findByText('Bought before')).toBeTruthy()
    expect(screen.getByText('Kurti × 2, Saree')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Birthday today/ }))
    await waitFor(() => expect(phone.shared.at(-1)?.text).toMatch(/^Happy birthday, Latha!.*Sneha Dresses/))
  })
})

describe('the size of the words', () => {
  it('is chosen in More and kept on the phone', async () => {
    const user = userEvent.setup()
    const { session } = await makeShop()
    render(<LangProvider><More session={session} onSignOut={() => undefined} onLock={() => undefined} onUser={() => undefined} /></LangProvider>)
    await user.click(screen.getByRole('button', { name: 'Bigger words' }))
    expect(document.documentElement.style.fontSize).toBe('20px')
    expect(savedTextSize()).toBe('larger')
    await user.click(screen.getByRole('button', { name: 'Normal words' }))
    expect(document.documentElement.style.fontSize).toBe('16px')
    expect(savedTextSize()).toBe('normal')
  })
})
