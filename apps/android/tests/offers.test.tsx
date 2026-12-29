import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import {
  createCategory, createCustomer, createOffer, createProduct, customerPoints, findVoucher, getSettings, issueVouchers, listBills, listOffers, listVouchers,
  offerTagsOf, saveBill, saveSettings, type Actor,
} from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import type { Session } from '../src/screens/Main'
import { Offers } from '../src/screens/Offers'
import { postersHtml, shelfTagsHtml } from '../src/screens/offers/pages'
import { Sale } from '../src/screens/Sale'
import { fakePhone, type FakePhone } from './fakePlatform'

async function shopWithProducts(phone: FakePhone) {
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const actor: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, actor, { storeName: 'Sneha & Co', roundOff: false, receiptPrinter: '00:11:22:33:44:55', receiptLanguage: 'en' })
  const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, actor, { name: 'Kurti <Blue>', categoryId: dresses, sellingPrice: 450, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const saree = await createProduct(shop.ctx, actor, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const session = { shop, user: first.user, actor, go: () => undefined } as unknown as Session
  return { shop, actor, session, kurti, saree }
}

describe('the Offers screen', () => {
  it('adds an offer, sends it as a message and prints its shelf tags with every value escaped', async () => {
    const user = userEvent.setup()
    const phone = fakePhone()
    const { shop, session, kurti } = await shopWithProducts(phone)
    render(<LangProvider><Offers session={session} onBack={() => undefined} /></LangProvider>)

    await user.click(await screen.findByRole('button', { name: /^Offers/ }))
    await screen.findByText('No offers yet. Add one: it is taken off the bill by itself.')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await user.type(await screen.findByLabelText('Product'), 'Kurti')
    await user.click(await screen.findByRole('button', { name: /Kurti <Blue>/ }))
    await user.type(screen.getByLabelText('Percent off'), '10')
    await user.click(screen.getByRole('button', { name: 'Save the offer' }))

    await waitFor(async () => expect(await listOffers(shop.ctx)).toHaveLength(1))
    const [offer] = await listOffers(shop.ctx)
    expect(offer).toMatchObject({ kind: 'percent', productId: kurti, value: 10, active: true })
    expect(offer.name).toContain('Kurti')

    // The message for customers goes to the phone's share screen.
    await user.click(await screen.findByRole('button', { name: 'Send the offers as a message' }))
    await waitFor(() => expect(phone.shared).toHaveLength(1))
    expect(phone.shared[0].text).toContain('Sneha & Co')
    expect(phone.shared[0].text).toContain('Kurti <Blue>')

    // Shelf tags: the phone's print screen gets a page where nothing typed can become HTML.
    await user.click(screen.getByRole('button', { name: new RegExp(offer.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }))
    await user.click(await screen.findByRole('button', { name: 'Print shelf tags or a poster' }))
    await user.click(await screen.findByRole('button', { name: 'Shelf tags (90 × 55 mm)' }))
    await waitFor(() => expect(phone.pages).toHaveLength(1))
    expect(phone.pages[0].jobName).toContain('Shelf tags')
    expect(phone.pages[0].html).toContain('Kurti &lt;Blue&gt;')
    expect(phone.pages[0].html).not.toContain('<Blue>')
    expect(phone.pages[0].html).toContain('Sneha &amp; Co')
    await user.click(screen.getByRole('button', { name: 'Poster (A4)' }))
    await waitFor(() => expect(phone.pages).toHaveLength(2))
    expect(phone.pages[1].html).not.toContain('<Blue>')
  })

  it('escapes the shop name and the offer’s words on tags and posters', async () => {
    const phone = fakePhone()
    const { shop, actor, kurti } = await shopWithProducts(phone)
    const id = await createOffer(shop.ctx, actor, { name: '<script>alert(1)</script>', kind: 'flat', productId: kurti, value: 50 })
    const tags = await offerTagsOf(shop.ctx, id)
    expect(tags).toHaveLength(1)
    for (const html of [shelfTagsHtml(tags, '"Shop" <i>', 2), postersHtml(tags, '"Shop" <i>')]) {
      expect(html).not.toContain('<script>')
      expect(html).not.toContain('<i>')
      expect(html).not.toContain('<Blue>')
      expect(html).toContain('&lt;i&gt;')
    }
    // Two copies of the one tag.
    expect(shelfTagsHtml(tags, 'Shop', 2).split('Kurti &lt;Blue&gt;').length - 1).toBe(2 * (shelfTagsHtml(tags, 'Shop', 1).split('Kurti &lt;Blue&gt;').length - 1))
  })

  it('issues gift vouchers and prints them on the receipt printer', async () => {
    const user = userEvent.setup()
    const phone = fakePhone()
    const { shop, session } = await shopWithProducts(phone)
    render(<LangProvider><Offers session={session} onBack={() => undefined} /></LangProvider>)

    await user.click(await screen.findByRole('button', { name: /^Gift vouchers/ }))
    await screen.findByText('No vouchers yet.')
    await user.click(screen.getByRole('button', { name: 'Issue' }))
    await user.type(await screen.findByLabelText('Value of each (₹)'), '500')
    await user.clear(screen.getByLabelText('How many'))
    await user.type(screen.getByLabelText('How many'), '2')
    expect(screen.getByText(/Take ₹1,000\.00 by/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Issue vouchers' }))
    await screen.findByText(/2 vouchers of .* issued/)

    const made = await listVouchers(shop.ctx)
    expect(made).toHaveLength(2)
    expect(made[0]).toMatchObject({ amount: 500, balance: 500, paidMethod: 'cash', status: 'active' })

    await user.click(screen.getByRole('button', { name: 'Print them' }))
    await waitFor(() => expect(phone.printed).toHaveLength(2))
    const slips = phone.printed.map((sent) => new TextDecoder('latin1').decode(sent.bytes)).join('\n')
    for (const voucher of made) expect(slips).toContain(voucher.code)
    expect(phone.printed[0].address).toBe('00:11:22:33:44:55')
  })

  it('lets the owner switch loyalty points on and set what they are worth', async () => {
    const user = userEvent.setup()
    const phone = fakePhone()
    const { shop, session } = await shopWithProducts(phone)
    render(<LangProvider><Offers session={session} onBack={() => undefined} /></LangProvider>)

    await user.click(await screen.findByRole('button', { name: /^Loyalty points/ }))
    await screen.findByText('No customer has points yet.')
    await user.click(screen.getByRole('checkbox'))
    const earn = await screen.findByLabelText('Points earned per ₹100')
    await user.clear(earn)
    await user.type(earn, '2')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await getSettings(shop.ctx)).toMatchObject({ loyaltyEnabled: true, loyaltyEarnPer100: 2 }))
  })
})

describe('offers, points and a voucher on a bill', () => {
  it('takes the offer off by itself, uses points and a voucher, and saves what the screen showed', async () => {
    localStorage.clear()
    const user = userEvent.setup()
    const phone = fakePhone()
    const { shop, actor, session, kurti, saree } = await shopWithProducts(phone)
    await saveSettings(shop.ctx, actor, { loyaltyEnabled: true, loyaltyEarnPer100: 2, loyaltyPointValue: 0.5, loyaltyMinRedeem: 10 })
    const latha = await createCustomer(shop.ctx, actor, { name: 'Latha', phone: '9847000001' })
    // An earlier bill of ₹1,200 gave her 24 points.
    await saveBill(shop.ctx, actor, { lines: [{ productId: saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash', customerId: latha })
    expect(await customerPoints(shop.ctx, latha)).toBe(24)
    await createOffer(shop.ctx, actor, { name: 'Kurti ten', kind: 'percent', productId: kurti, value: 10 })
    const [voucher] = await issueVouchers(shop.ctx, actor, { amount: 500, paidMethod: 'cash' })

    render(<LangProvider><Sale session={session} active /></LangProvider>)
    await user.type(await screen.findByLabelText('Find a product'), 'K1{Enter}')
    expect(await screen.findByText('Offer: Kurti ten, less ₹45')).toBeTruthy()
    expect(screen.getByText(/Customer saves ₹45/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Customer' }))
    await user.click(await screen.findByRole('button', { name: /Latha/ }))
    await user.click(screen.getByRole('button', { name: 'Pay' }))

    // 20 points are worth ₹10.
    await user.type(await screen.findByLabelText('Points to use (has 24)'), '20')
    expect(await screen.findByText(/20 points = ₹10\.00 off\./)).toBeTruthy()
    // The voucher pays ₹300 of the ₹395; the rest is cash.
    await user.click(screen.getByRole('button', { name: 'Pay with a gift voucher' }))
    await user.type(await screen.findByLabelText('Gift voucher code'), voucher.code.toLowerCase())
    await user.click(screen.getByRole('button', { name: 'Check the voucher' }))
    await user.type(await screen.findByLabelText('Take from the voucher (₹)'), '300')
    expect(screen.getByText('The voucher pays ₹300.00. ₹200.00 stays on it.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Save the bill' }))
    await screen.findByText('Bill saved')

    const [bill] = await listBills(shop.ctx, { limit: 1 })
    expect(bill).toMatchObject({ total: 395, status: 'paid' })
    expect((await findVoucher(shop.ctx, voucher.code))?.balance).toBe(200)
    // 24 − 20 used + 7 earned on ₹395 at 2 per ₹100.
    expect(await customerPoints(shop.ctx, latha)).toBe(11)
    expect(screen.getByText(/Points: 7 earned, 20 used\. Latha now has 11\./)).toBeTruthy()
  })
})
