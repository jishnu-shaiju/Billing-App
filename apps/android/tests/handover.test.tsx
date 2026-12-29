import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAlteration, createCategory, createProduct, getAlteration, getEstimate, listBills, listEstimates, saveSettings, setAlterationStatus, stockOf, type Actor } from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import type { Session } from '../src/screens/Main'
import { More } from '../src/screens/More'
import { Products } from '../src/screens/Products'
import { Sale } from '../src/screens/Sale'
import { fakePhone } from './fakePlatform'

async function makeShop() {
  localStorage.clear()
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const actor: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, actor, { storeName: 'Sneha Dresses', roundOff: false })
  const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const saree = await createProduct(shop.ctx, actor, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const go = vi.fn()
  const session = { shop, user: first.user, actor, go } as unknown as Session
  const more = () => render(<LangProvider><More session={session} onSignOut={() => undefined} onLock={() => undefined} onUser={() => undefined} /></LangProvider>)
  const sale = () => render(<LangProvider><Sale session={session} active /></LangProvider>)
  return { phone, shop, actor, session, saree, go, more, sale }
}

afterEach(cleanup)

describe('an estimate', () => {
  it('is saved from the bill without touching stock, then made into a bill later', async () => {
    const user = userEvent.setup()
    const { shop, saree, go, more, sale } = await makeShop()
    sale()
    await user.type(screen.getByLabelText('Find a product'), 'Saree')
    await user.click(await screen.findByRole('button', { name: /Saree/ }))
    await user.click(screen.getByRole('button', { name: 'Save as estimate' }))
    expect(await screen.findByText('Saved as estimate E-0001. Find it in More › Estimates.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Quantity of Saree' })).toBeNull()
    expect(await stockOf(shop.ctx, saree)).toBe(3)
    expect(await listBills(shop.ctx, {})).toHaveLength(0)
    const [estimate] = await listEstimates(shop.ctx, { view: 'open' })
    expect(estimate).toMatchObject({ number: 'E-0001', total: 1200, status: 'open' })
    cleanup()

    more()
    await user.click(screen.getByRole('button', { name: 'Estimates' }))
    await user.click(await screen.findByRole('button', { name: /E-0001/ }))
    await user.click(await screen.findByRole('button', { name: 'Make the bill' }))
    await waitFor(() => expect(go).toHaveBeenCalledWith('sale'))
    cleanup()

    sale()
    expect(await screen.findByText('Estimate E-0001 is on the bill. Check the prices, then take the money.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Quantity of Saree' }).textContent).toBe('1')
    await user.click(screen.getByRole('button', { name: 'Pay' }))
    await user.click(await screen.findByRole('button', { name: 'Save the bill' }))
    await screen.findByText('Bill saved')
    const [bill] = await listBills(shop.ctx, {})
    expect(bill).toMatchObject({ total: 1200, status: 'paid' })
    await waitFor(async () => expect(await getEstimate(shop.ctx, estimate.id)).toMatchObject({ status: 'billed', invoiceId: bill.id }))
    expect(await stockOf(shop.ctx, saree)).toBe(2)
  })
})

describe('an alteration order', () => {
  it('puts its charge on a bill when delivered, and is marked billed once the bill is saved', async () => {
    const user = userEvent.setup()
    const { shop, actor, go, more, sale } = await makeShop()
    const order = await createAlteration(shop.ctx, actor, { customerName: 'Latha', work: 'Shorten the sleeves', charge: 150, promisedDay: '2026-12-30' })
    await setAlterationStatus(shop.ctx, actor, order.id, 'ready')
    await setAlterationStatus(shop.ctx, actor, order.id, 'delivered')
    more()
    await user.click(screen.getByRole('button', { name: 'Alteration orders' }))
    await user.click(await screen.findByRole('button', { name: 'All' }).catch(() => screen.getByRole('button', { name: /Delivered/ })))
    await user.click(await screen.findByRole('button', { name: new RegExp(order.number) }))
    await user.click(await screen.findByRole('button', { name: 'Make the bill' }))
    await waitFor(() => expect(go).toHaveBeenCalledWith('sale'))
    cleanup()

    sale()
    expect(await screen.findByText(`Alteration order ${order.number} is on the bill. Take the money as usual.`)).toBeTruthy()
    expect(screen.getByText(`Alteration ${order.number}: Shorten the sleeves`)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save as estimate' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Pay' }))
    await user.click(await screen.findByRole('button', { name: 'Save the bill' }))
    await screen.findByText('Bill saved')
    const [bill] = await listBills(shop.ctx, {})
    expect(bill).toMatchObject({ total: 150, status: 'paid' })
    await waitFor(async () => expect(await getAlteration(shop.ctx, order.id)).toMatchObject({ billed: true, invoiceId: bill.id }))
  })
})

describe('saying a product name', () => {
  it('puts what was heard in the search box', async () => {
    const user = userEvent.setup()
    const { phone, session } = await makeShop()
    phone.speechNext.push('Saree')
    render(<LangProvider><Products session={session} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Say the product name' }))
    await waitFor(() => expect((screen.getByLabelText('Find a product') as HTMLInputElement).value).toBe('Saree'))
  })
})
