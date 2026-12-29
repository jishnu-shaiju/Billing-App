import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createCategory, createProduct, createSupplier, getDesign, getPhoto, listProducts, listStockMovements, savePurchase, saveSettings, type Actor } from '@shop/data'
import { LangProvider } from '../src/lang'
import { forgetPhotos } from '../src/photo'
import { openShop } from '../src/platform/boot'
import type { Session } from '../src/screens/Main'
import { Products } from '../src/screens/Products'
import { Purchases } from '../src/screens/Purchases'
import { fakePhone } from './fakePlatform'

// jsdom cannot draw a picture small; the screen only needs something to keep.
vi.mock('../src/photoShrink', () => ({ shrinkPicture: vi.fn(async () => ({ mime: 'image/jpeg', data: 'AAAA', width: 2, height: 2 })) }))

async function dressShop(sizeAndColour = true) {
  forgetPhotos()
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const { user } = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'owner-pass-77' })
  const actor: Actor = { id: user.id, name: user.fullName }
  await saveSettings(shop.ctx, actor, { sizeAndColour })
  const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const base = { categoryId: dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, styleCode: 'K-12' }
  const blueM = await createProduct(shop.ctx, actor, { ...base, name: 'Kurti Blue M', size: 'M', colour: 'Blue', openingStock: 4, barcode: 'K1' })
  await createProduct(shop.ctx, actor, { ...base, name: 'Kurti Blue L', size: 'L', colour: 'Blue', barcode: 'K2' })
  await createProduct(shop.ctx, actor, { ...base, name: 'Kurti Red M', size: 'M', colour: 'Red', openingStock: 2, lowStock: 3, barcode: 'K3' })
  await createProduct(shop.ctx, actor, { name: 'Cotton Saree', categoryId: dresses, sellingPrice: 1200, openingStock: 3, barcode: 'S1' })
  const session: Session = { shop, user, actor, go: () => undefined }
  return { shop, session, actor, blueM, dresses }
}

const picture = () => new File(['x'], 'kurti.jpg', { type: 'image/jpeg' })

describe('product photos', () => {
  it('adds a photo to a saved product and shows it in the list', async () => {
    const user = userEvent.setup()
    const { shop, session, blueM } = await dressShop()
    const { container } = render(<LangProvider><Products session={session} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: /Kurti Blue M/ }))
    const field = await screen.findByRole('group', { name: 'Photo' })
    await user.upload(within(field).getByLabelText('Choose from the phone'), picture())
    await within(field).findByRole('img', { name: 'Photo' })
    expect(await getPhoto(shop.ctx, 'product', blueM)).toMatchObject({ mime: 'image/jpeg', data: 'AAAA' })
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('button', { name: /Cotton Saree/ })
    await waitFor(() => expect(container.querySelectorAll('img.thumb')).toHaveLength(1))
    expect(container.querySelectorAll('i.thumb.none')).toHaveLength(3)

    // Taken off again.
    await user.click(screen.getByRole('button', { name: /Kurti Blue M/ }))
    await user.click(await screen.findByRole('button', { name: 'Remove the photo' }))
    await waitFor(async () => expect(await getPhoto(shop.ctx, 'product', blueM)).toBeNull())
  })

  it('says on a new product that the photo comes after saving', async () => {
    const user = userEvent.setup()
    const { session } = await dressShop(false)
    render(<LangProvider><Products session={session} /></LangProvider>)
    await screen.findByRole('button', { name: /Cotton Saree/ })
    // Without sizes and colours there is no switch to designs.
    expect(screen.queryByRole('button', { name: 'Designs' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await screen.findByText('A photo can be added after saving: open the product again.')
    expect(screen.queryByRole('group', { name: 'Photo' })).toBeNull()
  })
})

describe('one design in many sizes and colours', () => {
  it('shows the grid with the stock of each, opens a product from it, and adds sizes and colours', async () => {
    const user = userEvent.setup()
    const { shop, session } = await dressShop()
    const labels = vi.fn()
    render(<LangProvider><Products session={session} onLabels={labels} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Designs' }))
    const row = await screen.findByRole('button', { name: /Kurti/ })
    expect(row.textContent).toContain('K-12')
    expect(row.textContent).toContain('3 sizes and colours')
    expect(row.textContent).toContain('Stock 6')
    expect(screen.queryByText('Cotton Saree')).toBeNull()
    await user.click(row)

    // Rows are colours, columns are sizes; red, amber and green as in the product list.
    const table = await screen.findByRole('table')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent).slice(1)).toEqual(['M', 'L'])
    expect(within(table).getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['Blue', 'Red'])
    expect(within(table).getByRole('button', { name: 'Kurti Blue M: 4' }).className).toContain('good')
    expect(within(table).getByRole('button', { name: 'Kurti Blue L: 0' }).className).toContain('bad')
    expect(within(table).getByRole('button', { name: 'Kurti Red M: 2' }).className).toContain('warn-b')
    expect(within(within(table).getAllByRole('row')[2]).getAllByRole('cell')[1].textContent).toBe('—')

    await user.click(screen.getByRole('button', { name: 'Print labels for all' }))
    expect(labels).toHaveBeenCalledTimes(1)
    expect(labels.mock.calls[0][0]).toHaveLength(3)

    // A cell opens the product's own page; back returns to the design.
    await user.click(within(table).getByRole('button', { name: 'Kurti Red M: 2' }))
    expect(((await screen.findByLabelText('Name')) as HTMLInputElement).value).toBe('Kurti Red M')
    await user.click(screen.getByRole('button', { name: 'Back' }))

    // Add XL in blue and red, and the missing Red L.
    await user.click(await screen.findByRole('button', { name: 'Add sizes and colours' }))
    expect(((await screen.findByLabelText('Selling price (with GST)')) as HTMLInputElement).value).toBe('450')
    const sizes = screen.getByRole('group', { name: 'Sizes' })
    await user.click(within(sizes).getByRole('button', { name: 'XL' }))
    await user.click(within(sizes).getByRole('button', { name: 'L' }))
    const colours = screen.getByRole('group', { name: 'Colours' })
    await user.click(within(colours).getByRole('button', { name: 'Red' }))
    await user.type(within(colours).getByLabelText('Type a colour'), 'blue{Enter}')
    await user.type(screen.getByLabelText('Red XL'), '5')
    await user.type(screen.getByLabelText('Blue XL'), '1')
    // Blue L is already there: no box for it.
    expect(screen.queryByLabelText('Blue L')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save 3 sizes and colours' }))

    await screen.findByRole('button', { name: 'Kurti Red XL: 5' })
    expect(screen.getByRole('button', { name: 'Kurti Red L: 0' })).toBeTruthy()
    const design = await getDesign(shop.ctx, 'K-12')
    expect(design?.list.map((v) => [v.name, v.stock]).sort()).toEqual([['Kurti Blue L', 0], ['Kurti Blue M', 4], ['Kurti Blue XL', 1], ['Kurti Red L', 0], ['Kurti Red M', 2], ['Kurti Red XL', 5]])
    const redXl = design?.list.find((v) => v.name === 'Kurti Red XL')
    expect((await listStockMovements(shop.ctx, redXl?.id ?? '')).map((m) => [m.kind, m.quantity])).toEqual([['opening', 5]])
  })

  it('starts a new design with a name, a price and a made-up style code', async () => {
    const user = userEvent.setup()
    const { shop, session } = await dressShop()
    render(<LangProvider><Products session={session} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: 'Designs' }))
    await user.click(screen.getByRole('button', { name: 'New design' }))
    await user.type(await screen.findByLabelText('Name of the design'), 'Anarkali Gown')
    await user.type(screen.getByLabelText('Selling price (with GST)'), '1500')
    const sizes = screen.getByRole('group', { name: 'Sizes' })
    await user.click(within(sizes).getByRole('button', { name: 'S' }))
    await user.type(within(sizes).getByLabelText('Another size'), '42')
    await user.click(within(sizes).getByRole('button', { name: 'Add the size' }))
    await user.type(within(screen.getByRole('group', { name: 'Colours' })).getByLabelText('Type a colour'), 'Green{Enter}')
    await user.type(screen.getByLabelText('Green 42'), '2')
    await user.click(screen.getByRole('button', { name: 'Save 2 sizes and colours' }))

    // It opens the new design; no print button without a labels screen to go to.
    await screen.findByRole('button', { name: 'Anarkali Gown Green 42: 2' })
    expect(screen.queryByRole('button', { name: 'Print labels for all' })).toBeNull()
    const made = (await listProducts(shop.ctx, { search: 'Anarkali' })).map((p) => [p.name, p.styleCode, p.size, p.colour, p.sellingPrice, p.categoryName, p.stock]).sort()
    expect(made).toEqual([['Anarkali Gown Green 42', 'ANARKALI-GOWN', '42', 'Green', 1500, 'Dresses', 2], ['Anarkali Gown Green S', 'ANARKALI-GOWN', 'S', 'Green', 1500, 'Dresses', 0]])
  })
})

describe('the supplier’s bill', () => {
  it('keeps a photo with a saved purchase', async () => {
    const user = userEvent.setup()
    const { shop, session, actor, blueM } = await dressShop()
    const supplierId = await createSupplier(shop.ctx, actor, { name: 'Kochi Textiles' })
    const purchase = await savePurchase(shop.ctx, actor, { supplierId, billNumber: 'KT-1', lines: [{ productId: blueM, quantity: 2, cost: 280, gstRate: 5 }], paidNow: 0 })
    render(<LangProvider><Purchases session={session} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: /Kochi Textiles/ }))
    const field = await screen.findByRole('group', { name: 'Photo of the supplier’s bill' })
    await user.upload(within(field).getByLabelText('Take a photo'), picture())
    await within(field).findByRole('img')
    expect(await getPhoto(shop.ctx, 'purchase', purchase.id)).toMatchObject({ data: 'AAAA' })
  })
})
