import { addPrintJob, comingOfferLines, getPhoto, getPrintJob, getSettings, printJobDone, printJobFailed, SHOP_LOGO, type Bill, type ShopSettings, type Voucher } from '@shop/data'
import { buildReceipt, buildRegisterReport, buildSampleReceipt, concatBytes, createEscPosDriver, documentToText, drawerKickBytes, receiptCopies, paperDots, type PrintDocument, type RasterImage, type ReceiptBill, type ReceiptOptions, type ReceiptShop, type RegisterReportData } from '@shop/printing'
import { logoSize, logoToRaster } from '@shop/printing/logo'
import type { Shop } from '../platform/boot'
import { picturePixels } from './billCanvas'

/*
 * Receipts. A sale is saved first. Its receipt is then made, put in the
 * print queue and sent; if the printer is off or asleep the job stays in the
 * queue (More › Printer) and the sale is not held up.
 */

export type PrintOutcome = { state: 'printed' } | { state: 'no-printer' } | { state: 'failed'; message: string }

export const shopOf = (settings: ShopSettings): ReceiptShop => ({ name: settings.storeName, address: settings.address, phone: settings.phone, gstin: settings.gstNumber, upiId: settings.upiId, upiName: settings.upiName })

export const optionsOf = (settings: ShopSettings): ReceiptOptions => ({
  paperWidth: settings.paperWidth, language: settings.receiptLanguage, productNameMode: settings.receiptProductNameMode, footer: settings.receiptFooter, upiQr: settings.receiptUpiQr,
})

export function receiptBillOf(bill: Bill): ReceiptBill {
  const cash = bill.payments.filter((p) => p.method === 'cash').reduce((sum, p) => sum + p.amount, 0)
  return {
    kind: 'sale', billNumber: bill.number, date: bill.billDate, customerName: bill.customerName, customerPhone: bill.customerPhone,
    lines: bill.lines.map((l) => ({ name: l.name, nameMl: l.nameMl, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, total: l.total, discount: l.discount, mrp: l.mrp, hsn: l.hsn, gstRate: l.gstRate, taxable: l.taxable, tax: l.tax, offerName: l.offerName, offerDiscount: l.offerDiscount > 0 ? l.offerDiscount : null })),
    discount: bill.discount, tax: bill.tax, roundOff: bill.roundOff, total: bill.total, amountReceived: bill.received, due: bill.credit, paymentMethod: bill.paymentMethod,
    payments: bill.payments.map((p) => ({ method: p.method, amount: p.amount })),
    cashGiven: bill.change > 0 ? Math.round((cash + bill.change) * 100) / 100 : null, change: bill.change > 0 ? bill.change : null,
    upiRef: bill.payments.find((p) => p.method === 'upi')?.reference ?? null,
    // What the offers and the points did, for "You saved" and the points lines.
    billOffer: bill.billOffer, loyalty: bill.loyalty,
  }
}

/** `comingSoon`: offers that start in the next days, printed at the foot when the shop has switched that on. `logo`: the shop's logo as dots (receiptLogo), printed above the shop's name. */
export function receiptDocument(bill: Bill, settings: ShopSettings, comingSoon: string[] = [], logo: RasterImage | null = null): PrintDocument {
  const document = buildReceipt(receiptBillOf(bill), shopOf(settings), { ...optionsOf(settings), comingSoon, logo })
  if (bill.status === 'cancelled') document.blocks.unshift({ kind: 'text', text: '*** CANCELLED ***', align: 'center', bold: true })
  return document
}

/** The bill as plain text, for the Share button. */
export function billAsText(bill: Bill, settings: ShopSettings): string {
  return documentToText(receiptDocument(bill, { ...settings, receiptUpiQr: false })).join('\n')
}

/** The logo as it was last made into dots, so that it is read and worked out once, not for every receipt. */
let keptLogo: { photoId: string; dots: number; image: RasterImage | null } | null = null

/**
 * The shop's logo (Settings › About the shop) as dots for the top of a
 * receipt: at most two thirds of the paper wide and 25 mm tall. Null when the
 * shop has none. It never throws and never waits long: a logo that cannot be
 * read is left off and the receipt prints without it.
 */
export async function receiptLogo(shop: Shop, settings: ShopSettings): Promise<RasterImage | null> {
  try {
    const photo = await getPhoto(shop.ctx, 'shop', SHOP_LOGO)
    if (!photo) return null
    const dots = paperDots(settings.paperWidth)
    if (keptLogo && keptLogo.photoId === photo.id && keptLogo.dots === dots) return keptLogo.image
    let image: RasterImage | null = null
    try {
      const { pixels, width, height } = await picturePixels(`data:${photo.mime};base64,${photo.data}`)
      const made = logoToRaster(pixels, width, height, logoSize(width, height, Math.round((dots * 2) / 3)))
      // An all-white picture has nothing to print.
      image = made.height > 0 ? made : null
    } catch {
      image = null
    }
    // A picture that could not be read is remembered too, so it holds up one receipt at most.
    keptLogo = { photoId: photo.id, dots, image }
    return image
  } catch {
    return null
  }
}

async function encode(shop: Shop, document: PrintDocument, settings: ShopSettings): Promise<Uint8Array> {
  // A receipt with Malayalam is drawn whole, so it is in one lettering; an English one uses the printer's own letters (quick and sharp).
  const driver = createEscPosDriver({ paperWidth: settings.paperWidth, rasterize: shop.platform.rasterize, mode: settings.receiptLanguage === 'en' ? 'lines' : 'image' })
  const encoded = await driver.encode(document)
  if (encoded.unprintableLines > 0) throw new Error('This receipt has Malayalam words that this phone cannot draw for the printer.')
  return encoded.bytes
}

async function send(shop: Shop, jobId: string): Promise<PrintOutcome> {
  const job = await getPrintJob(shop.ctx, jobId)
  if (!job) return { state: 'failed', message: 'This print job no longer exists.' }
  try {
    await shop.platform.printer.send(job.printer, job.payload)
    await printJobDone(shop.ctx, jobId)
    return { state: 'printed' }
  } catch (problem) {
    const message = problem instanceof Error ? problem.message : String(problem)
    await printJobFailed(shop.ctx, jobId, message)
    return { state: 'failed', message }
  }
}

/** Prints a bill's receipt. Never throws: what happened comes back, and a receipt that did not print waits in the queue. */
export async function printBill(shop: Shop, bill: Bill, reprint = false): Promise<PrintOutcome> {
  try {
    const settings = await getSettings(shop.ctx)
    if (!settings.receiptPrinter) return { state: 'no-printer' }
    const comingSoon = settings.receiptComingOffers && bill.status !== 'cancelled' ? await comingOfferLines(shop.ctx).catch(() => []) : []
    const receipt = await encode(shop, receiptDocument(bill, settings, comingSoon, await receiptLogo(shop, settings)), settings)
    const copies = reprint ? 1 : receiptCopies(settings.receiptCopies)
    const parts: Uint8Array[] = []
    // The drawer opens before the paper comes out, only for a sale that took cash.
    if (!reprint && settings.cashDrawer && bill.payments.some((p) => p.method === 'cash')) parts.push(drawerKickBytes())
    for (let i = 0; i < copies; i += 1) parts.push(receipt)
    const jobId = await addPrintJob(shop.ctx, { kind: 'receipt', printer: settings.receiptPrinter, title: bill.number, payload: concatBytes(parts) })
    return await send(shop, jobId)
  } catch (problem) {
    return { state: 'failed', message: problem instanceof Error ? problem.message : String(problem) }
  }
}

/** Sends a waiting job again. Throws the printer's problem so the screen can show it. */
export async function retryPrintJob(shop: Shop, jobId: string): Promise<void> {
  const outcome = await send(shop, jobId)
  if (outcome.state === 'failed') throw new Error(outcome.message)
}

/** The day's figures (X while the day is open, Z once closed) on the receipt printer. A Cashier's print of an open day leaves the drawer figures out, as the screen does. */
export async function printRegisterReport(shop: Shop, summary: RegisterReportData, hideDrawer: boolean): Promise<void> {
  const settings = await getSettings(shop.ctx)
  if (!settings.receiptPrinter) throw new Error('No receipt printer is chosen. Choose one in More › Printer.')
  await shop.platform.printer.send(settings.receiptPrinter, await encode(shop, buildRegisterReport(summary, settings.storeName, { hideDrawer, paperWidth: settings.paperWidth }), settings))
}

/** A sample receipt with the shop's own settings, straight to the printer (not queued). Throws when it cannot print. */
export async function printTest(shop: Shop): Promise<void> {
  const settings = await getSettings(shop.ctx)
  if (!settings.receiptPrinter) throw new Error('No receipt printer is chosen. Choose one in More › Printer.')
  const sample = buildSampleReceipt(settings)
  // The test print shows the logo too, so the owner can see how it comes out without making a sale.
  const logo = await receiptLogo(shop, settings)
  if (logo) sample.blocks.unshift({ kind: 'image', image: logo, align: 'center' })
  await shop.platform.printer.send(settings.receiptPrinter, await encode(shop, sample, settings))
}

/** A gift voucher as a slip for the customer: its worth, its code (also as a QR code to scan at the till) and its last day. */
export function voucherDocument(voucher: Voucher, settings: ShopSettings): PrintDocument {
  const amount = `Rs ${voucher.balance.toFixed(2)}`
  const lastDay = voucher.expiresOn ? new Date(`${voucher.expiresOn}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''
  return {
    paperWidth: settings.paperWidth,
    blocks: [
      ...(settings.storeName ? [{ kind: 'text' as const, text: settings.storeName, align: 'center' as const, bold: true, size: 'tall' as const }] : []),
      ...(settings.phone ? [{ kind: 'text' as const, text: settings.phone, align: 'center' as const }] : []),
      { kind: 'rule' },
      { kind: 'text', text: 'GIFT VOUCHER', align: 'center', bold: true, size: 'double' },
      { kind: 'text', text: amount, align: 'center', bold: true, size: 'double' },
      { kind: 'feed', lines: 1 },
      { kind: 'qr', data: voucher.code },
      { kind: 'text', text: voucher.code, align: 'center', bold: true, size: 'tall' },
      { kind: 'rule' },
      ...(voucher.customerName ? [{ kind: 'row' as const, cells: [{ text: 'For' }, { text: voucher.customerName, align: 'right' as const, width: 'auto' as const }] }] : []),
      { kind: 'row', cells: [{ text: 'Valid till' }, { text: lastDay || 'No last day', align: 'right', width: 'auto' }] },
      ...(voucher.note ? [{ kind: 'text' as const, text: voucher.note }] : []),
      { kind: 'rule' },
      { kind: 'text', text: 'Show this voucher when you pay. It can be used on more than one bill until its value is used up. It cannot be changed for cash.', align: 'center' },
      { kind: 'feed', lines: 1 },
      { kind: 'cut' },
    ],
  }
}

/** Prints a voucher on the receipt printer, straight away (not queued: the person is standing at the printer). Throws when it cannot print. */
export async function printVoucher(shop: Shop, voucher: Voucher): Promise<void> {
  const settings = await getSettings(shop.ctx)
  if (!settings.receiptPrinter) throw new Error('No receipt printer is chosen. Choose one in More › Printer.')
  // The slip is in English letters only, so the printer's own lettering is used whatever the receipt language is.
  const driver = createEscPosDriver({ paperWidth: settings.paperWidth, rasterize: shop.platform.rasterize, mode: 'lines' })
  await shop.platform.printer.send(settings.receiptPrinter, (await driver.encode(voucherDocument(voucher, settings))).bytes)
}
