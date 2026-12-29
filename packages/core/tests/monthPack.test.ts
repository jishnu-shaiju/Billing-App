import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { buildMonthPack, monthCashSheets, monthRange, previousMonth, type MonthCash } from '../src/monthPack'
import type { GstPack } from '../src/gstPack'
import type { TallyData } from '../src/tally'

const span = { from: '2026-11-01', to: '2026-11-30' }
const gst: GstPack = { ...span, shopName: 'Shop', gstin: '32AAAAA0000A1Z5', b2b: [], b2cs: [{ rate: 5, taxable: 100, cgst: 2.5, sgst: 2.5, igst: 0 }], cdnr: [], hsn: [], docs: [], summary: { taxable: 100, cgst: 2.5, sgst: 2.5, igst: 0, nilRated: 0, byRate: [] } }
const tally: TallyData = { ...span, shopName: 'Shop', sales: [{ number: 'INV-1', day: '2026-11-05', total: 105, roundOff: 0, customer: null, paid: [{ method: 'cash', amount: 105 }], rates: [{ rate: 5, taxable: 100, tax: 5 }] }], returns: [], purchases: [], receipts: [], payments: [] }
const cash: MonthCash = {
  ...span,
  shopName: 'Shop',
  sales: { bills: 1, total: 105, tax: 5, cancelled: 0 },
  returns: { notes: 0, total: 0 },
  purchases: { count: 2, total: 900 },
  supplierReturns: [{ number: 'DN-00001', day: '2026-11-10', supplier: 'Fresh Farms', reason: 'Damaged', settlement: 'credit', subtotal: 100, tax: 5, total: 105 }],
  customerPayments: { count: 0, total: 0 },
  supplierPayments: { count: 1, total: 400 },
  byMethod: [{ method: 'cash', bills: 1, total: 105 }],
  days: [
    { day: '2026-11-05', counter: '', openedBy: 'Asha', closedBy: 'Asha', opening: 500, expected: 605, counted: 600, difference: -5, closed: true, notes: '' },
    { day: '2026-11-06', counter: '', openedBy: 'Asha', closedBy: '', opening: 600, expected: null, counted: null, difference: null, closed: false, notes: '' },
  ],
  movements: [{ kind: 'out', reason: 'Tea & snacks', count: 2, total: 60 }],
}

describe('month-end pack', () => {
  it('turns a month into its first and last day', () => {
    expect(monthRange('2026-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(() => monthRange('2026-13')).toThrow(/month/)
    expect(() => monthRange('nov')).toThrow(/month/)
    expect(previousMonth('2026-12-22')).toBe('2026-11')
    expect(previousMonth('2027-01-03')).toBe('2026-12')
  })

  it('puts the workbooks, the Tally files and a note in one zip', () => {
    const built = buildMonthPack({ gst, tally, cash })
    expect(built.fileName).toBe('Month-end-pack_2026-11-01_to_2026-11-30.zip')
    const files = unzipSync(built.zip)
    const folder = 'Month-end-pack_2026-11-01_to_2026-11-30/'
    expect(Object.keys(files).sort()).toEqual([
      `${folder}1-GST-filing-pack_2026-11-01_to_2026-11-30.xlsx`,
      `${folder}2-Cash-and-sales-summary_2026-11-01_to_2026-11-30.xlsx`,
      `${folder}3-Tally-1-ledgers_2026-11-01_to_2026-11-30.xml`,
      `${folder}3-Tally-2-vouchers_2026-11-01_to_2026-11-30.xml`,
      `${folder}Read-me.txt`,
    ])
    // Each workbook is itself a zip that opens and has its sheets.
    const summary = unzipSync(files[`${folder}2-Cash-and-sales-summary_2026-11-01_to_2026-11-30.xlsx`])
    expect(strFromU8(summary['xl/workbook.xml'])).toMatch(/Summary.*By payment.*Cash days.*Cash in and out.*Debit notes/s)
    expect(strFromU8(files[`${folder}3-Tally-2-vouchers_2026-11-01_to_2026-11-30.xml`])).toContain('INV-1')
    const note = strFromU8(files[`${folder}Read-me.txt`])
    expect(note).toContain('Shop, GSTIN 32AAAAA0000A1Z5')
    expect(note).toContain('1 vouchers')
    expect(note).toContain('was not closed')
  })

  it('leaves the Tally files out when there is nothing for them, and refuses mixed dates', () => {
    const built = buildMonthPack({ gst, tally: { ...tally, sales: [] }, cash })
    expect(built.files.map((file) => file.name)).toEqual(['1-GST-filing-pack_2026-11-01_to_2026-11-30.xlsx', '2-Cash-and-sales-summary_2026-11-01_to_2026-11-30.xlsx', 'Read-me.txt'])
    expect(() => buildMonthPack({ gst: { ...gst, to: '2026-11-29' }, tally, cash })).toThrow(/same dates/)
  })

  it('adds up the summary sheet', () => {
    const [summary, , days, , notes] = monthCashSheets(cash)
    expect(summary.rows[4]).toEqual(['Sales less returns', null, 105])
    expect(summary.rows[12]).toEqual(['Cash short at day close (total of the days that were short)', 1, -5])
    expect(days.rows[1][3]).toBe('NOT CLOSED')
    expect(days.totals).toEqual(['Total', '', '', '', null, 605, 600, -5, ''])
    expect(notes.totals).toEqual(['Total', '', '', '', '', 100, 5, 105])
  })
})
