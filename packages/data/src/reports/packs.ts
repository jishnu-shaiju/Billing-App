import { strToU8, zipSync } from 'fflate'
import { anonymiseReport, reportForAi, type BusinessReport, type ReportMetrics } from '@shop/core/businessReport'
import { gstinState } from '@shop/core/gstin'
import { gstPackSheets, type GstPack } from '@shop/core/gstPack'
import { monthRange } from '@shop/core/monthPack'
import { DATE_PRESETS, addDays, dayOf, daysIn, parseDay, presetRange, previousRange, type DatePreset } from '@shop/core/reportDates'
import { reportSheet, toCsv, type ReportRow } from '@shop/core/reportTable'
import { AI_QUESTIONS, SCHEDULES, reportFileName, scheduleDue, type ReportFileFormat, type ReportSchedule } from '@shop/core/savedReports'
import {
  DEFAULT_TALLY_LEDGERS, buildTally, cleanTallyOptions, tallyMastersXml, tallyVouchersXml,
  type TallyBuild, type TallyData, type TallyLedgerNames, type TallyOptions, type TallyPart, type TallyRate,
} from '@shop/core/tally'
import { buildXlsx, type XlsxSheet } from '@shop/core/xlsx'
import { logActivity } from '../activity'
import { ShopError, inTransaction, insertRow, softDelete, updateRow, type Actor, type Ctx } from '../context'
import type { SqlValue } from '../driver'
import { getSettings } from '../settings'
import { expiryReport } from '../stockTasks/expiry'
import { REPORTS, profitOf, type ReportDefinition, type ReportRange } from './index'

/*
 * The accountant's files: the GST filing workbook, the Tally export, the
 * month-end pack, the file for an AI tool, and saved reports.
 *
 * Every figure is read the same way the reports read it: bills by their
 * local bill date, cancelled bills left out, tax as it was charged on each
 * line, a return counted as a credit note on the day it was made. Nothing
 * here changes the shop's records except the saved reports themselves and
 * the remembered Tally choices.
 */

const rs = (paise: number | null | undefined): number => Math.round(paise ?? 0) / 100
const units = (milli: number | null | undefined): number => Math.round(milli ?? 0) / 1000
const round2 = (amount: number): number => Math.round(amount * 100) / 100
const DAY = /^\d{4}-\d{2}-\d{2}$/
/** Local bill and return dates are text that starts with the day. */
const span = (range: ReportRange): SqlValue[] => [range.from, `${range.to}T99`]
/** Rows stamped with the exact moment (ledgers, payments) are cut at local midnight. */
const moments = (range: ReportRange): SqlValue[] => [parseDay(range.from).toISOString(), parseDay(addDays(range.to, 1)).toISOString()]
const LIVE = "i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.bill_date >= ? AND i.bill_date < ?"
const RETURNED = 'r.deleted_at IS NULL AND r.return_date >= ? AND r.return_date < ?'
const HAS_GSTIN = "TRIM(COALESCE(c.gstin, '')) <> ''"
/** Longest stretch one file may cover. */
const MAX_DAYS = 400

function checkedRange(range: ReportRange): ReportRange {
  if (!DAY.test(String(range?.from)) || !DAY.test(String(range?.to))) throw new ShopError('Choose the dates.')
  if (range.from > range.to) throw new ShopError('The first date must not be after the last date.')
  if (daysIn(range) > MAX_DAYS) throw new ShopError('Choose at most a year at a time.')
  return { from: range.from, to: range.to }
}

/** CGST is half the GST rounded to paise; SGST is the rest (as in the GST reports). */
function halves(taxPaise: number): { cgst: number; sgst: number } {
  const cgst = Math.round(taxPaise / 2)
  return { cgst: rs(cgst), sgst: rs(taxPaise - cgst) }
}

/** "32-Kerala", from the buyer's GSTIN: the form the GST offline tool uses. */
function placeOfSupply(gstin: string): string {
  const state = gstinState(gstin)
  return state ? `${state.code}-${state.name}` : ''
}

// ---------------------------------------------------------------- GST filing pack

export interface GstRateLine { rate: number; taxable: number; cgst: number; sgst: number; igst: number }

export interface GstFilingPack extends GstPack {
  /** Sales of the dates by rate, before credit notes are taken off: the same figures as the "GST by rate" report. */
  sales: GstRateLine[]
  /** Credit notes of the dates by rate: the same figures as the "Sales returns" report. */
  returns: GstRateLine[]
}

/** tax is CGST and SGST together; itax is IGST (a bill marked as sold to another state). All in paise. */
interface Sums { taxable: number; tax: number; itax: number }

function addTo(map: Map<number, Sums>, rate: number, taxable: number, tax: number, inter: boolean, sign = 1): void {
  const entry = map.get(rate) ?? { taxable: 0, tax: 0, itax: 0 }
  entry.taxable += sign * taxable
  if (inter) entry.itax += sign * tax
  else entry.tax += sign * tax
  map.set(rate, entry)
}

const rateLines = (map: Map<number, Sums>): GstRateLine[] =>
  [...map.entries()].sort((a, b) => a[0] - b[0])
    .map(([rate, row]) => ({ rate, taxable: rs(row.taxable), ...halves(row.tax), igst: rs(row.itax) }))
    .filter((row) => row.taxable !== 0 || row.cgst !== 0 || row.sgst !== 0 || row.igst !== 0)

interface DocNumber { number: string; cancelled: number }

/** Groups document numbers by series (the part before the running number): first and last number, how many, how many cancelled. */
export function documentSeries(kind: string, numbers: DocNumber[]): GstPack['docs'] {
  const series = new Map<string, { from: [number, string]; to: [number, string]; total: number; cancelled: number }>()
  for (const { number, cancelled } of numbers) {
    const match = /^(.*?)(\d+)$/.exec(number)
    const prefix = match ? match[1] : number
    const value = match ? Number(match[2]) : 0
    const entry = series.get(prefix) ?? { from: [value, number] as [number, string], to: [value, number] as [number, string], total: 0, cancelled: 0 }
    if (value < entry.from[0]) entry.from = [value, number]
    if (value > entry.to[0]) entry.to = [value, number]
    entry.total += 1
    entry.cancelled += cancelled ? 1 : 0
    series.set(prefix, entry)
  }
  return [...series.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, entry]) => ({ kind, from: entry.from[1], to: entry.to[1], total: entry.total, cancelled: entry.cancelled }))
}

interface B2bRow { gstin: string; name: string; number: string; day: string; value: number; inter: number; rate: number; taxable: number; tax: number }

async function b2bRows(ctx: Ctx, range: ReportRange): Promise<B2bRow[]> {
  return ctx.db.all<B2bRow>(
    `SELECT UPPER(TRIM(c.gstin)) AS gstin, c.name AS name, i.number AS number, substr(i.bill_date, 1, 10) AS day, i.total_paise AS value, i.igst AS inter,
            l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax
     FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id JOIN customers c ON c.id = i.customer_id
     WHERE l.deleted_at IS NULL AND ${LIVE} AND ${HAS_GSTIN} GROUP BY i.id, l.gst_rate ORDER BY i.bill_date, i.number, l.gst_rate`,
    span(range),
  )
}

const taxOf = (row: { inter: number; tax: number }) => (row.inter === 1 ? { cgst: 0, sgst: 0, igst: rs(row.tax) } : { ...halves(row.tax), igst: 0 })

/** GSTR-1 B2B invoices: bills to customers who have a GSTIN, one line for each bill and GST rate. */
export const B2B_REPORT: ReportDefinition = {
  id: 'gst-b2b',
  group: 'gst',
  title: 'GSTR-1 B2B invoices',
  description: 'Bills to customers who have a GSTIN, one line for each bill and GST rate.',
  usesDates: true,
  run: async (ctx, range): Promise<ReportRow[]> =>
    (await b2bRows(ctx, range)).map((row) => ({ gstin: row.gstin, customerName: row.name, invoiceNumber: row.number, invoiceDate: row.day, invoiceValue: rs(row.value), placeOfSupply: placeOfSupply(row.gstin), gstSlab: row.rate, taxableAmount: rs(row.taxable), ...taxOf(row) })),
}

/** Everything the GST filing workbook holds, for local days from..to. */
export async function gstPack(ctx: Ctx, input: ReportRange): Promise<GstFilingPack> {
  const range = checkedRange(input)
  const settings = await getSettings(ctx)
  type RateRow = { b2b: number; inter: number; rate: number; taxable: number; tax: number }
  const sold = await ctx.db.all<RateRow>(
    `SELECT CASE WHEN ${HAS_GSTIN} THEN 1 ELSE 0 END AS b2b, i.igst AS inter, l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax
     FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN customers c ON c.id = i.customer_id
     WHERE l.deleted_at IS NULL AND ${LIVE} GROUP BY 1, 2, 3`,
    span(range),
  )
  // A return is a credit note to the customer on the return, or else the customer of the bill it reverses.
  const back = await ctx.db.all<RateRow>(
    `SELECT CASE WHEN ${HAS_GSTIN} THEN 1 ELSE 0 END AS b2b, COALESCE(i.igst, 0) AS inter, l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax
     FROM sales_return_items l JOIN sales_returns r ON r.id = l.return_id LEFT JOIN invoices i ON i.id = r.invoice_id LEFT JOIN customers c ON c.id = COALESCE(r.customer_id, i.customer_id)
     WHERE l.deleted_at IS NULL AND ${RETURNED} GROUP BY 1, 2, 3`,
    span(range),
  )
  const sales = new Map<number, Sums>()
  const returns = new Map<number, Sums>()
  const net = new Map<number, Sums>()
  const b2cs = new Map<number, Sums>()
  for (const row of sold) {
    addTo(sales, row.rate, row.taxable, row.tax, row.inter === 1)
    addTo(net, row.rate, row.taxable, row.tax, row.inter === 1)
    if (!row.b2b) addTo(b2cs, row.rate, row.taxable, row.tax, row.inter === 1)
  }
  for (const row of back) {
    addTo(returns, row.rate, row.taxable, row.tax, row.inter === 1)
    addTo(net, row.rate, row.taxable, row.tax, row.inter === 1, -1)
    if (!row.b2b) addTo(b2cs, row.rate, row.taxable, row.tax, row.inter === 1, -1)
  }

  const b2b = (await b2bRows(ctx, range)).map((row) => ({ gstin: row.gstin, name: row.name, invoiceNumber: row.number, date: row.day, invoiceValue: rs(row.value), placeOfSupply: placeOfSupply(row.gstin), rate: row.rate, taxable: rs(row.taxable), ...taxOf(row) }))

  const cdnr = (await ctx.db.all<{ gstin: string; name: string; number: string; day: string; bill: string | null; value: number; inter: number; rate: number; taxable: number; tax: number }>(
    `SELECT UPPER(TRIM(c.gstin)) AS gstin, c.name AS name, r.number AS number, substr(r.return_date, 1, 10) AS day, i.number AS bill, r.total_paise AS value, COALESCE(i.igst, 0) AS inter,
            l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax
     FROM sales_return_items l JOIN sales_returns r ON r.id = l.return_id LEFT JOIN invoices i ON i.id = r.invoice_id JOIN customers c ON c.id = COALESCE(r.customer_id, i.customer_id)
     WHERE l.deleted_at IS NULL AND ${RETURNED} AND ${HAS_GSTIN} GROUP BY r.id, l.gst_rate ORDER BY r.return_date, r.number, l.gst_rate`,
    span(range),
  )).map((row) => ({ gstin: row.gstin, name: row.name, noteNumber: row.number, date: row.day, invoiceNumber: row.bill ?? '', noteValue: rs(row.value), placeOfSupply: placeOfSupply(row.gstin), rate: row.rate, taxable: rs(row.taxable), ...taxOf(row) }))

  // HSN summary, with what came back taken off (GSTR-1 wants the net figure).
  type HsnRow = { hsn: string | null; unit: string | null; rate: number; inter: number; qty: number; taxable: number; tax: number; name: string }
  const hsnSold = await ctx.db.all<HsnRow>(
    `SELECT l.hsn AS hsn, l.unit AS unit, l.gst_rate AS rate, i.igst AS inter, SUM(l.qty_m) AS qty, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax, MIN(l.name) AS name
     FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id WHERE l.deleted_at IS NULL AND ${LIVE} GROUP BY COALESCE(l.hsn, ''), COALESCE(l.unit, ''), l.gst_rate, i.igst`,
    span(range),
  )
  const hsnBack = await ctx.db.all<HsnRow>(
    `SELECT l.hsn AS hsn, l.unit AS unit, l.gst_rate AS rate, COALESCE(i.igst, 0) AS inter, SUM(l.qty_m) AS qty, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax, MIN(l.name) AS name
     FROM sales_return_items l JOIN sales_returns r ON r.id = l.return_id LEFT JOIN invoices i ON i.id = r.invoice_id
     WHERE l.deleted_at IS NULL AND ${RETURNED} GROUP BY COALESCE(l.hsn, ''), COALESCE(l.unit, ''), l.gst_rate, COALESCE(i.igst, 0)`,
    span(range),
  )
  const byHsn = new Map<string, { hsn: string; unit: string; rate: number; name: string; qty: number; sums: Sums }>()
  const hsnAdd = (row: HsnRow, sign: number) => {
    const key = `${row.hsn ?? ''}|${row.unit ?? ''}|${row.rate}`
    const entry = byHsn.get(key) ?? { hsn: row.hsn ?? '', unit: row.unit ?? '', rate: row.rate, name: row.name, qty: 0, sums: { taxable: 0, tax: 0, itax: 0 } }
    entry.qty += sign * row.qty
    entry.sums.taxable += sign * row.taxable
    if (row.inter === 1) entry.sums.itax += sign * row.tax
    else entry.sums.tax += sign * row.tax
    byHsn.set(key, entry)
  }
  for (const row of hsnSold) hsnAdd(row, 1)
  for (const row of hsnBack) hsnAdd(row, -1)
  const hsn = [...byHsn.values()]
    .sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate || a.unit.localeCompare(b.unit))
    .filter((row) => row.qty !== 0 || row.sums.taxable !== 0)
    .map((row) => ({ hsn: row.hsn, description: row.hsn ? '' : `No HSN code (${row.name}…)`, unit: row.unit, quantity: units(row.qty), rate: row.rate, totalValue: rs(row.sums.taxable + row.sums.tax + row.sums.itax), taxable: rs(row.sums.taxable), ...halves(row.sums.tax), igst: rs(row.sums.itax) }))

  const billNumbers = await ctx.db.all<DocNumber>("SELECT i.number AS number, CASE WHEN i.status = 'cancelled' THEN 1 ELSE 0 END AS cancelled FROM invoices i WHERE i.deleted_at IS NULL AND i.bill_date >= ? AND i.bill_date < ?", span(range))
  const noteNumbers = await ctx.db.all<DocNumber>(`SELECT r.number AS number, 0 AS cancelled FROM sales_returns r WHERE ${RETURNED}`, span(range))

  const allRates = rateLines(net)
  const taxed = allRates.filter((row) => row.rate > 0)
  const total = (rows: GstRateLine[], key: 'taxable' | 'cgst' | 'sgst' | 'igst') => round2(rows.reduce((sum, row) => sum + row[key], 0))
  return {
    from: range.from,
    to: range.to,
    shopName: settings.storeName || 'Our shop',
    gstin: settings.gstNumber.trim().toUpperCase(),
    b2b,
    b2cs: rateLines(b2cs),
    cdnr,
    hsn,
    docs: [...documentSeries('Invoices for outward supply', billNumbers), ...documentSeries('Credit Note', noteNumbers)],
    summary: { taxable: total(taxed, 'taxable'), cgst: total(taxed, 'cgst'), sgst: total(taxed, 'sgst'), igst: total(taxed, 'igst'), nilRated: total(allRates.filter((row) => row.rate === 0), 'taxable'), byRate: allRates },
    sales: rateLines(sales),
    returns: rateLines(returns),
  }
}

/** The sheets of the GST workbook: the six of the old pack, then one that ties them to the reports on the phone. */
export function gstPackWorkbookSheets(pack: GstFilingPack): XlsxSheet[] {
  const money = (label: string) => ({ label, money: true })
  const gst = (row: GstRateLine | undefined) => round2((row?.cgst ?? 0) + (row?.sgst ?? 0) + (row?.igst ?? 0))
  const rates = [...new Set([...pack.sales, ...pack.returns].map((row) => row.rate))].sort((a, b) => a - b)
  const rows = rates.map((rate) => {
    const sold = pack.sales.find((row) => row.rate === rate)
    const back = pack.returns.find((row) => row.rate === rate)
    return [`${rate}%`, sold?.taxable ?? 0, gst(sold), back?.taxable ?? 0, gst(back), round2((sold?.taxable ?? 0) - (back?.taxable ?? 0)), round2(gst(sold) - gst(back))]
  })
  const sum = (at: number) => round2(rows.reduce((total, row) => total + Number(row[at]), 0))
  return [
    ...gstPackSheets(pack),
    {
      name: 'check',
      title: [`${pack.shopName}${pack.gstin ? ` · GSTIN ${pack.gstin}` : ''}`, `GST filing pack: ${pack.from} to ${pack.to}`, 'Sales are the "GST by rate" report, credit notes the "Sales returns" report. The other sheets use sales less credit notes.'],
      columns: [{ label: 'Rate' }, money('Sales: taxable value'), money('Sales: GST'), money('Credit notes: taxable value'), money('Credit notes: GST'), money('Net taxable value'), money('Net GST')],
      rows,
      totals: rows.length ? ['Total', sum(1), sum(2), sum(3), sum(4), sum(5), sum(6)] : undefined,
    },
  ]
}

export interface BuiltFile { fileName: string; bytes: Uint8Array; mimeType: string }

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** The GST filing pack as one Excel workbook. */
export async function gstPackFile(ctx: Ctx, range: ReportRange): Promise<BuiltFile & { pack: GstFilingPack }> {
  const pack = await gstPack(ctx, range)
  return { fileName: `GST-filing-pack_${pack.from}_to_${pack.to}.xlsx`, bytes: buildXlsx(gstPackWorkbookSheets(pack)), mimeType: XLSX_MIME, pack }
}

// ---------------------------------------------------------------- Tally

const LEDGER_KEYS = Object.keys(DEFAULT_TALLY_LEDGERS) as Array<keyof TallyLedgerNames>

/** The Tally choices as last saved; the defaults for anything never saved. */
export async function getTallyOptions(ctx: Ctx): Promise<TallyOptions> {
  const rows = await ctx.db.all<{ key: string; value: string }>('SELECT key, value FROM tally_choices WHERE deleted_at IS NULL')
  const saved = new Map(rows.map((row) => [row.key, row.value]))
  const ledgers: Record<string, string | undefined> = {}
  for (const key of LEDGER_KEYS) ledgers[key] = saved.get(`ledger.${key}`)
  return cleanTallyOptions({ sales: saved.get('sales'), parties: saved.get('parties'), ledgers })
}

/** Remembers the Tally choices, so the accountant's ledger names are typed only once. */
export async function saveTallyOptions(ctx: Ctx, actor: Actor, input: unknown): Promise<TallyOptions> {
  const options = cleanTallyOptions(input)
  const names = LEDGER_KEYS.map((key) => options.ledgers[key].toLowerCase())
  if (new Set(names).size !== names.length) throw new ShopError('Two ledgers have the same name. Give each its own name.')
  return inTransaction(ctx, async (tx) => {
    const wanted: Array<[string, string]> = [['sales', options.sales], ['parties', options.parties], ...LEDGER_KEYS.map((key) => [`ledger.${key}`, options.ledgers[key]] as [string, string])]
    let changed = 0
    for (const [key, value] of wanted) {
      const existing = await tx.db.get<{ id: string; value: string }>('SELECT id, value FROM tally_choices WHERE key = ? AND deleted_at IS NULL', [key])
      if (existing?.value === value) continue
      if (existing) await updateRow(tx, 'tally_choices', existing.id, { value })
      else await insertRow(tx, 'tally_choices', { key, value })
      changed += 1
    }
    if (changed > 0) await logActivity(tx, actor, 'reports:tally-choices', { sales: options.sales, parties: options.parties, ledgers: options.ledgers })
    return options
  })
}

type RateRow = { id: string; rate: number; taxable: number; tax: number }

function ratesById(rows: RateRow[]): Map<string, TallyRate[]> {
  const map = new Map<string, TallyRate[]>()
  for (const row of rows) map.set(row.id, [...(map.get(row.id) ?? []), { rate: Number(row.rate) || 0, taxable: rs(row.taxable), tax: rs(row.tax) }])
  return map
}

/** A payment by bank transfer goes to the same kind of ledger as a cheque: a bank account, never the cash in hand. */
const tallyMethod = (method: string | null): string => (method === 'bank' ? 'cheque' : method ?? '')

export interface TallyGathered {
  data: TallyData
  /** Money that came back from a supplier, or an advance handed back to a customer: not written to the file, to enter by hand. */
  leftOut: number
}

/**
 * What the Tally export is built from: bills that are not cancelled, credit
 * notes, purchases, money received from customers and money paid to
 * suppliers. A payment that was later cancelled is left out together with
 * its cancelling entry.
 */
export async function tallyData(ctx: Ctx, input: ReportRange): Promise<TallyGathered> {
  const range = checkedRange(input)
  const settings = await getSettings(ctx)

  const bills = await ctx.db.all<{ id: string; number: string; day: string; total: number; round_off: number; customer: string | null; igst: number }>(
    `SELECT i.id, i.number, substr(i.bill_date, 1, 10) AS day, i.total_paise AS total, i.round_off_paise AS round_off, c.name AS customer, i.igst
     FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id WHERE ${LIVE} ORDER BY i.bill_date, i.number`,
    span(range),
  )
  const billRates = ratesById(await ctx.db.all<RateRow>(
    `SELECT i.id AS id, l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id
     WHERE l.deleted_at IS NULL AND ${LIVE} GROUP BY i.id, l.gst_rate ORDER BY i.id, l.gst_rate`,
    span(range),
  ))
  // Only what was taken at the till: money handed back for a return is a minus row here and has its own credit note below.
  const paid = new Map<string, TallyPart[]>()
  for (const row of await ctx.db.all<{ id: string; method: string; amount: number }>(
    `SELECT p.invoice_id AS id, p.method AS method, SUM(p.amount_paise) AS amount FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
     WHERE p.deleted_at IS NULL AND ${LIVE} AND p.amount_paise > 0 GROUP BY p.invoice_id, p.method ORDER BY p.method`,
    span(range),
  )) paid.set(row.id, [...(paid.get(row.id) ?? []), { method: row.method, amount: rs(row.amount) }])
  const sales = bills.map((bill) => ({ number: bill.number, day: bill.day, total: rs(bill.total), roundOff: rs(bill.round_off), customer: bill.customer, paid: paid.get(bill.id) ?? [], rates: billRates.get(bill.id) ?? [], ...(bill.igst === 1 ? { igst: true } : {}) }))

  const notes = await ctx.db.all<{ id: string; number: string; day: string; total: number; round_off: number; refund: number; method: string; due: number; exchange: number; customer: string | null; igst: number }>(
    `SELECT r.id, r.number, substr(r.return_date, 1, 10) AS day, r.total_paise AS total, r.round_off_paise AS round_off, r.refund_paise AS refund, r.refund_method AS method,
            r.due_adjusted_paise AS due, r.exchange_paise AS exchange, c.name AS customer, COALESCE(i.igst, 0) AS igst
     FROM sales_returns r LEFT JOIN invoices i ON i.id = r.invoice_id LEFT JOIN customers c ON c.id = COALESCE(r.customer_id, i.customer_id) WHERE ${RETURNED} ORDER BY r.return_date, r.number`,
    span(range),
  )
  const noteRates = ratesById(await ctx.db.all<RateRow>(
    `SELECT r.id AS id, l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax FROM sales_return_items l JOIN sales_returns r ON r.id = l.return_id
     WHERE l.deleted_at IS NULL AND ${RETURNED} GROUP BY r.id, l.gst_rate ORDER BY r.id, l.gst_rate`,
    span(range),
  ))
  const returns = notes.map((note) => {
    // A refund "to the account" hands no money back: it comes off what the customer owes, like the part set against the bill.
    const toAccount = note.method === 'account' ? note.refund : 0
    return {
      number: note.number, day: note.day, total: rs(note.total), roundOff: rs(note.round_off), customer: note.customer,
      refunded: note.refund - toAccount > 0 ? [{ method: note.method, amount: rs(note.refund - toAccount) }] : [],
      dueAdjusted: rs(note.due + toAccount), exchange: rs(note.exchange), rates: noteRates.get(note.id) ?? [], ...(note.igst === 1 ? { igst: true } : {}),
    }
  })

  const bought = await ctx.db.all<{ id: string; bill: string | null; day: string; total: number; supplier: string | null }>(
    `SELECT p.id, p.supplier_bill_no AS bill, p.received_date AS day, p.total_paise AS total, s.name AS supplier FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.deleted_at IS NULL AND p.status = 'saved' AND p.received_date >= ? AND p.received_date <= ? ORDER BY p.received_date, p.at`,
    [range.from, range.to],
  )
  const boughtRates = ratesById(await ctx.db.all<RateRow>(
    `SELECT p.id AS id, l.gst_rate AS rate, SUM(l.taxable_paise) AS taxable, SUM(l.tax_paise) AS tax FROM purchase_items l JOIN purchases p ON p.id = l.purchase_id
     WHERE l.deleted_at IS NULL AND p.deleted_at IS NULL AND p.status = 'saved' AND p.received_date >= ? AND p.received_date <= ? GROUP BY p.id, l.gst_rate ORDER BY p.id, l.gst_rate`,
    [range.from, range.to],
  ))
  // The supplier's own bill number can repeat between suppliers, so the end of our id is added to keep each voucher apart.
  const purchases = bought.map((row) => ({ number: `${(row.bill ?? '').trim() || 'PUR'}/${row.id.slice(-6)}`, day: row.day, total: rs(row.total), supplier: row.supplier, rates: boughtRates.get(row.id) ?? [] }))

  type MoneyRow = { id: string; at: string; party: string | null; amount: number; method: string | null; note: string | null }
  // The ids are text here; they are only ever written into the voucher number and its lasting id.
  const money = (rows: MoneyRow[]) => rows.map((row) => ({ id: row.id as unknown as number, day: dayOf(new Date(row.at)), party: row.party, amount: rs(row.amount), method: tallyMethod(row.method), note: row.note ?? '' }))
  const receipts = money(await ctx.db.all<MoneyRow>(
    `SELECT l.id, l.at, c.name AS party, -l.amount_paise AS amount, l.method, TRIM(COALESCE(l.reference, '') || ' ' || COALESCE(l.note, '')) AS note
     FROM customer_ledger l LEFT JOIN customers c ON c.id = l.customer_id
     WHERE l.deleted_at IS NULL AND l.kind IN ('payment', 'advance') AND l.amount_paise < 0 AND l.at >= ? AND l.at < ?
       AND NOT EXISTS (SELECT 1 FROM customer_ledger_undos u WHERE u.deleted_at IS NULL AND (u.ledger_id = l.id OR u.undo_ledger_id = l.id)) ORDER BY l.at, l.id`,
    moments(range),
  ))
  const payments = money(await ctx.db.all<MoneyRow>(
    `SELECT p.id, p.at, s.name AS party, p.amount_paise AS amount, p.method, TRIM(COALESCE(p.reference, '') || ' ' || COALESCE(p.note, '')) AS note
     FROM supplier_payments p LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.deleted_at IS NULL AND p.amount_paise > 0 AND p.reverses_id IS NULL AND p.at >= ? AND p.at < ?
       AND NOT EXISTS (SELECT 1 FROM supplier_payments b WHERE b.reverses_id = p.id AND b.deleted_at IS NULL) ORDER BY p.at, p.id`,
    moments(range),
  ))
  const back = await ctx.db.get<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM supplier_payments p WHERE p.deleted_at IS NULL AND p.amount_paise < 0 AND p.reverses_id IS NULL AND p.at >= ? AND p.at < ?)
          + (SELECT COUNT(*) FROM customer_ledger l WHERE l.deleted_at IS NULL AND l.kind = 'refund' AND l.at >= ? AND l.at < ?) AS n`,
    [...moments(range), ...moments(range)],
  )
  return { data: { from: range.from, to: range.to, shopName: settings.storeName || 'Our shop', sales, returns, purchases, receipts, payments }, leftOut: back?.n ?? 0 }
}

export interface TallyExport {
  from: string
  to: string
  build: TallyBuild
  /** Import first: the ledgers the vouchers use. */
  ledgersFile: BuiltFile
  /** Import second. */
  vouchersFile: BuiltFile
  leftOut: number
}

/** The two Tally files for the dates, written with the given choices (left out: the remembered ones). */
export async function tallyExport(ctx: Ctx, range: ReportRange, options?: unknown): Promise<TallyExport> {
  const gathered = await tallyData(ctx, range)
  const build = buildTally(gathered.data, options === undefined ? await getTallyOptions(ctx) : options)
  const dates = `${gathered.data.from}_to_${gathered.data.to}`
  return {
    from: gathered.data.from,
    to: gathered.data.to,
    build,
    ledgersFile: { fileName: `Tally-1-ledgers_${dates}.xml`, bytes: strToU8(tallyMastersXml(build.ledgers)), mimeType: 'application/xml' },
    vouchersFile: { fileName: `Tally-2-vouchers_${dates}.xml`, bytes: strToU8(tallyVouchersXml(build.vouchers)), mimeType: 'application/xml' },
    leftOut: gathered.leftOut,
  }
}

// ---------------------------------------------------------------- month-end pack

/** The reports of the month-end pack, in the order of the files. */
export const MONTH_PACK_REPORTS: ReadonlyArray<{ id: string; file: string }> = [
  { id: 'sales-daily', file: '01-Sales-by-day' },
  { id: 'gst-rates', file: '02-GST-by-rate' },
  { id: 'gst-hsn', file: '03-HSN-summary' },
  { id: 'gst-returns', file: '04-Sales-returns' },
  { id: 'supplier-purchases', file: '05-Purchases' },
  { id: 'expenses-category', file: '06-Expenses-by-category' },
  { id: 'expenses-list', file: '07-Expenses-one-by-one' },
  { id: 'profit-monthly', file: '08-Monthly-profit' },
  { id: 'customer-dues', file: '09-Customer-dues' },
  { id: 'supplier-owed', file: '10-Supplier-dues' },
  { id: 'stock-value', file: '11-Stock-value' },
]

export interface MonthEndPack {
  /** The zip's name and bytes. */
  fileName: string
  zip: Uint8Array
  mimeType: string
  from: string
  to: string
  /** The names of the files inside, without the folder. */
  files: string[]
  /** Things the accountant should know before using the Tally files. */
  warnings: string[]
  vouchers: number
}

/** One zip for the accountant: each month-end report as a workbook, the GST filing pack, the Tally files and a read-me. `month` is typed as 2026-11. */
export async function monthEndPack(ctx: Ctx, month: string): Promise<MonthEndPack> {
  let range: ReportRange
  try { range = monthRange(month) } catch { throw new ShopError('Choose the month.') }
  const settings = await getSettings(ctx)
  const shop = settings.storeName || 'Our shop'
  const dates = `${range.from}_to_${range.to}`
  const files: Array<{ name: string; bytes: Uint8Array }> = []
  const today = dayOf(ctx.now())
  for (const item of MONTH_PACK_REPORTS) {
    const report = REPORTS.find((entry) => entry.id === item.id)
    if (!report) continue
    const rows = await report.run(ctx, range)
    const when = report.usesDates ? `${range.from} to ${range.to}` : `As it stands on ${today}`
    const sheet = rows.length ? reportSheet(report.title.slice(0, 31), rows, [`${shop}: ${report.title}`, when]) : { name: report.title.slice(0, 31), title: [`${shop}: ${report.title}`, when], columns: [{ label: 'Nothing recorded' }], rows: [] }
    files.push({ name: `${item.file}.xlsx`, bytes: buildXlsx([sheet]) })
  }
  const gst = await gstPack(ctx, range)
  files.push({ name: `12-GST-filing-pack_${dates}.xlsx`, bytes: buildXlsx(gstPackWorkbookSheets(gst)) })
  const tally = await tallyExport(ctx, range)
  if (tally.build.vouchers.length) {
    files.push({ name: `13-${tally.ledgersFile.fileName}`, bytes: tally.ledgersFile.bytes })
    files.push({ name: `14-${tally.vouchersFile.fileName}`, bytes: tally.vouchersFile.bytes })
  }
  const lines = [
    `${shop}${gst.gstin ? `, GSTIN ${gst.gstin}` : ''}`,
    `Month-end pack for ${range.from} to ${range.to}`,
    '',
    'What is in this folder',
    '01 to 08: sales by day, GST by rate, HSN summary, sales returns (credit notes), purchases, expenses and the monthly profit, for the month.',
    `09 to 11: customer dues, supplier dues and stock value as they stood on ${today}, the day this pack was made. They are not the figures of the last day of the month.`,
    "12-GST-filing-pack: a workbook to check and enter on the GST portal (GSTR-3B summary, B2B, B2C, credit notes, HSN, documents issued). It is not the portal's upload file.",
    tally.build.vouchers.length
      ? `13 and 14, the Tally files: import the ledgers first, then the vouchers (${tally.build.vouchers.length} vouchers). Take a backup of the Tally company before importing.`
      : 'Tally files: left out, because there was nothing to export for these dates.',
    '',
    'Please note',
    '- All figures come from the billing app as recorded. Check them before filing or importing.',
    '- Sales by day, GST by rate and the HSN summary (01 to 03) are before credit notes. The GST filing pack takes credit notes off; its "check" sheet shows both.',
    '- Purchases are recorded with CGST and SGST. A purchase from another state (IGST) needs correcting by hand.',
    '- Goods returned to suppliers (debit notes) are not in the GST workbook or the Tally files: enter them by hand.',
    ...(tally.leftOut ? [`- ${tally.leftOut} ${tally.leftOut === 1 ? 'entry' : 'entries'} of money that came back from a supplier or was handed back to a customer ${tally.leftOut === 1 ? 'is' : 'are'} not in the Tally files: enter ${tally.leftOut === 1 ? 'it' : 'them'} by hand.`] : []),
    ...tally.build.warnings.map((warning) => `- Tally: ${warning}`),
    '',
  ]
  files.push({ name: 'Read-me.txt', bytes: strToU8(lines.join('\r\n')) })
  const folder = `Month-end-pack_${dates}`
  const zip = zipSync(Object.fromEntries(files.map((file) => [`${folder}/${file.name}`, file.bytes])), { level: 6 })
  return { fileName: `${folder}.zip`, zip, mimeType: 'application/zip', from: range.from, to: range.to, files: files.map((file) => file.name), warnings: tally.build.warnings, vouchers: tally.build.vouchers.length }
}

// ---------------------------------------------------------------- the file for an AI tool

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const TOP = 30

function runReport(ctx: Ctx, id: string, range: ReportRange): Promise<ReportRow[]> {
  const report = REPORTS.find((entry) => entry.id === id)
  return report ? report.run(ctx, range) : Promise.resolve([])
}

async function metricsOf(ctx: Ctx, range: ReportRange): Promise<ReportMetrics> {
  const bills = await ctx.db.get<{ n: number; total: number | null; tax: number | null; discount: number | null; loyalty: number | null; bill_offer: number | null; walk_in: number | null }>(
    `SELECT COUNT(*) AS n, SUM(i.total_paise) AS total, SUM(i.tax_paise) AS tax, SUM(i.discount_paise) AS discount, SUM(i.loyalty_discount_paise) AS loyalty,
            SUM(i.bill_offer_discount_paise) AS bill_offer, SUM(CASE WHEN i.customer_id IS NULL THEN 1 ELSE 0 END) AS walk_in FROM invoices i WHERE ${LIVE}`,
    span(range),
  )
  const lines = await ctx.db.get<{ n: number; offer: number | null; with_cost: number | null }>(
    `SELECT COUNT(*) AS n, SUM(l.offer_discount_paise) AS offer, SUM(CASE WHEN COALESCE(l.cost_paise, 0) > 0 THEN 1 ELSE 0 END) AS with_cost
     FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id WHERE l.deleted_at IS NULL AND ${LIVE}`,
    span(range),
  )
  const back = await ctx.db.get<{ total: number | null }>(`SELECT SUM(r.total_paise) AS total FROM sales_returns r WHERE ${RETURNED}`, span(range))
  const figures = await profitOf(ctx, range)
  const count = bills?.n ?? 0
  const sales = rs(bills?.total)
  const returns = rs(back?.total)
  // With no purchase price on any line sold there is nothing to estimate a profit from.
  const profit = (lines?.with_cost ?? 0) > 0 ? round2(figures.netSales - figures.costOfGoods) : null
  return {
    bills: count, sales, tax: rs(bills?.tax),
    manualDiscounts: rs(bills?.discount), offerDiscounts: rs((bills?.bill_offer ?? 0) + (lines?.offer ?? 0)), loyaltyDiscounts: rs(bills?.loyalty),
    returns, netSales: round2(sales - returns), profit, marginPercent: profit !== null && figures.netSales > 0 ? Math.round((profit / figures.netSales) * 1000) / 10 : null,
    averageBill: count ? round2(sales / count) : 0, itemsPerBill: count ? Math.round(((lines?.n ?? 0) / count) * 10) / 10 : 0,
    walkInBills: bills?.walk_in ?? 0, customerBills: count - (bills?.walk_in ?? 0),
  }
}

/** The whole-shop report for the dates and the same number of days just before them. People carry a code beside their name. */
export async function businessReport(ctx: Ctx, input: ReportRange): Promise<BusinessReport> {
  const range = checkedRange(input)
  const before = previousRange(range)
  const num = (value: unknown) => Number(value) || 0
  const text = (value: unknown) => String(value ?? '')
  const [current, previous] = [await metricsOf(ctx, range), await metricsOf(ctx, before)]

  // Customers and staff get a code that stays the same from one export to the next: their place in the order they were added.
  const customerCode = new Map((await ctx.db.all<{ id: string }>('SELECT id FROM customers ORDER BY created_at, id')).map((row, at) => [row.id, `C-${String(at + 1).padStart(4, '0')}`]))
  const staffCode = new Map((await ctx.db.all<{ full_name: string }>('SELECT full_name FROM users ORDER BY created_at, id')).map((row, at) => [row.full_name, `S-${String(at + 1).padStart(2, '0')}`]))
  const codeOfStaff = (name: string) => staffCode.get(name) ?? 'S-00'

  // ---- sales
  const daily = new Map((await runReport(ctx, 'sales-daily', range)).map((row) => [text(row.period), row]))
  const byDay: BusinessReport['sales']['byDay'] = []
  const byWeekday = WEEKDAYS.map((weekday) => ({ weekday, days: 0, bills: 0, sales: 0, salesPerDay: 0 }))
  for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
    const row = daily.get(day)
    const weekday = parseDay(day).getDay()
    byDay.push({ date: day, weekday: WEEKDAYS[weekday], bills: num(row?.invoiceCount), sales: num(row?.totalAmount) })
    byWeekday[weekday].days += 1
    byWeekday[weekday].bills += num(row?.invoiceCount)
    byWeekday[weekday].sales = round2(byWeekday[weekday].sales + num(row?.totalAmount))
  }
  for (const row of byWeekday) row.salesPerDay = row.days ? round2(row.sales / row.days) : 0
  const byHour = (await runReport(ctx, 'sales-hourly', range)).map((row) => ({ hour: Number(text(row.hour).slice(0, 2)) || 0, bills: num(row.invoiceCount), sales: num(row.totalAmount) }))
  const paidRows = await runReport(ctx, 'payment-methods', range)
  const paidTotal = paidRows.reduce((sum, row) => sum + num(row.totalAmount), 0)
  const payments = paidRows.map((row) => ({ method: text(row.paymentMethod), bills: num(row.invoiceCount), amount: num(row.totalAmount), share: paidTotal > 0 ? Math.round((num(row.totalAmount) / paidTotal) * 1000) / 10 : 0 }))

  const categoryRows = await runReport(ctx, 'profit-categories', range)
  const categoriesBefore = new Map((await runReport(ctx, 'profit-categories', before)).map((row) => [text(row.categoryName), num(row.taxableAmount)]))
  const categoryTotal = categoryRows.reduce((sum, row) => sum + num(row.taxableAmount), 0)
  const categories = categoryRows.map((row) => ({
    name: text(row.categoryName), quantity: num(row.quantitySold), sales: num(row.taxableAmount), share: categoryTotal > 0 ? Math.round((num(row.taxableAmount) / categoryTotal) * 1000) / 10 : 0,
    profit: num(row.cost) > 0 ? num(row.profit) : null, marginPercent: num(row.cost) > 0 ? num(row.marginPercent) : null, previousSales: categoriesBefore.get(text(row.categoryName)) ?? 0,
  }))
  const profitRows = await runReport(ctx, 'profit-products', range)
  const profitByName = new Map(profitRows.map((row) => [text(row.productName), row]))
  const productsBefore = new Map((await runReport(ctx, 'sales-products', before)).map((row) => [text(row.productName), num(row.totalSales)]))
  const unitOf = new Map((await ctx.db.all<{ name: string; unit: string | null }>(
    `SELECT l.name AS name, MIN(l.unit) AS unit FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id WHERE l.deleted_at IS NULL AND ${LIVE} GROUP BY l.name`, span(range),
  )).map((row) => [row.name, row.unit ?? '']))
  const topProducts = (await runReport(ctx, 'sales-products', range)).slice(0, TOP).map((row) => {
    const profit = profitByName.get(text(row.productName))
    const known = num(profit?.cost) > 0
    return { name: text(row.productName), category: text(row.categoryName), unit: unitOf.get(text(row.productName)) ?? '', quantity: num(row.quantitySold), sales: num(row.totalSales), profit: known ? num(profit?.profit) : null, marginPercent: known ? num(profit?.marginPercent) : null, previousSales: productsBefore.get(text(row.productName)) ?? 0 }
  })
  const topProfit = profitRows.filter((row) => num(row.cost) > 0 && num(row.profit) > 0).slice(0, 20).map((row) => ({ name: text(row.productName), quantity: num(row.quantitySold), sales: num(row.taxableAmount), profit: num(row.profit), marginPercent: num(row.marginPercent) }))
  const belowCost = (await ctx.db.all<{ name: string; n: number; qty: number; loss: number }>(
    `SELECT l.name AS name, COUNT(*) AS n, SUM(l.qty_m) AS qty, SUM(l.cost_paise * l.qty_m / 1000.0 - l.taxable_paise) AS loss FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id
     WHERE l.deleted_at IS NULL AND ${LIVE} AND COALESCE(l.cost_paise, 0) > 0 AND l.qty_m > 0 AND l.taxable_paise < l.cost_paise * l.qty_m / 1000.0 GROUP BY l.name ORDER BY loss DESC LIMIT ${TOP}`,
    span(range),
  )).map((row) => ({ name: row.name, lines: row.n, quantity: units(row.qty), loss: rs(row.loss) }))
  const offers = (await ctx.db.all<{ name: string; n: number; qty: number; discount: number }>(
    `SELECT l.offer_name AS name, COUNT(DISTINCT l.invoice_id) AS n, SUM(l.offer_units_m) AS qty, SUM(l.offer_discount_paise) AS discount FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id
     WHERE l.deleted_at IS NULL AND ${LIVE} AND l.offer_name IS NOT NULL GROUP BY l.offer_name ORDER BY discount DESC`,
    span(range),
  )).map((row) => ({ name: row.name, bills: row.n, units: units(row.qty), discount: rs(row.discount) }))

  // ---- returns
  const returned = await ctx.db.get<{ n: number; total: number | null }>(`SELECT COUNT(*) AS n, SUM(r.total_paise) AS total FROM sales_returns r WHERE ${RETURNED}`, span(range))
  const returnProducts = (await ctx.db.all<{ name: string; qty: number; total: number }>(
    `SELECT l.name AS name, SUM(l.qty_m) AS qty, SUM(l.total_paise) AS total FROM sales_return_items l JOIN sales_returns r ON r.id = l.return_id WHERE l.deleted_at IS NULL AND ${RETURNED} GROUP BY l.name ORDER BY total DESC LIMIT ${TOP}`,
    span(range),
  )).map((row) => ({ name: row.name, quantity: units(row.qty), amount: rs(row.total) }))
  const reasons = (await ctx.db.all<{ reason: string | null; n: number }>(`SELECT r.reason AS reason, COUNT(*) AS n FROM sales_returns r WHERE ${RETURNED} GROUP BY r.reason ORDER BY n DESC`, span(range))).map((row) => ({ reason: row.reason ?? 'No reason written', count: row.n }))

  // ---- customers
  const buyers = await ctx.db.all<{ id: string; name: string; n: number; total: number; last: string; first_ever: string }>(
    `SELECT c.id AS id, c.name AS name, COUNT(*) AS n, SUM(i.total_paise) AS total, MAX(i.bill_date) AS last,
            (SELECT MIN(j.bill_date) FROM invoices j WHERE j.customer_id = c.id AND j.deleted_at IS NULL AND j.status <> 'cancelled') AS first_ever
     FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE ${LIVE} GROUP BY c.id ORDER BY total DESC`,
    span(range),
  )
  const fresh = buyers.filter((row) => row.first_ever >= range.from).length
  const lapsed = await ctx.db.all<{ id: string; name: string; n: number; total: number; last: string }>(
    `SELECT c.id AS id, c.name AS name, COUNT(*) AS n, SUM(i.total_paise) AS total, MAX(i.bill_date) AS last FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.bill_date >= ? AND i.bill_date < ?
       AND NOT EXISTS (SELECT 1 FROM invoices j WHERE j.customer_id = c.id AND j.deleted_at IS NULL AND j.status <> 'cancelled' AND j.bill_date >= ? AND j.bill_date < ?)
     GROUP BY c.id HAVING COUNT(*) >= 2 ORDER BY total DESC`,
    [addDays(range.from, -90), range.from, ...span(range)],
  )
  const owing = await ctx.db.all<{ id: string; name: string; total: number }>('SELECT c.id AS id, c.name AS name, b.total AS total FROM customers c JOIN customer_balances b ON b.customer_id = c.id WHERE c.deleted_at IS NULL AND b.total > 0 ORDER BY b.total DESC')
  const points = await ctx.db.get<{ earned: number | null; used: number | null }>(`SELECT SUM(i.loyalty_earned) AS earned, SUM(i.loyalty_redeemed) AS used FROM invoices i WHERE ${LIVE}`, span(range))
  const code = (id: string) => customerCode.get(id) ?? 'C-0000'

  // ---- stock, as it stands now
  const valueRows = await runReport(ctx, 'stock-value', range)
  const lowRows = await runReport(ctx, 'stock-low', range)
  const counts = await ctx.db.get<{ active: number; out_of: number | null; no_cost: number | null }>(
    `SELECT COUNT(*) AS active, SUM(CASE WHEN p.track_stock = 1 AND COALESCE(s.total, 0) <= 0 THEN 1 ELSE 0 END) AS out_of, SUM(CASE WHEN p.purchase_price_paise <= 0 THEN 1 ELSE 0 END) AS no_cost
     FROM products p LEFT JOIN stock_levels s ON s.product_id = p.id WHERE p.deleted_at IS NULL AND p.active = 1`,
  )
  const dead = await ctx.db.all<{ name: string; stock: number; unit: string; cost: number; last: string | null }>(
    `SELECT p.name AS name, s.total AS stock, p.unit AS unit, p.purchase_price_paise AS cost,
            (SELECT MAX(i.bill_date) FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id WHERE l.product_id = p.id AND l.deleted_at IS NULL AND i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.bill_date < ?) AS last
     FROM products p JOIN stock_levels s ON s.product_id = p.id WHERE p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND s.total > 0
     GROUP BY p.id HAVING last IS NULL OR last < ? ORDER BY s.total * p.purchase_price_paise DESC`,
    [`${range.to}T99`, addDays(range.to, -60)],
  )
  const expiring = await expiryReport(ctx, 30)

  // ---- purchases
  const purchaseRows = await runReport(ctx, 'supplier-purchases', range)
  const bySupplier = new Map<string, { name: string; bills: number; amount: number }>()
  for (const row of purchaseRows) {
    const entry = bySupplier.get(text(row.supplierName)) ?? { name: text(row.supplierName), bills: 0, amount: 0 }
    entry.bills += 1
    entry.amount = round2(entry.amount + num(row.totalAmount))
    bySupplier.set(entry.name, entry)
  }
  const owedRows = await runReport(ctx, 'supplier-owed', range)

  // ---- staff and cash
  const returnsBy = new Map((await ctx.db.all<{ name: string | null; n: number; total: number }>(`SELECT r.user_name AS name, COUNT(*) AS n, SUM(r.total_paise) AS total FROM sales_returns r WHERE ${RETURNED} GROUP BY r.user_name`, span(range))).map((row) => [row.name ?? '', row]))
  const days = (await ctx.db.all<{ closed_at: string; closed_by: string | null; expected: number | null; counted: number | null }>(
    "SELECT closed_at, closed_by, expected_cash_paise AS expected, counted_cash_paise AS counted FROM cash_sessions WHERE deleted_at IS NULL AND status = 'closed' AND closed_at >= ? AND closed_at < ? ORDER BY closed_at",
    moments(range),
  )).map((row) => ({ date: dayOf(new Date(row.closed_at)), closedBy: row.closed_by ?? '', difference: rs((row.counted ?? 0) - (row.expected ?? 0)) }))
  const short = (name: string) => round2(days.filter((day) => day.closedBy === name && day.difference < 0).reduce((sum, day) => sum - day.difference, 0))
  const over = (name: string) => round2(days.filter((day) => day.closedBy === name && day.difference > 0).reduce((sum, day) => sum + day.difference, 0))
  const people = (await runReport(ctx, 'staff-cashiers', range)).map((row) => {
    const name = text(row.cashier)
    return {
      code: codeOfStaff(name), name, job: 'Billing', daysPresent: 0, hoursWorked: 0, lateDays: 0, bills: num(row.invoiceCount), sales: num(row.totalAmount), averageBill: num(row.averageBill), discounts: num(row.discount),
      voids: 0, voidValue: 0, returns: returnsBy.get(name)?.n ?? 0, returnValue: rs(returnsBy.get(name)?.total), cashShort: short(name), cashOver: over(name),
    }
  })

  return {
    generatedAt: ctx.now().toISOString(),
    period: { ...range, days: daysIn(range) },
    previousPeriod: { ...before, days: daysIn(before) },
    current,
    previous,
    sales: { byDay, byWeekday, byHour, payments, categories, topProducts, topProfit, belowCost, offers },
    returns: { count: returned?.n ?? 0, amount: rs(returned?.total), products: returnProducts, reasons },
    customers: {
      uniqueCustomers: buyers.length, newCustomers: fresh, returningCustomers: buyers.length - fresh,
      top: buyers.slice(0, 20).map((row) => ({ code: code(row.id), name: row.name, bills: row.n, sales: rs(row.total), lastVisit: row.last.slice(0, 10) })),
      lapsed: { count: lapsed.length, list: lapsed.slice(0, TOP).map((row) => ({ code: code(row.id), name: row.name, visitsBefore: row.n, spentBefore: rs(row.total), lastVisit: row.last.slice(0, 10) })) },
      credit: { total: rs(owing.reduce((sum, row) => sum + row.total, 0)), customers: owing.length, top: owing.slice(0, 20).map((row) => ({ code: code(row.id), name: row.name, owed: rs(row.total) })) },
      loyalty: { pointsEarned: points?.earned ?? 0, pointsUsed: points?.used ?? 0 },
    },
    stock: {
      activeProducts: counts?.active ?? 0,
      valueAtCost: round2(valueRows.reduce((sum, row) => sum + num(row.valueAtCost), 0)),
      valueAtPrice: round2(valueRows.reduce((sum, row) => sum + num(row.valueAtPrice), 0)),
      outOfStock: counts?.out_of ?? 0,
      lowStock: { count: lowRows.length, list: lowRows.slice(0, TOP).map((row) => ({ name: text(row.productName), stock: num(row.stockQty), unit: text(row.unit), level: num(row.lowStockThreshold) })) },
      deadStock: { count: dead.length, value: rs(dead.reduce((sum, row) => sum + (row.stock * row.cost) / 1000, 0)), list: dead.slice(0, TOP).map((row) => ({ name: row.name, stock: units(row.stock), unit: row.unit, value: rs((row.stock * row.cost) / 1000), lastSold: row.last ? row.last.slice(0, 10) : null })) },
      expiry: { expired: expiring.filter((row) => row.daysLeft < 0).length, expiringIn30Days: expiring.filter((row) => row.daysLeft >= 0).length },
      noPurchasePrice: counts?.no_cost ?? 0,
    },
    purchases: {
      bills: purchaseRows.length,
      amount: round2(purchaseRows.reduce((sum, row) => sum + num(row.totalAmount), 0)),
      bySupplier: [...bySupplier.values()].sort((a, b) => b.amount - a.amount),
      supplierDues: { total: round2(owedRows.reduce((sum, row) => sum + Math.max(num(row.balance), 0), 0)), suppliers: owedRows.filter((row) => num(row.balance) > 0).length, top: owedRows.filter((row) => num(row.balance) > 0).slice(0, 20).map((row) => ({ name: text(row.supplierName), owed: num(row.balance) })) },
      priceChanges: [],
    },
    staff: {
      people,
      cash: { daysClosed: days.length, totalShort: round2(days.reduce((sum, day) => sum - Math.min(day.difference, 0), 0)), totalOver: round2(days.reduce((sum, day) => sum + Math.max(day.difference, 0), 0)), days },
    },
    delivery: { orders: 0, value: 0, delivered: 0, failedTries: 0, cancelled: 0, complaints: 0, people: [] },
    notes: [
      'Sales are what customers paid for bills, GST inside, after every discount. Cancelled bills are left out.',
      'Category sales and every profit figure are without GST. Profit is sales without GST less the purchase price of the goods at the time of sale; it is not shown where no purchase price is on record.',
      'Expenses, salaries and stock lost are not taken off the profit here.',
      'Discounts typed at the till are every discount on the bills other than offers and loyalty points.',
      'Stock, money owed by customers and money owed to suppliers are as they stand now, not at the end of the period.',
      'Staff attendance, items removed from bills and purchase price changes are not in this file.',
    ],
  }
}

/** The questions to paste into an AI tool together with the file. */
export function aiQuestions(): Array<{ area: string; questions: string[] }> {
  // This shop has no delivery, so the delivery question is left out.
  return AI_QUESTIONS.map((group) => ({ area: group.area.replace(' and delivery', ''), questions: group.questions.filter((question) => !/deliver/i.test(question)) }))
}

export function aiQuestionsText(): string {
  const intro = 'The attached file is a report from my shop billing app. Customers and staff are shown as codes. Answer using only the figures in the file, and say when the data is not enough.'
  return [intro, '', ...aiQuestions().flatMap((group) => [`${group.area}:`, ...group.questions.map((question, index) => `${index + 1}. ${question}`), ''])].join('\n').trim()
}

export interface AiExport { fileName: string; text: string; bytes: Uint8Array; mimeType: string; questions: string; from: string; to: string }

/**
 * The file for an AI tool: the business report as tables and data, with the
 * ready questions at the end. People are codes only and there are no phone
 * numbers in it.
 */
export async function aiExport(ctx: Ctx, range: ReportRange): Promise<AiExport> {
  const report = await businessReport(ctx, range)
  // The shop's own name is often a person's, so it is not written into the file.
  let text = reportForAi(report)
    .replace('# Supermarket business report', '# Shop business report')
    .replace('A small supermarket in India', 'A small shop in India')
    .replace(', D-… delivery staff', '')
  // Delivery is not part of this shop: its empty section would only mislead.
  const cut = text.indexOf('## Delivery orders')
  const next = text.indexOf('## Notes on the figures')
  if (cut >= 0 && next > cut) text = text.slice(0, cut) + text.slice(next)
  const data = text.indexOf('## Data (JSON)')
  if (data >= 0) {
    const { delivery: _none, ...rest } = anonymiseReport(report)
    text = `${text.slice(0, data)}## Data (JSON)\n\`\`\`json\n${JSON.stringify(rest, null, 1)}\n\`\`\`\n`
  }
  const questions = aiQuestionsText()
  text = `${text}\n## Questions to ask\n\n${questions}\n`
  return { fileName: `AI-export_${report.period.from}_to_${report.period.to}.md`, text, bytes: strToU8(text), mimeType: 'text/markdown', questions, from: report.period.from, to: report.period.to }
}

// ---------------------------------------------------------------- saved reports

export interface SavedReportInput {
  name: string
  /** A report's id in REPORTS. */
  reportId: string
  preset: DatePreset
  /** Left out: not written on its own. */
  schedule?: ReportSchedule
  format?: ReportFileFormat
}

export interface SavedReportEntry {
  id: string
  name: string
  reportId: string
  /** The report's title, or '' when the report is no longer in the app. */
  reportTitle: string
  preset: DatePreset
  schedule: ReportSchedule
  format: ReportFileFormat
  lastRunAt: string | null
  lastFile: string | null
  lastError: string | null
  userName: string | null
  createdAt: string
}

interface SavedRow { id: string; name: string; report_id: string; preset: string; schedule: string; format: string; last_run_at: string | null; last_file: string | null; last_error: string | null; user_name: string | null; created_at: string }

const SAVED = 'SELECT id, name, report_id, preset, schedule, format, last_run_at, last_file, last_error, user_name, created_at FROM saved_reports WHERE deleted_at IS NULL'
const toSaved = (row: SavedRow): SavedReportEntry => ({
  id: row.id, name: row.name, reportId: row.report_id, reportTitle: REPORTS.find((report) => report.id === row.report_id)?.title ?? '', preset: row.preset as DatePreset,
  schedule: row.schedule as ReportSchedule, format: row.format as ReportFileFormat, lastRunAt: row.last_run_at, lastFile: row.last_file, lastError: row.last_error, userName: row.user_name, createdAt: row.created_at,
})

export async function listSavedReports(ctx: Ctx): Promise<SavedReportEntry[]> {
  return (await ctx.db.all<SavedRow>(`${SAVED} ORDER BY name`)).map(toSaved)
}

export async function getSavedReport(ctx: Ctx, id: string): Promise<SavedReportEntry | null> {
  const row = await ctx.db.get<SavedRow>(`${SAVED} AND id = ?`, [id])
  return row ? toSaved(row) : null
}

/** Keeps a report with its dates under a name; with `id`, changes the saved report. */
export async function saveReport(ctx: Ctx, actor: Actor, input: SavedReportInput, id?: string | null): Promise<SavedReportEntry> {
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!name) throw new ShopError('Give the saved report a name.')
  if (!REPORTS.some((report) => report.id === input.reportId)) throw new ShopError('Choose a report to save.')
  if (!DATE_PRESETS.some((preset) => preset.id === input.preset)) throw new ShopError('Choose a date range for the saved report.')
  const schedule = input.schedule ?? 'none'
  if (!SCHEDULES.some((item) => item.id === schedule)) throw new ShopError('Choose how often to save the report.')
  const format = input.format ?? 'xlsx'
  if (format !== 'xlsx' && format !== 'csv') throw new ShopError('Choose Excel or CSV.')
  return inTransaction(ctx, async (tx) => {
    if (id && !(await getSavedReport(tx, id))) throw new ShopError('That saved report no longer exists.')
    const same = await tx.db.get<{ id: string }>('SELECT id FROM saved_reports WHERE name = ? AND deleted_at IS NULL', [name])
    if (same && same.id !== id) throw new ShopError('A saved report named {name} already exists.', { name })
    const values = { name, report_id: input.reportId, preset: input.preset, schedule, format }
    let savedId = id ?? ''
    // A change clears the last problem, so the file is tried again with the new choices.
    if (id) await updateRow(tx, 'saved_reports', id, { ...values, last_error: null })
    else savedId = await insertRow(tx, 'saved_reports', { ...values, user_id: actor.id, user_name: actor.name })
    await logActivity(tx, actor, id ? 'reports:saved-change' : 'reports:saved-add', { id: savedId, ...values })
    return (await getSavedReport(tx, savedId)) as SavedReportEntry
  })
}

export async function deleteSavedReport(ctx: Ctx, actor: Actor, id: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const saved = await getSavedReport(tx, id)
    if (!saved) throw new ShopError('That saved report no longer exists.')
    await softDelete(tx, 'saved_reports', id)
    await logActivity(tx, actor, 'reports:saved-remove', { id, name: saved.name })
  })
}

/** The days a saved report covers when run now. */
export function savedReportRange(ctx: Ctx, saved: Pick<SavedReportEntry, 'preset'>): ReportRange {
  return presetRange(saved.preset, ctx.now())
}

/** Saved reports on a schedule whose file has not yet been written this day, week (from Monday) or month. */
export async function savedReportsDue(ctx: Ctx): Promise<SavedReportEntry[]> {
  const now = ctx.now()
  return (await listSavedReports(ctx)).filter((saved) => scheduleDue(saved.schedule, saved.lastRunAt, now))
}

export interface SavedReportFile extends BuiltFile { range: ReportRange; rows: ReportRow[]; title: string }

/** Runs a saved report now and builds its file. */
export async function savedReportFile(ctx: Ctx, saved: SavedReportEntry): Promise<SavedReportFile> {
  const report = REPORTS.find((entry) => entry.id === saved.reportId)
  if (!report) throw new ShopError('This report is no longer available.')
  const today = dayOf(ctx.now())
  const range = report.usesDates ? savedReportRange(ctx, saved) : { from: today, to: today }
  const rows = await report.run(ctx, range)
  const fileName = reportFileName(saved.name, range.from, range.to, saved.format)
  if (saved.format === 'csv') return { fileName, bytes: strToU8(toCsv(rows) || '\ufeffNo data\r\n'), mimeType: 'text/csv', range, rows, title: report.title }
  const shop = (await getSettings(ctx)).storeName || 'Our shop'
  const when = report.usesDates ? `${range.from} to ${range.to}` : `As it stands on ${today}`
  const sheet = rows.length ? reportSheet(report.title.slice(0, 31), rows, [`${shop}: ${report.title}`, when]) : { name: report.title.slice(0, 31), title: [`${shop}: ${report.title}`, when], columns: [{ label: 'No data' }], rows: [] }
  return { fileName, bytes: buildXlsx([sheet]), mimeType: XLSX_MIME, range, rows, title: report.title }
}

/** Notes how writing a scheduled file went. A failure keeps the last good time, so it is tried again the next time the app is opened. */
export async function markSavedReportRun(ctx: Ctx, id: string, file: string | null, error: string | null): Promise<void> {
  if (error) await updateRow(ctx, 'saved_reports', id, { last_error: error.slice(0, 300) })
  else await ctx.db.run('UPDATE saved_reports SET last_run_at = ?, last_file = ?, last_error = NULL, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL', [ctx.now().toISOString(), file, ctx.now().toISOString(), ctx.device.id, id])
}
