import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCategory, createCustomer, createProduct, getPhoto, getSettings, saveBill, saveSettings, setPhoto, SHOP_LOGO, cancelBill, type Actor, type Bill } from '@shop/data'
import { layoutDocument } from '@shop/printing'
import { billFileName, billHtml, billPictureRows, shareBillPdf, shareBillPicture, type BillRow } from '../src/flows/billShare'
import { billAsText, printBill, receiptDocument, receiptLogo } from '../src/flows/print'
import { LangProvider } from '../src/lang'
import { forgetPhotos } from '../src/photo'
import { openShop } from '../src/platform/boot'
import { Bills } from '../src/screens/Bills'
import type { Session } from '../src/screens/Main'
import { More } from '../src/screens/More'
import { fakePhone } from './fakePlatform'

// jsdom has no real canvas: the drawing step is replaced. What is drawn is decided before it, and that is what is tested.
const canvas = vi.hoisted(() => ({
  drawn: [] as Array<{ rows: unknown[]; logoSrc: string | null }>,
  pixels: null as null | { pixels: Uint8ClampedArray; width: number; height: number },
  reads: 0,
}))
vi.mock('../src/flows/billCanvas', () => ({
  drawBillPicture: async (rows: unknown[], logoSrc: string | null) => {
    canvas.drawn.push({ rows, logoSrc })
    // The first bytes of every PNG file.
    return Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
  },
  picturePixels: async () => {
    canvas.reads += 1
    if (!canvas.pixels) throw new Error('This phone cannot read the picture.')
    return canvas.pixels
  },
}))
vi.mock('../src/photoShrink', () => ({ shrinkPicture: async () => ({ mime: 'image/png', data: 'AAAA', width: 2, height: 2 }) }))

async function shopWithGoods() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const actor: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(shop.ctx, actor, { storeName: 'Sneha Dresses', address: 'Main Road, Thrissur', phone: '0487 2220000', gstNumber: '32ABCDE1234F1Z5', roundOff: false, receiptLanguage: 'en', receiptFooter: 'No exchange without the bill' })
  const dresses = await createCategory(shop.ctx, actor, { name: 'Dresses' })
  const kurti = await createProduct(shop.ctx, actor, { name: 'Kurti', nameMl: 'കുർത്തി', categoryId: dresses, sellingPrice: 450, mrp: 500, gstRate: 5, openingStock: 20 })
  const saree = await createProduct(shop.ctx, actor, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, gstRate: 12, openingStock: 20 })
  const pins = await createProduct(shop.ctx, actor, { name: 'Safety pins', categoryId: dresses, sellingPrice: 10, gstRate: 0, openingStock: 50 })
  const session = { shop, user: first.user, actor, go: () => undefined } as unknown as Session
  return { phone, shop, actor, session, kurti, saree, pins }
}

const rowsOf = (rows: BillRow[], kind: BillRow['kind']) => rows.filter((row) => row.kind === kind)
const pairs = (rows: BillRow[]) => Object.fromEntries(rows.filter((row) => row.kind === 'pair' || row.kind === 'sub' || row.kind === 'total').map((row) => [row.left, row.right]))

beforeEach(() => {
  canvas.drawn.length = 0
  canvas.pixels = null
  canvas.reads = 0
  forgetPhotos()
})

describe('what is on a bill sent as a picture', () => {
  it('a cash bill: the shop, the number and day, the lines, the total and how it was paid', async () => {
    const { shop, actor, pins } = await shopWithGoods()
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: pins, quantity: 3, unitPrice: 10 }], paymentMethod: 'cash' })
    const settings = await getSettings(shop.ctx)
    const rows = billPictureRows(bill, settings, 'en')

    expect(rows[0]).toEqual({ kind: 'shop', left: 'Sneha Dresses' })
    expect(rowsOf(rows, 'centre').map((row) => row.left)).toEqual(['Main Road, Thrissur', 'Phone: 0487 2220000', 'GSTIN: 32ABCDE1234F1Z5', 'Invoice', 'No exchange without the bill', 'Thank you for shopping!'])
    const number = rows.find((row) => row.left === `No: ${bill.number}`)
    expect(number?.right).toMatch(/^\d\d\/\d\d\/\d{4}$/)
    expect(rowsOf(rows, 'head')).toEqual([{ kind: 'head', cells: ['#', 'Item', 'Qty', 'Rate', 'Amt'] }])
    expect(rowsOf(rows, 'item')).toEqual([{ kind: 'item', cells: ['1', 'Safety pins', '3 Nos', '10.00', '30.00'] }])
    expect(rowsOf(rows, 'total')).toEqual([{ kind: 'total', left: 'Total', right: '₹30.00' }])
    expect(pairs(rows)).toMatchObject({ 'Items: 1': 'Total qty: 3', Subtotal: '30.00', 'Received · Cash': '30.00' })
    // A walk-in sale names no customer; a bill paid in full shows no due; no GST, no GST table; no logo, no logo row.
    expect(rows.some((row) => /Bill To|Due|Tax/.test(row.left ?? ''))).toBe(false)
    expect(rowsOf(rows, 'gst')).toEqual([])
    expect(rowsOf(rows, 'logo')).toEqual([])
    expect(rowsOf(rows, 'stamp')).toEqual([])
  })

  it('a bill on credit: the customer, what was received and the balance due', async () => {
    const { shop, actor, saree } = await shopWithGoods()
    const latha = await createCustomer(shop.ctx, actor, { name: 'Latha', phone: '9847012345', creditLimit: 5000 })
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: saree, quantity: 1, unitPrice: 1200 }], customerId: latha, paymentMethod: 'cash', amountReceived: 500 })
    const rows = billPictureRows(bill, await getSettings(shop.ctx), 'en', { logo: true })

    expect(rows[0]).toEqual({ kind: 'logo' })
    expect(rows).toContainEqual({ kind: 'pair', left: 'Bill To: Latha', right: '9847012345' })
    expect(pairs(rows)).toMatchObject({ 'Received · Cash': '500.00', Due: '₹700.00', Total: '₹1200.00' })
    expect(rows.find((row) => row.left === 'Due')?.emphasis).toBe('due')

    const whole = await saveBill(shop.ctx, actor, { lines: [{ productId: saree, quantity: 1, unitPrice: 1200 }], customerId: latha, paymentMethod: 'credit' })
    expect(pairs(billPictureRows(whole, await getSettings(shop.ctx), 'en'))).toMatchObject({ Received: '0.00', Due: '₹1200.00' })
  })

  it('discount, MRP and GST: every figure is the one the printed receipt has', async () => {
    const { shop, actor, kurti, saree } = await shopWithGoods()
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 2, unitPrice: 450 }, { productId: saree, quantity: 1, unitPrice: 1200 }], discount: 100, paymentMethod: 'split', payments: [{ method: 'cash', amount: 1000 }, { method: 'upi', amount: 1000 }] })
    const settings = await getSettings(shop.ctx)
    const rows = billPictureRows(bill, settings, 'en')
    const text = billAsText(bill, settings)
    const onReceipt = (label: string) => text.split('\n').find((line) => line.trimStart().startsWith(label))?.trim().split(/\s+/).pop()

    expect(bill.total).toBe(2000)
    expect(rowsOf(rows, 'item').map((row) => row.cells)).toEqual([['1', 'Kurti', '2 Nos', '450.00', '900.00'], ['2', 'Saree', '1 Nos', '1200.00', '1200.00']])
    expect(rowsOf(rows, 'note').map((row) => row.left)).toEqual(['MRP 500.00'])
    const shown = pairs(rows)
    expect(shown.Total).toBe('₹2000.00')
    expect(shown.Subtotal).toBe(onReceipt('Subtotal'))
    expect(shown.Tax).toBe(onReceipt('Tax'))
    expect(shown.Tax).toBe(bill.tax.toFixed(2))
    // You saved = below MRP (2 × 50) + the discount (100), with its parts under it.
    expect(shown['You saved']).toBe('₹200.00')
    expect(shown).toMatchObject({ 'Below MRP': '100.00', Discount: '100.00', Received: '2000.00', Cash: '1000.00', UPI: '1000.00' })
    // The GST table: its heading, then one row a rate, the same as on the receipt.
    const gst = rowsOf(rows, 'gst')
    expect(gst[0]).toEqual({ kind: 'gst', cells: ['GST%', 'Taxable', 'CGST', 'SGST'], emphasis: 'bold' })
    expect(gst.slice(1).map((row) => row.cells?.[0])).toEqual(['5%', '12%'])
    for (const row of gst.slice(1)) expect(text).toMatch(new RegExp(`${row.cells?.[0]}\\s+${row.cells?.[1]}\\s+${row.cells?.[2]}\\s+${row.cells?.[3]}`))
    expect(shown.Due).toBeUndefined()
  })

  it('Malayalam when the app is in Malayalam; English and Malayalam when the receipts are', async () => {
    const { shop, actor, kurti } = await shopWithGoods()
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    const settings = await getSettings(shop.ctx)
    const ml = billPictureRows(bill, settings, 'ml')
    expect(rowsOf(ml, 'head')).toEqual([{ kind: 'head', cells: ['#', 'സാധനം', 'അളവ്', 'വില', 'തുക'] }])
    expect(rowsOf(ml, 'item')[0].cells?.[1]).toBe('കുർത്തി')
    expect(rowsOf(ml, 'total')).toEqual([{ kind: 'total', left: 'ആകെ', right: '₹450.00' }])
    expect(pairs(ml)).toMatchObject({ 'ലഭിച്ചത് · പണം': '450.00' })
    expect(ml[ml.length - 1]).toEqual({ kind: 'centre', left: 'നന്ദി, വീണ്ടും വരിക!', emphasis: 'soft' })
    // The figures are the same in every language.
    expect(rowsOf(ml, 'item')[0].cells?.slice(2)).toEqual(rowsOf(billPictureRows(bill, settings, 'en'), 'item')[0].cells?.slice(2))

    const both = billPictureRows(bill, { ...settings, receiptLanguage: 'both' }, 'en')
    expect(rowsOf(both, 'head').length).toBe(2)
    expect(rowsOf(both, 'item')[0].cells?.[1]).toBe('Kurti')
    expect(rowsOf(both, 'note').map((row) => row.left)).toContain('കുർത്തി')
    expect(rowsOf(both, 'total')[0].left).toBe('Total / ആകെ')
  })

  it('a cancelled bill says so at the top', async () => {
    const { shop, actor, pins } = await shopWithGoods()
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: pins, quantity: 1, unitPrice: 10 }], paymentMethod: 'cash' })
    await cancelBill(shop.ctx, actor, bill.id, 'Wrong item', null)
    const rows = billPictureRows({ ...bill, status: 'cancelled' } as Bill, await getSettings(shop.ctx), 'en')
    expect(rows[0]).toEqual({ kind: 'stamp', left: 'CANCELLED' })
  })

  it('the page for the print screen escapes what the shop typed and carries the logo inside itself', () => {
    const rows: BillRow[] = [{ kind: 'logo' }, { kind: 'shop', left: 'A & B <Stores>' }, { kind: 'rule' }, { kind: 'head', cells: ['#', 'Item', 'Qty', 'Rate', 'Amt'] }, { kind: 'item', cells: ['1', '<b>Soap</b>', '1 Nos', '30.00', '30.00'] }, { kind: 'note', left: 'MRP 35.00' }, { kind: 'total', left: 'Total', right: '₹30.00' }]
    const html = billHtml(rows, 'A-1 "x"', 'data:image/png;base64,AAAA')
    expect(html).toContain('A &amp; B &lt;Stores&gt;')
    expect(html).toContain('&lt;b&gt;Soap&lt;/b&gt;')
    expect(html).not.toContain('<b>Soap')
    expect(html).toContain('<title>A-1 &quot;x&quot;</title>')
    expect(html).toContain('<img src="data:image/png;base64,AAAA"')
    expect(html).not.toMatch(/<script|https?:/)
    // Only a picture kept by the app goes in; anything else is left out.
    expect(billHtml(rows, 'A-1', 'https://example.com/x.png')).not.toContain('<img')
    expect(billHtml(rows, 'A-1', 'data:image/png;base64,AA"onerror="x')).not.toContain('<img')
    expect(billHtml(rows, 'A-1')).not.toContain('<img')
  })

  it('names the working file with letters the phone accepts', () => {
    expect(billFileName('INV/A-000012', 'png')).toBe('bill-INV-A-000012.png')
    expect(billFileName('ബിൽ', 'png')).toBe('bill-copy.png')
  })
})

describe('sending a bill', () => {
  it('writes a PNG and hands it to the share screen, with the logo when the shop has one', async () => {
    const { phone, shop, actor, pins } = await shopWithGoods()
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: pins, quantity: 1, unitPrice: 10 }], paymentMethod: 'cash' })
    await shareBillPicture(shop, bill, 'en')
    const name = billFileName(bill.number, 'png')
    expect(phone.shared).toEqual([{ title: bill.number, uri: undefined, tempName: name, mimeType: 'image/png' }])
    expect([...(phone.temp.get(name) ?? [])].slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(canvas.drawn[0].logoSrc).toBeNull()

    await setPhoto(shop.ctx, actor, 'shop', SHOP_LOGO, { mime: 'image/png', data: 'AAAA', width: 2, height: 2 })
    const next = await saveBill(shop.ctx, actor, { lines: [{ productId: pins, quantity: 2, unitPrice: 10 }], paymentMethod: 'cash' })
    await shareBillPicture(shop, next, 'en')
    expect(canvas.drawn[1].logoSrc).toBe('data:image/png;base64,AAAA')
    expect((canvas.drawn[1].rows[0] as BillRow).kind).toBe('logo')
    // Only the newest picture is kept on the phone.
    expect([...phone.temp.keys()].filter((key) => key.endsWith('.png'))).toEqual([billFileName(next.number, 'png')])

    await shareBillPdf(shop, next, 'en')
    expect(phone.pages.length).toBe(1)
    expect(phone.pages[0].jobName).toBe(next.number)
    expect(phone.pages[0].html).toContain('Sneha Dresses')
    expect(phone.pages[0].html).toContain('<img src="data:image/png;base64,AAAA"')
  })

  it('the bill page has "Send as a picture" and "Print or save as PDF", beside the old buttons', async () => {
    const user = userEvent.setup()
    const { phone, shop, actor, session, pins } = await shopWithGoods()
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: pins, quantity: 3, unitPrice: 10 }], paymentMethod: 'cash' })
    render(<LangProvider><Bills session={session} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: new RegExp(bill.number) }))
    expect(await screen.findByRole('button', { name: 'Print the receipt' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Send as a picture' }))
    await vi.waitFor(() => expect(phone.shared.length).toBe(1))
    expect(phone.shared[0]).toMatchObject({ title: bill.number, mimeType: 'image/png', tempName: billFileName(bill.number, 'png') })
    expect((canvas.drawn[0].rows as BillRow[]).find((row) => row.kind === 'total')).toEqual({ kind: 'total', left: 'Total', right: '₹30.00' })

    await user.click(screen.getByRole('button', { name: 'Print or save as PDF' }))
    await vi.waitFor(() => expect(phone.pages.length).toBe(1))
    expect(phone.pages[0].html).toContain('Safety pins')
  })

  it('says so when the picture cannot be shared', async () => {
    const user = userEvent.setup()
    const { phone, shop, actor, session, pins } = await shopWithGoods()
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: pins, quantity: 1, unitPrice: 10 }], paymentMethod: 'cash' })
    phone.platform.files.shareFile = async () => { throw new Error('No app on this phone can receive this.') }
    render(<LangProvider><Bills session={session} onBack={() => undefined} /></LangProvider>)
    await user.click(await screen.findByRole('button', { name: new RegExp(bill.number) }))
    await user.click(await screen.findByRole('button', { name: 'Send as a picture' }))
    expect((await screen.findByRole('alert')).textContent).toBe('No app on this phone can receive this.')
  })
})

describe('the shop logo', () => {
  it('is chosen in Settings, under About the shop, and kept as a PNG', async () => {
    const user = userEvent.setup()
    const { shop, session } = await shopWithGoods()
    render(<LangProvider><More session={session} onSignOut={() => undefined} onLock={() => undefined} onUser={() => undefined} /></LangProvider>)
    await user.click(screen.getByRole('button', { name: /Settings$/ }))
    const field = await screen.findByRole('group', { name: 'Shop logo' })
    expect(screen.getByText(/printed at the top of receipts/)).toBeTruthy()
    const input = field.querySelector('input[type=file]:not([capture])') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } })
    await vi.waitFor(async () => expect(await getPhoto(shop.ctx, 'shop', SHOP_LOGO)).toMatchObject({ mime: 'image/png', data: 'AAAA' }))
    expect(await screen.findByRole('img', { name: 'Shop logo' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Remove the photo' }))
    await vi.waitFor(async () => expect(await getPhoto(shop.ctx, 'shop', SHOP_LOGO)).toBeNull())
  })

  it('goes at the top of the printed receipt, made into dots once', async () => {
    const { phone, shop, actor, pins } = await shopWithGoods()
    await saveSettings(shop.ctx, actor, { receiptPrinter: 'AA:BB' } as never)
    const settings = await getSettings(shop.ctx)
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: pins, quantity: 1, unitPrice: 10 }], paymentMethod: 'cash' })
    expect(await receiptLogo(shop, settings)).toBeNull()
    expect(await printBill(shop, bill, true)).toEqual({ state: 'printed' })
    const plain = phone.printed[0].bytes

    await setPhoto(shop.ctx, actor, 'shop', SHOP_LOGO, { mime: 'image/png', data: 'AAAA', width: 16, height: 4 })
    // A 16 × 4 logo: black, with a see-through bottom row.
    const pixels = new Uint8ClampedArray(16 * 4 * 4)
    for (let i = 0; i < 16 * 3; i += 1) pixels[i * 4 + 3] = 255
    canvas.pixels = { pixels, width: 16, height: 4 }
    const logo = await receiptLogo(shop, settings)
    expect(logo).toMatchObject({ width: 16, height: 3 })
    expect(layoutDocument(receiptDocument(bill, settings, [], logo))[0]).toMatchObject({ kind: 'image', align: 'center' })

    expect(await printBill(shop, bill, true)).toEqual({ state: 'printed' })
    const withLogo = phone.printed[1].bytes
    // ESC @, then the picture: GS v 0, 72 bytes a row (576 dots), 3 rows; then the receipt as before.
    expect([...withLogo.subarray(0, 10)]).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, 72, 0, 3, 0])
    expect(withLogo.length).toBe(plain.length + 8 + 72 * 3)
    expect([...withLogo.subarray(10 + 72 * 3)]).toEqual([...plain.subarray(2)])
    await printBill(shop, bill, true)
    expect(canvas.reads).toBe(1)
  })

  it('a logo that cannot be read never stops a receipt', async () => {
    const { phone, shop, actor, pins } = await shopWithGoods()
    await saveSettings(shop.ctx, actor, { receiptPrinter: 'AA:BB' } as never)
    const bill = await saveBill(shop.ctx, actor, { lines: [{ productId: pins, quantity: 1, unitPrice: 10 }], paymentMethod: 'cash' })
    await printBill(shop, bill, true)
    await setPhoto(shop.ctx, actor, 'shop', SHOP_LOGO, { mime: 'image/png', data: 'AAAA', width: 2, height: 2 })
    canvas.pixels = null
    expect(await printBill(shop, bill, true)).toEqual({ state: 'printed' })
    expect([...phone.printed[1].bytes]).toEqual([...phone.printed[0].bytes])
    // It is not tried again for every receipt.
    await printBill(shop, bill, true)
    expect(canvas.reads).toBe(1)
  })
})
