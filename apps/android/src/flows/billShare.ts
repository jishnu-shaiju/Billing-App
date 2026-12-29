import { translate, type Lang } from '@shop/core/i18n'
import { getPhoto, getSettings, SHOP_LOGO, type Bill, type ShopSettings } from '@shop/data'
import { receiptDataFrom, RECEIPT_LABELS, receiptLabel, type ReceiptLabelKey, type ReceiptLanguage } from '@shop/printing'
import type { Shop } from '../platform/boot'
import { drawBillPicture } from './billCanvas'
import { optionsOf, receiptBillOf, shopOf } from './print'

/*
 * A bill sent to the customer's phone: as a picture through the share screen
 * (the shopkeeper picks WhatsApp), or as a page for Android's print screen,
 * which can save a PDF.
 *
 * What is on it is the receipt's own content: every figure and every "is this
 * line shown" rule comes from receiptDataFrom(), the function the printed
 * receipt uses, so the picture and the paper never disagree. billPictureRows()
 * decides WHAT is shown, as a plain list; billCanvas.ts only draws the list.
 */

export type BillRowKind =
  /** The shop's logo, centred. */
  | 'logo'
  /** A bill that was cancelled says so at the very top. */
  | 'stamp'
  /** The shop's name. */
  | 'shop'
  /** A centred line. */
  | 'centre'
  /** A line across. */
  | 'rule'
  /** Words on the left, a value on the right. */
  | 'pair'
  /** A pair set in a little, under the pair it explains. */
  | 'sub'
  /** The headings of the items: cells = #, item, quantity, rate, amount. */
  | 'head'
  /** One item: cells = number, name, quantity, rate, amount. */
  | 'item'
  /** A small line under an item's name (Malayalam name, MRP, HSN, offer). */
  | 'note'
  /** A row of the GST table: cells = rate, taxable, then CGST and SGST or IGST. */
  | 'gst'
  /** The amount to pay, the biggest line. */
  | 'total'

export interface BillRow {
  kind: BillRowKind
  left?: string
  right?: string
  cells?: string[]
  /** bold = heavier; soft = smaller and grey; due = money still owed, made to stand out. */
  emphasis?: 'bold' | 'soft' | 'due'
}

/** The language of the shared bill: Malayalam when the app is in Malayalam, otherwise as the shop set its receipts. */
export function billShareLanguage(settings: ShopSettings, lang: Lang): ReceiptLanguage {
  return lang === 'ml' ? 'ml' : settings.receiptLanguage
}

/**
 * Everything shown on a shared bill, top to bottom. Pure: the same bill and
 * settings always give the same rows.
 *
 * It differs from the paper receipt only in these ways: no UPI pay code and no
 * "coming soon" offers; "Bill To" only when the bill has a customer; how the
 * bill was paid is always named; "Due" only when money is still owed.
 */
export function billPictureRows(bill: Bill, settings: ShopSettings, lang: Lang, has: { logo?: boolean } = {}): BillRow[] {
  const language = billShareLanguage(settings, lang)
  const data = receiptDataFrom(receiptBillOf(bill), shopOf(settings), { ...optionsOf(settings), language, upiQr: false, showPaymentMethod: true })
  const label = (key: ReceiptLabelKey) => receiptLabel(key, language)
  // Words the receipt has only in English (payment methods, "Cancelled"): in Malayalam they are the app's own words.
  const say = (text: string) => (language === 'ml' ? translate('ml', text) : text)
  const offerWord = RECEIPT_LABELS.offer[language === 'ml' ? 1 : 0]
  const rows: BillRow[] = []
  const rule = () => rows.push({ kind: 'rule' })
  const pair = (left: string, right: string, emphasis?: BillRow['emphasis']) => rows.push({ kind: 'pair', left, right, ...(emphasis ? { emphasis } : {}) })
  const sub = (left: string, right: string) => rows.push({ kind: 'sub', left, right })

  if (has.logo) rows.push({ kind: 'logo' })
  if (bill.status === 'cancelled') rows.push({ kind: 'stamp', left: language === 'ml' ? translate('ml', 'Cancelled') : 'CANCELLED' })
  rows.push({ kind: 'shop', left: data.storeName })
  if (data.address) rows.push({ kind: 'centre', left: data.address, emphasis: 'soft' })
  if (data.phone) rows.push({ kind: 'centre', left: `${label('phone')}: ${data.phone}`, emphasis: 'soft' })
  if (data.gstNumber) rows.push({ kind: 'centre', left: `GSTIN: ${data.gstNumber}`, emphasis: 'soft' })
  rule()
  rows.push({ kind: 'centre', left: !data.title || data.title === 'Invoice' ? label('invoice') : data.title, emphasis: 'bold' })
  pair(`${label('no')}: ${data.invoiceNumber}`, data.date, 'bold')
  if (bill.customerName?.trim()) {
    pair(`${label('billTo')}: ${data.customer}`, data.customerPhone ?? '')
    if (data.buyer) {
      if (data.buyer.address) pair(data.buyer.address, '', 'soft')
      pair(`GSTIN: ${data.buyer.gstin}`, '')
      pair(`Place of supply: ${data.buyer.placeOfSupply}`, '', 'soft')
    }
  }
  rule()

  // Items. In "both" the Malayalam headings go on their own line, as on the receipt.
  const head = (index: 0 | 1) => rows.push({ kind: 'head', cells: ['#', RECEIPT_LABELS.item[index], RECEIPT_LABELS.qty[index], RECEIPT_LABELS.rate[index], RECEIPT_LABELS.amount[index]] })
  if (language !== 'ml') head(0)
  if (language !== 'en') head(1)
  data.items.forEach((item, index) => {
    const nameMl = item.nameMl?.trim()
    rows.push({ kind: 'item', cells: [String(index + 1), language === 'ml' && nameMl ? nameMl : item.name, item.qty, item.rate, item.total] })
    if (language === 'both' && nameMl) rows.push({ kind: 'note', left: nameMl })
    const notes = [item.hsn ? `HSN ${item.hsn}` : '', item.mrp ? `${language === 'ml' ? RECEIPT_LABELS.mrp[1] : 'MRP'} ${item.mrp}` : ''].filter(Boolean)
    if (notes.length) rows.push({ kind: 'note', left: notes.join(' · ') })
    if (item.offer) rows.push({ kind: 'note', left: `${offerWord}: ${item.offer}`, emphasis: 'bold' })
  })
  rule()

  // Totals
  pair(`${label('items')}: ${data.itemCount}`, `${label('totalQty')}: ${data.totalQty}`, 'soft')
  pair(label('subtotal'), data.subtotal)
  if (Number(data.tax) > 0) pair(label('tax'), data.tax)
  if (data.billOffer) pair(`${offerWord}: ${data.billOffer.name}`, `-${data.billOffer.amount}`)
  if (data.loyalty?.redeemed) pair(`${label('pointsUsed')} (${data.loyalty.redeemed})`, `-${data.loyalty.value}`)
  if (data.roundOff) pair(label('roundOff'), data.roundOff)
  rows.push({ kind: 'total', left: label('total'), right: `₹${data.total}` })
  if (data.saved) pair(label('saved'), `₹${data.saved}`, 'bold')
  for (const part of data.savingsParts ?? []) {
    sub(part.kind === 'offer' ? `${offerWord}: ${part.name ?? ''}` : label(part.kind === 'mrp' ? 'belowMrp' : part.kind), part.amount)
  }

  // GST by rate; the names of the taxes stay in English in every language, as on the receipt.
  if (data.gstSummary?.length) {
    rule()
    const igst = data.gstSummary[0].igst !== undefined
    rows.push({ kind: 'gst', cells: igst ? ['GST%', 'Taxable', 'IGST'] : ['GST%', 'Taxable', 'CGST', 'SGST'], emphasis: 'bold' })
    for (const row of data.gstSummary) rows.push({ kind: 'gst', cells: igst ? [row.rate, row.taxable, row.igst ?? ''] : [row.rate, row.taxable, row.cgst, row.sgst] })
  }
  rule()

  // How it was paid, and what is still owed.
  const paid = data.payments ?? []
  if (paid.length === 1) pair(`${label('received')} · ${say(paid[0].method)}`, data.received)
  else {
    pair(label('received'), data.received)
    for (const payment of paid) sub(say(payment.method), payment.amount)
  }
  if (data.cashGiven && data.change) {
    sub(label('cashGiven'), data.cashGiven)
    sub(label('change'), data.change)
  }
  if (data.upiRef) sub('UPI ref', data.upiRef)
  if (Number(data.due) > 0) pair(label('due'), `₹${data.due}`, 'due')
  if (data.loyalty) {
    rule()
    if (data.loyalty.earned > 0) pair(label('pointsEarned'), `+${data.loyalty.earned}`)
    pair(label('pointsBalance'), String(data.loyalty.balance), 'bold')
  }
  rule()
  if (data.footer) rows.push({ kind: 'centre', left: data.footer })
  if (language !== 'ml') rows.push({ kind: 'centre', left: RECEIPT_LABELS.thanks[0], emphasis: 'soft' })
  if (language !== 'en') rows.push({ kind: 'centre', left: RECEIPT_LABELS.thanks[1], emphasis: 'soft' })
  return rows
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * The same rows as a page for the print screen. Every word is escaped (names
 * come from the shop's own typing); the logo goes in as a data: address, since
 * the print screen loads nothing from outside the page.
 */
export function billHtml(rows: BillRow[], title: string, logoSrc: string | null = null): string {
  const cell = (text: string | undefined, tag = 'td', cls = '') => `<${tag}${cls ? ` class="${cls}"` : ''}>${escapeHtml(text ?? '')}</${tag}>`
  const body: string[] = []
  let table: 'items' | 'gst' | null = null
  const close = () => { if (table) body.push('</table>'); table = null }
  const open = (kind: 'items' | 'gst') => { if (table !== kind) { close(); body.push(`<table class="${kind}">`); table = kind } }
  for (const row of rows) {
    const cls = row.emphasis ? ` ${row.emphasis}` : ''
    if (row.kind === 'head' || row.kind === 'item') {
      open('items')
      const tag = row.kind === 'head' ? 'th' : 'td'
      body.push(`<tr>${(row.cells ?? []).map((text, at) => cell(text, tag, at >= 2 ? 'n' : '')).join('')}</tr>`)
    } else if (row.kind === 'note') {
      open('items')
      body.push(`<tr class="note${cls}"><td></td><td colspan="4">${escapeHtml(row.left ?? '')}</td></tr>`)
    } else if (row.kind === 'gst') {
      open('gst')
      body.push(`<tr>${(row.cells ?? []).map((text, at) => cell(text, row.emphasis === 'bold' ? 'th' : 'td', at >= 1 ? 'n' : '')).join('')}</tr>`)
    } else {
      close()
      if (row.kind === 'logo') { if (logoSrc && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(logoSrc)) body.push(`<p class="logo"><img src="${logoSrc}" alt=""></p>`) }
      else if (row.kind === 'rule') body.push('<hr>')
      else if (row.kind === 'stamp' || row.kind === 'shop' || row.kind === 'centre') body.push(`<p class="${row.kind}${cls}">${escapeHtml(row.left ?? '')}</p>`)
      else body.push(`<div class="${row.kind}${cls}"><span>${escapeHtml(row.left ?? '')}</span><span>${escapeHtml(row.right ?? '')}</span></div>`)
    }
  }
  close()
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
body{font-family:sans-serif;font-size:11pt;color:#111;margin:12mm}main{max-width:120mm;margin:0 auto}
p{margin:0 0 1mm}hr{border:0;border-top:0.2mm solid #999;margin:2.5mm 0}
.logo{text-align:center}.logo img{max-width:45mm;max-height:28mm}
.shop{text-align:center;font-size:17pt;font-weight:bold}.centre{text-align:center}
.stamp{text-align:center;font-size:14pt;font-weight:bold;border:0.5mm solid #111;padding:1.5mm;margin-bottom:3mm}
.pair,.sub,.total{display:flex;justify-content:space-between;gap:4mm;margin:0 0 1mm}.pair span:last-child,.sub span:last-child,.total span:last-child{text-align:right;white-space:nowrap}
.sub{padding-left:5mm;font-size:10pt;color:#444}.total{font-size:16pt;font-weight:bold;margin:1.5mm 0}
.bold{font-weight:bold}.soft{color:#444;font-size:10pt}.due{font-weight:bold;font-size:13pt}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:0.8mm 1mm;vertical-align:top}th{border-bottom:0.2mm solid #999}
.n{text-align:right;white-space:nowrap}.note td{padding-top:0;font-size:9.5pt;color:#444}tr{page-break-inside:avoid}
</style></head><body><main>${body.join('')}</main></body></html>`
}

/** A working-file name the phone accepts (letters, digits, _ . -), from the bill's number. */
export const billFileName = (number: string, ending: string): string => `bill-${number.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'copy'}.${ending}`

const LAST_PICTURE = 'shop.billShare.last'

async function prepare(shop: Shop, bill: Bill, lang: Lang): Promise<{ rows: BillRow[]; logoSrc: string | null }> {
  const settings = await getSettings(shop.ctx)
  // A logo that cannot be read never stops the bill going out: it goes without one.
  const logo = await getPhoto(shop.ctx, 'shop', SHOP_LOGO).catch(() => null)
  const logoSrc = logo ? `data:${logo.mime};base64,${logo.data}` : null
  return { rows: billPictureRows(bill, settings, lang, { logo: logoSrc !== null }), logoSrc }
}

/**
 * Draws the bill as a picture and shows Android's share screen for it.
 * `lang` is the app's language now (useLang().lang). Throws a plain sentence
 * when the picture cannot be made or shared. Android never says whether the
 * picture was really sent.
 */
export async function shareBillPicture(shop: Shop, bill: Bill, lang: Lang): Promise<void> {
  const { rows, logoSrc } = await prepare(shop, bill, lang)
  const png = await drawBillPicture(rows, logoSrc)
  const name = billFileName(bill.number, 'png')
  const files = shop.platform.files
  // The picture shared before is no longer needed; only the newest is kept on the phone.
  try {
    const last = localStorage.getItem(LAST_PICTURE)
    if (last && last !== name) await files.deleteTemp(last).catch(() => undefined)
  } catch { /* no storage: nothing to tidy */ }
  await files.writeTemp(name, png)
  try { localStorage.setItem(LAST_PICTURE, name) } catch { /* as above */ }
  await files.shareFile({ tempName: name, mimeType: 'image/png', title: bill.number })
}

/** The bill as a page on Android's print screen: print it on any printer set up on the phone, or save it as a PDF. */
export async function shareBillPdf(shop: Shop, bill: Bill, lang: Lang): Promise<void> {
  const { rows, logoSrc } = await prepare(shop, bill, lang)
  await shop.platform.files.printHtml(billHtml(rows, bill.number, logoSrc), bill.number)
}
