import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createCategory, createProduct, listBills, returnsOfBill, saveBill, saveSettings, stockOf, type Actor } from '@shop/data'
import { pendingExchange } from '../src/flows/exchange'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import { Bills } from '../src/screens/Bills'
import type { Session } from '../src/screens/Main'
import { Sale } from '../src/screens/Sale'
import { fakePhone } from './fakePlatform'

describe('Exchange', () => {
  it('takes an item back from an old bill and uses its value on the new bill', async () => {
    localStorage.clear()
    const user = userEvent.setup()
    const phone = fakePhone()
    const shop = await openShop(phone.platform)
    const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
    const actor: Actor = { id: first.user.id, name: 'Sneha' }
    await saveSettings(shop.ctx, actor, { roundOff: false })
    const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
    const kurti = await createProduct(shop.ctx, actor, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, gstRate: 5, openingStock: 10, barcode: 'K1' })
    const saree = await createProduct(shop.ctx, actor, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, gstRate: 12, openingStock: 3, barcode: 'S1' })
    const old = await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    const go = vi.fn()
    const session = { shop, user: first.user, actor, go } as unknown as Session

    render(<LangProvider><Bills session={session} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: new RegExp(old.number) }))
    await user.click(await screen.findByRole('button', { name: 'Exchange for other items' }))
    await user.type(await screen.findByLabelText(/Kurti/), '1')
    await user.click(screen.getByRole('button', { name: 'Go to the new bill' }))
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('sale'))
    expect(pendingExchange()).toMatchObject({ invoiceId: old.id, credit: 450 })
    // Nothing is written until the new bill is saved.
    expect(await stockOf(shop.ctx, kurti)).toBe(9)
    cleanup()

    render(<LangProvider><Sale session={session} active /></LangProvider>)
    expect(await screen.findByText(/Exchange: 1 × Kurti from bill/)).toBeTruthy()
    await user.type(screen.getByLabelText('Find a product'), 'Saree')
    await user.click(await screen.findByRole('button', { name: /Saree/ }))
    await user.click(screen.getByRole('button', { name: 'Pay' }))
    expect(await screen.findByText('₹750.00')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Save the bill' }))
    await screen.findByText('Bill saved')

    const bills = await listBills(shop.ctx, { limit: 5 })
    expect(bills[0]).toMatchObject({ total: 1200, received: 1200, status: 'paid' })
    expect((await returnsOfBill(shop.ctx, old.id))[0]).toMatchObject({ exchange: 450, refund: 0 })
    expect(await stockOf(shop.ctx, kurti)).toBe(10)
    expect(await stockOf(shop.ctx, saree)).toBe(2)
    expect(pendingExchange()).toBeNull()
  })
})
