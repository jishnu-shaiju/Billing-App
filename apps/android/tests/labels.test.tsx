import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createCategory, createProduct, getSettings, saveSettings, searchActivity } from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import { Labels } from '../src/screens/Labels'
import type { Session } from '../src/screens/Main'
import { fakePhone, type FakePhone } from './fakePlatform'

const LABEL_PRINTER = { name: '4B-2054N', address: 'AA:BB:CC:DD:EE:FF' }
const sentText = (phone: FakePhone, index: number) => String.fromCharCode(...Array.from(phone.printed[index].bytes))

async function shopWithProducts(phone: FakePhone) {
  phone.printer.paired.push(LABEL_PRINTER)
  const shop = await openShop(phone.platform)
  const { user } = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'owner-pass-77' })
  const actor = { id: user.id, name: user.fullName }
  const categoryId = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, actor, { name: 'Kurti Blue', nameMl: 'കുർത്തി', barcode: 'K100', categoryId, sellingPrice: 450, mrp: 500, size: 'M', colour: 'Blue', openingStock: 5 })
  const saree = await createProduct(shop.ctx, actor, { name: 'Saree Red', barcode: '4006381333931', categoryId, sellingPrice: 1200.5, openingStock: 2 })
  const session: Session = { shop, user, actor, go: () => undefined }
  return { shop, session, kurti, saree }
}

const show = (session: Session, productIds?: string[]) => render(<LangProvider><Labels session={session} onBack={() => undefined} productIds={productIds} /></LangProvider>)

describe('the Labels screen', () => {
  it('prints the chosen product’s label, with its copies, on the chosen label printer', async () => {
    const user = userEvent.setup()
    const phone = fakePhone()
    const { shop, session, kurti } = await shopWithProducts(phone)
    show(session, [kurti])

    await screen.findByLabelText('Labels of Kurti Blue')
    // Nothing can be printed before a label printer is chosen.
    expect((screen.getByRole('button', { name: 'Print 1 label' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Choose the label printer from the list. It is not the receipt printer.')).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: /4B-2054N/ }))
    await waitFor(async () => expect((await getSettings(shop.ctx)).labelPrinter).toBe(LABEL_PRINTER.address))

    await user.click(screen.getByRole('button', { name: 'One label more of Kurti Blue' }))
    await user.click(screen.getByRole('button', { name: 'One label more of Kurti Blue' }))
    await user.click(await screen.findByRole('button', { name: 'Print 3 labels' }))
    await screen.findByText('3 labels were sent to the printer.')

    expect(phone.printed.length).toBe(1)
    expect(phone.printed[0].address).toBe(LABEL_PRINTER.address)
    const text = sentText(phone, 0)
    expect(text.startsWith('SIZE 50 mm,25 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\n')).toBe(true)
    expect(text).toContain('TEXT 120,8,"3",0,1,1,"Kurti Blue"\r\n')
    expect(text).toContain('TEXT 152,34,"2",0,1,1,"M / Blue"\r\n')
    expect(text).toMatch(/BARCODE 81,56,"128",\d+,0,0,3,3,"K100"\r\n/)
    expect(text).toMatch(/TEXT 176,\d+,"2",0,1,1,"K100"\r\n/)
    // The price has "₹", which the printer has no letter for: it goes as a picture.
    expect(text).toMatch(/BITMAP 12,\d+,47,32,0,/)
    expect(text.endsWith('PRINT 3\r\n')).toBe(true)
    expect((await searchActivity(shop.ctx)).some((entry) => entry.action === 'labels:print')).toBe(true)
  })

  it('finds products, sets one label for each in stock, and prints a label per product', async () => {
    const user = userEvent.setup()
    const phone = fakePhone()
    const { shop, session } = await shopWithProducts(phone)
    await saveSettings(shop.ctx, session.actor, { labelPrinter: LABEL_PRINTER.address, storeName: 'Sneha Dresses' })
    show(session)

    expect(await screen.findByText('Find the products that need labels.')).toBeTruthy()
    await user.type(screen.getByLabelText('Find a product'), 'Kurti')
    await user.click(await screen.findByRole('button', { name: /Kurti Blue/ }))
    await user.type(screen.getByLabelText('Find a product'), 'Saree')
    await user.click(await screen.findByRole('button', { name: /Saree Red/ }))
    await user.click(screen.getByRole('button', { name: 'One label for each in stock' }))
    expect((screen.getByLabelText('Labels of Kurti Blue') as HTMLInputElement).value).toBe('5')
    expect((screen.getByLabelText('Labels of Saree Red') as HTMLInputElement).value).toBe('2')
    expect(screen.getByRole('img', { name: 'Label preview' }).textContent).toContain('Kurti Blue')

    await user.click(screen.getByRole('button', { name: 'Print 7 labels' }))
    await screen.findByText('7 labels were sent to the printer.')
    const text = sentText(phone, 0)
    expect(text.match(/CLS\r\n/g)?.length).toBe(2)
    expect(text).toContain('PRINT 5\r\n')
    expect(text).toContain('"Sneha Dresses"')
    expect(text).toMatch(/BARCODE 57,\d+,"EAN13",\d+,0,0,3,3,"4006381333931"\r\n/)
    expect(text.endsWith('PRINT 2\r\n')).toBe(true)

    // Taken off the list, a product is not printed.
    await user.click(screen.getByRole('button', { name: 'Take Saree Red off the list' }))
    expect(screen.getByRole('button', { name: 'Print 5 labels' })).toBeTruthy()
  })

  it('prints one test label, and says so plainly when the printer cannot be reached', async () => {
    const user = userEvent.setup()
    const phone = fakePhone()
    const { shop, session } = await shopWithProducts(phone)
    await saveSettings(shop.ctx, session.actor, { labelPrinter: LABEL_PRINTER.address })
    show(session)

    await user.click(await screen.findByRole('button', { name: 'Print one test label' }))
    await screen.findByText('The test label was sent to the printer.')
    const text = sentText(phone, 0)
    expect(text).toContain('BOX 4,4,396,196,2\r\n')
    expect(text).toContain('"TEST LABEL - TOP"')
    expect(text).toContain('"50 x 25 mm"')
    expect(text).toContain('"TEST-1234"')
    expect(text.endsWith('PRINT 1\r\n')).toBe(true)

    phone.printer.on = false
    await user.click(screen.getByRole('button', { name: 'Print one test label' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The printer is switched off or out of range.')
    expect(phone.printed.length).toBe(1)
  })

  it('keeps the label size and the fixes for a printer that prints wrong', async () => {
    const user = userEvent.setup()
    const phone = fakePhone()
    const { shop, session, kurti } = await shopWithProducts(phone)
    await saveSettings(shop.ctx, session.actor, { labelPrinter: LABEL_PRINTER.address })
    const first = show(session, [kurti])

    await screen.findByLabelText('Labels of Kurti Blue')
    await user.selectOptions(screen.getByLabelText('Label size'), '40x30')
    expect(localStorage.getItem('labels.size')).toBe('40x30')
    await user.click(screen.getByRole('button', { name: 'If the label prints wrong' }))
    const sheet = within(screen.getByRole('dialog'))
    await user.click(sheet.getByLabelText('The label comes out upside down: turn it'))
    await user.click(sheet.getByRole('button', { name: 'Letters only' }))
    await user.click(sheet.getByRole('button', { name: 'Close' }))
    first.unmount()

    // Opened again, the choices are still there and the print follows them.
    show(session, [kurti])
    await screen.findByLabelText('Labels of Kurti Blue')
    expect((screen.getByLabelText('Label size') as HTMLSelectElement).value).toBe('40x30')
    await user.click(await screen.findByRole('button', { name: 'Print 1 label' }))
    await screen.findByText('1 label was sent to the printer.')
    const text = sentText(phone, 0)
    expect(text.startsWith('SIZE 40 mm,30 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 0\r\n')).toBe(true)
    expect(text).not.toContain('BITMAP')
    expect(text).toContain('"Rs.450"')
  })

  it('says what to do when no printer is paired', async () => {
    const phone = fakePhone()
    const { session } = await shopWithProducts(phone)
    phone.printer.paired.length = 0
    show(session)
    expect(await screen.findByText('No paired printers. Switch the printer on, pair it in Android’s Bluetooth settings, then come back.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Print one test label' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
