import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { getBill, getSettings, listBills, listProducts, pendingPrintJobs, saveSettings, stockOf } from '@shop/data'
import { printBill } from '../src/flows/print'
import { App } from '../src/App'
import { LangProvider } from '../src/lang'
import { openShop } from '../src/platform/boot'
import { fakePhone, type FakePhone } from './fakePlatform'

const OWNER_PASSWORD = 'owner-pass-77'
const BACKUP_PASSWORD = 'backup-pass-88'

function start(phone: FakePhone) {
  return render(<LangProvider><App platform={phone.platform} /></LangProvider>)
}

async function setUpShop(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Set up a new shop' }))
  await user.type(screen.getByLabelText('Your name'), 'Sneha')
  await user.type(screen.getByLabelText('Username'), 'sneha')
  await user.type(screen.getByLabelText('Password'), OWNER_PASSWORD)
  await user.type(screen.getByLabelText('Type the password again'), OWNER_PASSWORD)
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByText('Write this code down')
  await user.click(screen.getByRole('button', { name: 'I have written it down' }))
  await user.type(await screen.findByLabelText('Shop name'), 'Sneha Dresses')
  await user.click(screen.getByLabelText('Products have a size and a colour (clothes, footwear)'))
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await user.click(await screen.findByRole('button', { name: 'Skip: start with an empty shop' }))
  await user.type(await screen.findByLabelText('Backup password'), BACKUP_PASSWORD)
  await user.type(screen.getByLabelText('Type the password again'), BACKUP_PASSWORD)
  await user.click(screen.getByRole('button', { name: 'Finish' }))
  await screen.findByRole('button', { name: 'New bill' }, { timeout: 20000 })
}

async function addProduct(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: /Products/ }))
  await user.click(await screen.findByRole('button', { name: 'Add' }))
  await user.type(await screen.findByLabelText('Name'), 'Kurti Blue')
  await user.type(screen.getByLabelText('Barcode or code'), 'K100')
  await user.type(screen.getByLabelText('Name of the new category'), 'Dresses')
  await user.type(screen.getByLabelText('Size'), 'M')
  await user.type(screen.getByLabelText('Selling price (with GST)'), '450')
  await user.type(screen.getByLabelText('Purchase price'), '300')
  await user.type(screen.getByLabelText('Stock in the shop now'), '5')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await screen.findByText('Kurti Blue')
}

describe('a shop on a new phone', () => {
  it('is set up, sells, prints, backs up and comes back on another phone', async () => {
    const user = userEvent.setup()
    const phone = fakePhone()
    const first = start(phone)
    await setUpShop(user)
    expect(screen.getByText('Sneha Dresses')).toBeTruthy()

    const shop = await openShop(phone.platform)
    expect(await getSettings(shop.ctx)).toMatchObject({ storeName: 'Sneha Dresses', sizeAndColour: true })

    await addProduct(user)
    expect((await listProducts(shop.ctx))[0]).toMatchObject({ name: 'Kurti Blue', barcode: 'K100', size: 'M', stock: 5, categoryName: 'Dresses' })

    // The receipt printer is chosen in More › Printer.
    await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: /More/ }))
    await user.click(await screen.findByRole('button', { name: /^Printer/ }))
    await user.click(await screen.findByRole('button', { name: /KP307/ }))
    await waitFor(async () => expect((await getSettings(shop.ctx)).receiptPrinter).toBe('00:11:22:33:44:55'))

    // A bill: typed code, two of them, paid in cash with change.
    await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: /Bill/ }))
    await user.type(screen.getByLabelText('Find a product'), 'K100{Enter}')
    await screen.findByRole('button', { name: 'One more of Kurti Blue' })
    await user.click(screen.getByRole('button', { name: 'One more of Kurti Blue' }))
    await user.click(screen.getByRole('button', { name: 'Pay' }))
    await user.type(await screen.findByLabelText('Cash received'), '1000')
    expect(screen.getByText('Give back ₹100.00')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Save the bill' }))
    await screen.findByText('Bill saved')
    await screen.findByText('The receipt is printed.')
    const bills = await listBills(shop.ctx)
    expect(bills).toMatchObject([{ total: 900, status: 'paid', paymentMethod: 'cash', userName: 'Sneha' }])
    expect(await stockOf(shop.ctx, (await listProducts(shop.ctx))[0].id)).toBe(3)
    expect(phone.printed).toHaveLength(1)
    expect(phone.printed[0].address).toBe('00:11:22:33:44:55')
    // English and Malayalam (the default): the whole receipt goes out as a picture.
    expect([...phone.printed[0].bytes.subarray(0, 5)]).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30])
    // English only: the printer's own letters.
    await saveSettings(shop.ctx, { id: null, name: 'test' }, { receiptLanguage: 'en' })
    expect(await printBill(shop, (await getBill(shop.ctx, bills[0].id))!, true)).toEqual({ state: 'printed' })
    expect(new TextDecoder('latin1').decode(phone.printed[1].bytes)).toContain(bills[0].number)
    expect(new TextDecoder('latin1').decode(phone.printed[1].bytes)).toContain('Kurti Blue')

    // The printer is switched off: the sale is still saved and the receipt waits.
    phone.printer.on = false
    await user.click(screen.getByRole('button', { name: 'New bill' }))
    await user.type(screen.getByLabelText('Find a product'), 'K100{Enter}')
    await screen.findByRole('button', { name: 'One more of Kurti Blue' })
    await user.click(screen.getByRole('button', { name: 'Pay' }))
    await user.click(await screen.findByRole('button', { name: 'Save the bill' }))
    await screen.findByText(/The receipt did not print\. The bill is saved/)
    expect(await listBills(shop.ctx)).toHaveLength(2)
    expect(await pendingPrintJobs(shop.ctx)).toHaveLength(1)

    // The daily backup was made at sign-in; a second one is sent off the phone by hand.
    await waitFor(() => expect(phone.backups.size).toBe(1), { timeout: 20000 })
    await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: /More/ }))
    await user.click(await screen.findByRole('button', { name: /^Backup/ }))
    await user.click(await screen.findByRole('button', { name: 'Send backup' }))
    await screen.findByText(/was handed to the share screen/, undefined, { timeout: 20000 })
    expect(phone.shared).toHaveLength(1)
    const backup = [...phone.backups.values()].pop() as Uint8Array
    expect(new TextDecoder('latin1').decode(backup)).not.toContain('Kurti Blue')
    first.unmount()

    // A new phone: restore the backup, sign in as on the old phone, and the bills are there.
    localStorage.clear()
    const newPhone = fakePhone()
    const second = start(newPhone)
    await user.click(await screen.findByRole('button', { name: 'Restore a backup from another phone' }))
    newPhone.pickNext('shop-backup.posbackup', backup)
    await user.click(screen.getByRole('button', { name: 'Choose the backup file' }))
    await screen.findByText('Sneha Dresses')
    await user.type(screen.getByLabelText('Backup password'), 'not-the-password')
    await user.click(screen.getByRole('button', { name: 'Restore' }))
    await screen.findByText('That is not the password this backup was made with.', undefined, { timeout: 20000 })
    newPhone.pickNext('shop-backup.posbackup', backup)
    await user.click(screen.getByRole('button', { name: 'Choose the backup file' }))
    await user.type(await screen.findByLabelText('Backup password'), BACKUP_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Restore' }))
    await screen.findByText('The backup is restored', undefined, { timeout: 20000 })
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(newPhone.reloads).toBe(1)
    second.unmount()

    // What the reload does: the app starts again on the restored database.
    start(newPhone)
    await user.type(await screen.findByLabelText('Username'), 'sneha')
    await user.type(screen.getByLabelText('Password'), OWNER_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('button', { name: 'New bill' })
    const restored = await openShop(newPhone.platform)
    expect(restored.ctx.device.id).toBe(shop.ctx.device.id)
    expect((await listBills(restored.ctx)).map((b) => b.number)).toEqual((await listBills(shop.ctx)).map((b) => b.number))
    expect(await stockOf(restored.ctx, (await listProducts(restored.ctx))[0].id)).toBe(2)
  }, 120000)
})
