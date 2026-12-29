import { zipSync, strToU8 } from 'fflate'
import { buildXlsx, type XlsxSheet } from './xlsx'
import { gstPackSheets, type GstPack } from './gstPack'
import { buildTally, tallyMastersXml, tallyVouchersXml, type TallyData } from './tally'

/*
 * The month-end pack for the accountant: one zip file with the GST filing
 * workbook, the two Tally files and a cash and sales summary for the month.
 * Everything is built on this computer from figures the app already has;
 * nothing is sent anywhere.
 */

export interface MonthCash {
  from: string
  to: string
  shopName: string
  sales: { bills: number; total: number; tax: number; cancelled: number }
  returns: { notes: number; total: number }
  purchases: { count: number; total: number }
  supplierReturns: Array<{ number: string; day: string; supplier: string; reason: string; settlement: string; subtotal: number; tax: number; total: number }>
  /** Money received from customers against what they owed, and money paid to suppliers. */
  customerPayments: { count: number; total: number }
  supplierPayments: { count: number; total: number }
  byMethod: Array<{ method: string; bills: number; total: number }>
  /** Each cash drawer day opened in the period. */
  days: Array<{ day: string; counter: string; openedBy: string; closedBy: string; opening: number; expected: number | null; counted: number | null; difference: number | null; closed: boolean; notes: string }>
  movements: Array<{ kind: 'in' | 'out'; reason: string; count: number; total: number }>
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The first and last day of a month typed as "2026-11". Throws a message for anything else. */
export function monthRange(month: string): { from: string; to: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month ?? '').trim())
  const year = Number(match?.[1])
  const index = Number(match?.[2])
  if (!match || year < 2000 || year > 2100 || index < 1 || index > 12) throw new Error('Choose the month.')
  const last = new Date(year, index, 0).getDate()
  return { from: `${match[1]}-${match[2]}-01`, to: `${match[1]}-${match[2]}-${String(last).padStart(2, '0')}` }
}

/** The month before the one `today` (a local day) is in, as "2026-11". */
export function previousMonth(today: string): string {
  if (!DAY.test(today)) throw new Error('Choose the month.')
  const [year, month] = today.split('-').map(Number)
  const date = new Date(year, month - 2, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

const money = (label: string) => ({ label, money: true })
const METHODS: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', bank: 'Bank transfer', credit: 'On credit', voucher: 'Store credit voucher', exchange: 'Exchange credit', split: 'Split' }
const methodName = (method: string) => METHODS[String(method ?? '').toLowerCase()] ?? (method || 'Not recorded')

/** The cash and sales workbook. */
export function monthCashSheets(cash: MonthCash): XlsxSheet[] {
  const head = [cash.shopName, `Cash and sales summary: ${cash.from} to ${cash.to}`]
  const closed = cash.days.filter((day) => day.closed)
  const sum = (values: Array<number | null>) => Math.round(values.reduce((total: number, value) => total + (Number(value) || 0), 0) * 100) / 100
  return [
    {
      name: 'Summary',
      title: [...head, 'Figures as recorded in the POS. Check them against the books before use.'],
      columns: [{ label: 'Item', width: 46 }, { label: 'Count' }, money('Amount')],
      rows: [
        ['Sales (bills, not counting cancelled ones)', cash.sales.bills, cash.sales.total],
        ['GST inside those sales', null, cash.sales.tax],
        ['Bills cancelled', cash.sales.cancelled, null],
        ['Sales returns (credit notes)', cash.returns.notes, cash.returns.total],
        ['Sales less returns', null, Math.round((cash.sales.total - cash.returns.total) * 100) / 100],
        [],
        ['Purchases', cash.purchases.count, cash.purchases.total],
        ['Goods returned to suppliers (debit notes)', cash.supplierReturns.length, sum(cash.supplierReturns.map((row) => row.total))],
        [],
        ['Money received from customers against dues', cash.customerPayments.count, cash.customerPayments.total],
        ['Money paid to suppliers', cash.supplierPayments.count, cash.supplierPayments.total],
        [],
        ['Cash short at day close (total of the days that were short)', closed.filter((day) => (day.difference ?? 0) < 0).length, sum(closed.map((day) => Math.min(day.difference ?? 0, 0)))],
        ['Cash over at day close (total of the days that were over)', closed.filter((day) => (day.difference ?? 0) > 0).length, sum(closed.map((day) => Math.max(day.difference ?? 0, 0)))],
      ],
    },
    {
      name: 'By payment',
      title: [...head, 'A bill paid in two ways is counted once under each, with the amount paid that way.'],
      columns: [{ label: 'Paid by', width: 26 }, { label: 'Bills' }, money('Amount')],
      rows: cash.byMethod.map((row) => [methodName(row.method), row.bills, row.total]),
      totals: cash.byMethod.length ? ['Total', null, sum(cash.byMethod.map((row) => row.total))] : undefined,
    },
    {
      name: 'Cash days',
      title: [...head, 'Each day the cash drawer was opened. Difference = counted less expected.'],
      columns: [{ label: 'Day' }, { label: 'Counter' }, { label: 'Opened by' }, { label: 'Closed by' }, money('Opening cash'), money('Expected cash'), money('Counted cash'), money('Difference'), { label: 'Note', width: 40 }],
      rows: cash.days.map((day) => [day.day, day.counter, day.openedBy, day.closed ? day.closedBy : 'NOT CLOSED', day.opening, day.expected, day.counted, day.difference, day.notes]),
      totals: closed.length ? ['Total', '', '', '', null, sum(closed.map((day) => day.expected)), sum(closed.map((day) => day.counted)), sum(closed.map((day) => day.difference)), ''] : undefined,
    },
    {
      name: 'Cash in and out',
      title: [...head, 'Cash put into and taken out of the drawer other than for sales, by reason.'],
      columns: [{ label: 'In or out' }, { label: 'Reason', width: 36 }, { label: 'Times' }, money('Amount')],
      rows: cash.movements.map((row) => [row.kind === 'in' ? 'Cash in' : 'Cash out', row.reason, row.count, row.total]),
    },
    {
      name: 'Debit notes',
      title: [...head, 'Goods returned to suppliers. These are not in the GST filing workbook or the Tally files: enter them by hand.'],
      columns: [{ label: 'Debit note' }, { label: 'Day' }, { label: 'Supplier', width: 30 }, { label: 'Reason' }, { label: 'Settled by' }, money('Value before GST'), money('GST'), money('Total')],
      rows: cash.supplierReturns.map((row) => [row.number, row.day, row.supplier, row.reason, row.settlement === 'refund' ? 'Money paid back' : 'Taken off what is owed', row.subtotal, row.tax, row.total]),
      totals: cash.supplierReturns.length ? ['Total', '', '', '', '', sum(cash.supplierReturns.map((row) => row.subtotal)), sum(cash.supplierReturns.map((row) => row.tax)), sum(cash.supplierReturns.map((row) => row.total))] : undefined,
    },
  ]
}

export interface MonthPackFile { name: string; bytes: Uint8Array }

export interface MonthPackBuilt {
  /** The zip's file name and bytes. */
  fileName: string
  zip: Uint8Array
  files: MonthPackFile[]
  /** Things the accountant should know (from the Tally export: bills without lines, and so on). */
  warnings: string[]
  vouchers: number
}

/** Builds every file and zips them. `tallyOptions` are the choices saved in the Tally export window. */
export function buildMonthPack(parts: { gst: GstPack; tally: TallyData; cash: MonthCash }, tallyOptions?: unknown): MonthPackBuilt {
  const { gst, tally, cash } = parts
  if (gst.from !== cash.from || gst.to !== cash.to || tally.from !== cash.from || tally.to !== cash.to) throw new Error('The figures are not all for the same dates. Try again.')
  const span = `${cash.from}_to_${cash.to}`
  const built = buildTally(tally, tallyOptions)
  const files: MonthPackFile[] = [
    { name: `1-GST-filing-pack_${span}.xlsx`, bytes: buildXlsx(gstPackSheets(gst)) },
    { name: `2-Cash-and-sales-summary_${span}.xlsx`, bytes: buildXlsx(monthCashSheets(cash)) },
  ]
  if (built.vouchers.length) {
    files.push({ name: `3-Tally-1-ledgers_${span}.xml`, bytes: strToU8(tallyMastersXml(built.ledgers)) })
    files.push({ name: `3-Tally-2-vouchers_${span}.xml`, bytes: strToU8(tallyVouchersXml(built.vouchers)) })
  }
  const lines = [
    `${cash.shopName}${gst.gstin ? `, GSTIN ${gst.gstin}` : ''}`,
    `Month-end pack for ${cash.from} to ${cash.to}`,
    '',
    'What is in this folder',
    `1-GST-filing-pack: a workbook to check and enter on the GST portal (GSTR-3B summary, B2B, B2C, credit notes, HSN, documents issued). It is not the portal's upload file.`,
    `2-Cash-and-sales-summary: sales, returns, purchases and payments for the period, sales by payment method, each cash drawer day with its difference, cash in and out by reason, and debit notes to suppliers.`,
    built.vouchers.length
      ? `3-Tally files: import "Tally-1-ledgers" first, then "Tally-2-vouchers" (${built.vouchers.length} vouchers). Take a backup of the Tally company before importing.`
      : '3-Tally files: left out, because there was nothing to export for these dates.',
    '',
    'Please note',
    '- All figures come from the POS as recorded. Check them before filing or importing.',
    '- Debit notes to suppliers (goods returned) are listed in the summary workbook only. They are not in the GST workbook or the Tally files.',
    '- Purchases are recorded with CGST and SGST. A purchase from another state (IGST) needs correcting by hand.',
    '- A bill to a GSTIN of another state made before the IGST update was recorded as CGST and SGST.',
    ...(cash.days.some((day) => !day.closed) ? ['- At least one cash drawer day in the period was not closed: see "Cash days".'] : []),
    ...built.warnings.map((warning) => `- Tally: ${warning}`),
    '',
  ]
  files.push({ name: 'Read-me.txt', bytes: strToU8(lines.join('\r\n')) })
  const folder = `Month-end-pack_${span}`
  const zip = zipSync(Object.fromEntries(files.map((file) => [`${folder}/${file.name}`, file.bytes])), { level: 6 })
  return { fileName: `${folder}.zip`, zip, files, warnings: built.warnings, vouchers: built.vouchers.length }
}
