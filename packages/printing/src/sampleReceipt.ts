/*
 * A made-up bill laid out with the shop's receipt settings, for the Settings
 * preview and the test print. Taken from the old app's src/main/sampleReceipt.ts.
 */
import { localDay } from '@shop/core/offers'
import { shortDay } from '@shop/core/receiptSavings'
import { normalizeProductNameMode, normalizeReceiptLanguage, type ReceiptLanguage } from '@shop/core/types'
import { isValidUpiId } from '@shop/core/upi'
import type { PrintDocument } from './layout'
import { normalizePaperWidth, type PaperWidth } from './paper'
import { buildReceiptDocument, formatReceiptDate, type ReceiptData } from './receipt'
import { receiptUpiQr } from './upiQr'

/** Settings that change how a receipt looks; what the Settings preview may send. */
export interface ReceiptLookSettings {
  storeName?: string
  address?: string
  phone?: string
  gstNumber?: string
  receiptFooter?: string
  receiptLanguage?: ReceiptLanguage
  receiptProductNameMode?: 'name' | 'name_ml'
  roundOff?: boolean
  paperWidth?: PaperWidth
  /** Show the UPI pay QR (the sample then has ₹100 due). */
  receiptUpiQr?: boolean
  /** Show a sample "Coming soon" offer line. */
  receiptComingOffers?: boolean
  upiId?: string
  upiName?: string
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : undefined)

/**
 * Picks the receipt settings out of anything the screen sends (unsaved form
 * values), as plain short text, so the preview cannot be fed other data.
 */
export function receiptLookFrom(input: unknown): ReceiptLookSettings {
  const source = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  return {
    storeName: text(source.storeName, 120),
    address: text(source.address, 300),
    phone: text(source.phone, 40),
    gstNumber: text(source.gstNumber, 20),
    receiptFooter: text(source.receiptFooter, 500),
    receiptLanguage: normalizeReceiptLanguage(source.receiptLanguage),
    receiptProductNameMode: normalizeProductNameMode(source.receiptProductNameMode),
    roundOff: source.roundOff !== false,
    paperWidth: normalizePaperWidth(source.paperWidth),
    receiptUpiQr: source.receiptUpiQr === true,
    receiptComingOffers: source.receiptComingOffers === true,
    // Only a well-formed UPI ID goes into the QR.
    upiId: typeof source.upiId === 'string' && isValidUpiId(source.upiId.trim()) ? source.upiId.trim() : undefined,
    upiName: text(source.upiName, 50),
  }
}

const money = (value: number) => value.toFixed(2)

/** Prices include GST, as on the shelf. */
const SAMPLE_ITEMS = [
  { name: 'Kerala Matta Rice 5 kg', nameMl: 'മട്ട അരി 5 കി.ഗ്രാം', qty: '1 bag', quantity: 1, rate: 285, mrp: 300, gst: 5, hsn: '1006' },
  { name: 'Coconut Oil 1 L', nameMl: 'വെളിച്ചെണ്ണ 1 ലി.', qty: '2 btl', quantity: 2, rate: 189.5, mrp: 189.5, gst: 5, hsn: '1513' },
  { name: 'Bath Soap 100 g', nameMl: 'കുളി സോപ്പ്', qty: '3 pcs', quantity: 3, rate: 42.25, mrp: 45, gst: 18, hsn: '3401' },
]

/**
 * A made-up bill with the store's receipt settings, for the Settings preview
 * and the test print. It is headed "Sample receipt" so it is never taken for a real bill.
 */
export function sampleReceiptData(look: ReceiptLookSettings, now = new Date()): ReceiptData {
  const lines = SAMPLE_ITEMS.map((item) => {
    const total = Math.round(item.rate * item.quantity * 100) / 100
    const taxable = Math.round((total / (1 + item.gst / 100)) * 100) / 100
    return { ...item, total, taxable, tax: Math.round((total - taxable) * 100) / 100 }
  })
  const exact = lines.reduce((sum, line) => sum + line.total, 0)
  const tax = Math.round(lines.reduce((sum, line) => sum + line.tax, 0) * 100) / 100
  const total = look.roundOff === false ? exact : Math.round(exact)
  const roundOff = Math.round((total - exact) * 100) / 100
  const rates = [...new Set(lines.map((line) => line.gst))]
  const gstSummary = rates.map((rate) => {
    const forRate = lines.filter((line) => line.gst === rate)
    const taxable = forRate.reduce((sum, line) => sum + line.taxable, 0)
    const half = forRate.reduce((sum, line) => sum + line.tax, 0) / 2
    return { rate: `${rate}%`, taxable: money(taxable), cgst: money(half), sgst: money(half) }
  })
  // With the UPI QR on, the sample shows a bill with ₹100 still to pay, so the QR appears.
  const sampleDue = look.receiptUpiQr && look.upiId ? 100 : 0
  const saved = lines.reduce((sum, line) => sum + Math.max(0, line.mrp - line.rate) * line.quantity, 0)
  const nameMode = normalizeProductNameMode(look.receiptProductNameMode)

  return {
    storeName: look.storeName?.trim() || 'Store',
    address: look.address?.trim() || undefined,
    phone: look.phone?.trim() || undefined,
    gstNumber: look.gstNumber?.trim() || undefined,
    title: 'Sample receipt',
    invoiceNumber: 'SAMPLE',
    date: formatReceiptDate(now),
    customer: 'Cash Customer',
    itemCount: lines.length,
    totalQty: String(lines.reduce((sum, line) => sum + line.quantity, 0)),
    items: lines.map((line) => ({
      // When the Malayalam name is the printed name it is not repeated under itself.
      name: nameMode === 'name_ml' ? line.nameMl : line.name,
      nameMl: nameMode === 'name_ml' ? undefined : line.nameMl,
      qty: line.qty,
      rate: money(line.rate),
      total: money(line.total),
      mrp: line.mrp > line.rate ? money(line.mrp) : undefined,
      hsn: line.hsn,
    })),
    gstSummary,
    subtotal: money(total - roundOff - tax),
    tax: money(tax),
    roundOff: roundOff === 0 ? undefined : `${roundOff > 0 ? '+' : '-'}${money(Math.abs(roundOff))}`,
    total: money(total),
    saved: saved > 0 ? money(saved) : undefined,
    received: money(total - sampleDue),
    due: money(sampleDue),
    upi: sampleDue > 0 && look.upiId ? receiptUpiQr(look.upiId, look.upiName || look.storeName || '', sampleDue, 'SAMPLE') : undefined,
    comingSoon: look.receiptComingOffers ? [`Rice 10% off from ${shortDay(localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3)))}`] : undefined,
    footer: look.receiptFooter?.trim() || undefined,
    language: normalizeReceiptLanguage(look.receiptLanguage),
    paperWidth: normalizePaperWidth(look.paperWidth),
  }
}

/** The sample receipt as a document, for the Settings "Test print" and preview. `settings` may be unsaved form values. */
export function buildSampleReceipt(settings: unknown, now = new Date()): PrintDocument {
  return buildReceiptDocument(sampleReceiptData(receiptLookFrom(settings), now))
}
