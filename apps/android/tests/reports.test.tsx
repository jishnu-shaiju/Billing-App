import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { unzipSync, strFromU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { createCategory, createProduct, saveBill, saveSettings, type Actor } from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import { reportHtml } from '../src/flows/reportFiles'
import { Reports } from '../src/screens/Reports'
import type { Session } from '../src/screens/Main'
import { fakePhone } from './fakePlatform'

async function shopWithSales() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const actor: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, actor, { storeName: 'Sneha Dresses', roundOff: false })
  const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, actor, { name: 'Kurti <Blue>', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }], paymentMethod: 'cash', amountReceived: 900 })
  await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'upi' })
  const session = { shop, user: first.user, actor, go: () => undefined } as unknown as Session
  return { phone, session }
}

describe('Reports', () => {
  it('shows a report for the chosen dates and sends it as Excel, CSV and a page to print', async () => {
    const user = userEvent.setup()
    const { phone, session } = await shopWithSales()
    render(<LangProvider><Reports session={session} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: /Sales by product/ }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Kurti <Blue>')).toBeTruthy()
    expect(within(table).getAllByText('1,350.00').length).toBe(2) // the line and the total
    await user.click(screen.getByRole('button', { name: 'Send as Excel' }))
    await user.click(screen.getByRole('button', { name: 'Send as CSV' }))
    await user.click(screen.getByRole('button', { name: 'Print or save as PDF' }))
    await screen.findByRole('button', { name: 'Print or save as PDF' })
    expect(phone.shared.map((file) => file.tempName)).toEqual(['Sales-by-product.xlsx', 'Sales-by-product.csv'])
    const csv = new TextDecoder().decode(phone.temp.get('Sales-by-product.csv'))
    expect(csv).toContain('"Kurti <Blue>","Dresses","3","1350"')
    const sheet = strFromU8(unzipSync(phone.temp.get('Sales-by-product.xlsx')!)['xl/worksheets/sheet1.xml'])
    expect(sheet).toContain('Sneha Dresses')
    expect(sheet).toContain('1350')
    expect(phone.pages).toHaveLength(1)
    expect(phone.pages[0].html).toContain('Kurti &lt;Blue&gt;')
    expect(phone.pages[0].html).not.toContain('<Blue>')

    await user.selectOptions(screen.getByLabelText('Dates'), 'yesterday')
    expect(await screen.findByText('Nothing to show for these dates.')).toBeTruthy()
  })

  it('escapes every value on the printed page', () => {
    const html = reportHtml({ title: 'A & B', lines: ['<script>x</script>'], rows: [{ productName: '"><img src=x>', totalSales: 5 }], label: (text) => text })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).toContain('A &amp; B')
  })
})
