import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'vitest'
import { addVariants, createAlteration, createCategory, createCustomer, createProduct, saveBill, saveSettings, type Actor } from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import { Customers } from '../src/screens/Customers'
import { Home } from '../src/screens/Home'
import type { Session } from '../src/screens/Main'
import { More } from '../src/screens/More'
import { Products } from '../src/screens/Products'
import { Sale } from '../src/screens/Sale'
import { fakePhone } from './fakePlatform'

/*
 * Not a test: with SHOTS=<folder> it writes each main page as a stand-alone
 * HTML file (real data, real stylesheet) so the layout can be looked at in a
 * browser at phone size, in light and dark.
 */
const OUT = process.env.SHOTS ?? ''
const css = readFileSync(join(__dirname, '../src/app.css'), 'utf8')

function save(name: string) {
  for (const theme of ['light', 'dark']) {
    writeFileSync(join(OUT, `${name}-${theme}.html`), `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div id="root">${document.body.innerHTML}</div></body></html>`)
  }
}

describe.skipIf(!OUT)('pages to look at', () => {
  it('writes them', async () => {
    mkdirSync(OUT, { recursive: true })
    localStorage.clear()
    const user = userEvent.setup()
    const shop = await openShop(fakePhone().platform)
    const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
    const actor: Actor = { id: first.user.id, name: 'Sneha' }
    await saveSettings(shop.ctx, actor, { storeName: 'Snehaas Dresses', roundOff: false, sizeAndColour: true, lowStockDefault: 3 })
    const cats = [await createCategory(shop.ctx, actor, { name: 'Kurtis' }), await createCategory(shop.ctx, actor, { name: 'Sarees' }), await createCategory(shop.ctx, actor, { name: 'Kids wear' }), await createCategory(shop.ctx, actor, { name: 'Accessories' })]
    const names = ['Cotton Kurti Printed Long Sleeve', 'Silk Saree Kanchipuram', 'Frock', 'Dupatta', 'Leggings', 'Churidar Set', 'Hair band']
    const products: string[] = []
    for (let i = 0; i < names.length; i += 1) products.push(await createProduct(shop.ctx, actor, { name: names[i], categoryId: cats[i % 4], sellingPrice: 250 + i * 175, mrp: 300 + i * 200, purchasePrice: 150 + i * 100, gstRate: 5, openingStock: i === 2 ? 0 : i + 2, barcode: `P${1000 + i}`, size: ['M', 'L', '', 'Free'][i % 4], colour: ['Blue', 'Red', '', ''][i % 4] }))
    const latha = await createCustomer(shop.ctx, actor, { name: 'Latha Krishnan Nair Puthenpurackal', phone: '9847012345', creditLimit: 5000, address: 'Puthenpurackal House, Near Temple Road, Thrissur', area: 'Thrissur East' })
    await createCustomer(shop.ctx, actor, { name: 'Anu', phone: '9847000001' })
    await saveBill(shop.ctx, actor, { lines: [{ productId: products[0], quantity: 2, unitPrice: 250 }], paymentMethod: 'cash' })
    await saveBill(shop.ctx, actor, { lines: [{ productId: products[1], quantity: 1, unitPrice: 425 }], paymentMethod: 'credit', customerId: latha })
    await createAlteration(shop.ctx, actor, { customerName: 'Latha Krishnan', customerPhone: '9847012345', work: 'Shorten the sleeves and take in the waist', charge: 250, advanceNoted: 100, promisedDay: '2026-12-29', measurements: [{ name: 'Waist', value: '32' }] })
    await addVariants(shop.ctx, actor, { name: 'Anarkali Kurti', categoryId: cats[0], sellingPrice: 899, gstRate: 5, unit: 'Nos', cells: [{ size: 'S', colour: 'Red', openingStock: 2 }, { size: 'M', colour: 'Red', openingStock: 0 }, { size: 'L', colour: 'Red', openingStock: 5 }, { size: 'S', colour: 'Blue', openingStock: 1 }, { size: 'M', colour: 'Blue', openingStock: 4 }] })
    const session = { shop, user: first.user, actor, go: () => undefined } as unknown as Session
    const wrap = (node: React.ReactNode) => render(<LangProvider><div className="app"><div className="app-body">{node}</div><nav className="tabs"><button className="on"><span>🏠</span>Home</button><button><span>🧾</span>Bill</button><button><span>📦</span>Products</button><button><span>👥</span>Customers</button><button><span>☰</span>More</button></nav></div></LangProvider>)

    wrap(<Home session={session} onLock={() => undefined} />)
    await screen.findByText('Sales today')
    save('home'); cleanup()

    wrap(<Sale session={session} active />)
    save('sale-empty')
    await user.type(screen.getByLabelText('Find a product'), 'ku')
    await screen.findAllByRole('button', { name: /Cotton Kurti/ })
    save('sale-search')
    for (const [word, name] of [['kurti', /Cotton Kurti/], ['saree', /Silk Saree/], ['dupatta', /Dupatta/]] as const) {
      await user.clear(screen.getByLabelText('Find a product'))
      await user.type(screen.getByLabelText('Find a product'), word)
      await user.click((await screen.findAllByRole('button', { name }))[0])
    }
    save('sale-cart')
    await user.click(screen.getByRole('button', { name: /Pay/ }))
    await screen.findByText('Cash received')
    save('sale-pay'); cleanup(); localStorage.clear()

    wrap(<Products session={session} />)
    await screen.findByText(/Silk Saree/)
    save('products')
    await user.click(screen.getByRole('button', { name: /Silk Saree/ }))
    await screen.findByLabelText('Name')
    save('product-edit'); cleanup()

    wrap(<Products session={session} />)
    await user.click(await screen.findByRole('button', { name: 'Designs' }))
    await user.click(await screen.findByRole('button', { name: /Anarkali/ }))
    await new Promise((done) => setTimeout(done, 400))
    save('design'); cleanup()

    wrap(<Customers session={session} />)
    await screen.findByText(/Latha/)
    save('customers')
    await user.click(screen.getByRole('button', { name: /Latha/ }))
    await screen.findAllByText(/Latha/)
    await new Promise((done) => setTimeout(done, 300))
    save('customer-view'); cleanup()

    wrap(<More session={session} onSignOut={() => undefined} onLock={() => undefined} onUser={() => undefined} />)
    save('more'); cleanup()
    const pages = ['Estimates', 'Alteration orders', 'Returns', 'Offers and gift vouchers', 'Cash register', 'Expenses', 'Money to collect', 'Reports', 'Files for the accountant', 'Stock', 'Purchases', 'Suppliers', 'Labels', 'Employees', 'Staff', 'My PIN and password', 'Activity log', 'Printer', 'Backup', 'Settings', 'More settings', 'User guide', 'About']
    for (const page of pages) {
      wrap(<More session={session} onSignOut={() => undefined} onLock={() => undefined} onUser={() => undefined} />)
      await user.click(screen.getByRole('button', { name: page }))
      await new Promise((done) => setTimeout(done, 400))
      save(`m-${page.toLowerCase().replace(/[^a-z]+/g, '-')}`); cleanup()
    }
  }, 120000)
})
