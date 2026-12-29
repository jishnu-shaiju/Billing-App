import { describe, expect, it } from 'vitest'
import { buildTally, cleanTallyOptions, DEFAULT_TALLY_LEDGERS, ledgerName, tallyMastersXml, tallyVouchersXml, xmlText, type TallyData, type TallyVoucher } from '../src/tally'

const empty: TallyData = { from: '2026-12-01', to: '2026-12-31', shopName: 'Shop', sales: [], returns: [], purchases: [], receipts: [], payments: [] }
const sum = (voucher: TallyVoucher) => voucher.entries.reduce((total, entry) => total + entry.paise, 0)
const lines = (voucher: TallyVoucher) => voucher.entries.map((entry) => [entry.ledger, entry.paise])

// ₹105 at 5% (100 + 5 tax) and ₹50 exempt, rounded from 155.40 to 155.
const sale = { number: 'INV-1', day: '2026-12-05', total: 155, roundOff: -0.4, customer: null, paid: [{ method: 'cash', amount: 155 }], rates: [{ rate: 0, taxable: 50.4, tax: 0 }, { rate: 5, taxable: 100, tax: 5 }] }

describe('buildTally: sales', () => {
  it('writes a cash bill: cash debited, sales and tax by rate credited, round-off kept', () => {
    const built = buildTally({ ...empty, sales: [sale] }, { sales: 'bill' })
    expect(built.vouchers).toHaveLength(1)
    const [voucher] = built.vouchers
    expect(voucher).toMatchObject({ type: 'Sales', day: '2026-12-05', number: 'INV-1', remoteId: 'pos-sale-INV-1' })
    expect(lines(voucher)).toEqual([
      ['Cash', 15500], ['Round Off', 40],
      ['Sales Exempt', -5040], ['Sales GST 5%', -10000], ['Output CGST 2.5%', -250], ['Output SGST 2.5%', -250],
    ])
    expect(sum(voucher)).toBe(0)
    expect(built.warnings).toEqual([])
    expect(built.ledgers).toContainEqual({ name: 'Output CGST 2.5%', group: 'Duties & Taxes' })
    expect(built.ledgers).toContainEqual({ name: 'Cash', group: 'Cash-in-Hand' })
  })

  it('sends the tax of a bill to another state to one IGST ledger', () => {
    const built = buildTally({ ...empty, sales: [{ ...sale, igst: true }] }, { sales: 'bill' })
    expect(lines(built.vouchers[0])).toEqual([
      ['Cash', 15500], ['Round Off', 40],
      ['Sales Exempt', -5040], ['Sales GST 5%', -10000], ['Output IGST 5%', -500],
    ])
    expect(sum(built.vouchers[0])).toBe(0)
    expect(built.ledgers).toContainEqual({ name: 'Output IGST 5%', group: 'Duties & Taxes' })
  })

  it('puts the unpaid part on the customer, or on one ledger for all', () => {
    const credit = { ...sale, number: 'INV-2', customer: 'Reena Patel', paid: [{ method: 'upi', amount: 55 }] }
    const each = buildTally({ ...empty, sales: [credit] }, { sales: 'bill', parties: 'each' })
    expect(lines(each.vouchers[0]).slice(0, 2)).toEqual([['UPI Collections', 5500], ['Reena Patel', 10000]])
    expect(each.ledgers).toContainEqual({ name: 'Reena Patel', group: 'Sundry Debtors' })
    const one = buildTally({ ...empty, sales: [credit] }, { sales: 'bill', parties: 'one' })
    expect(lines(one.vouchers[0])[1]).toEqual(['Credit Customers', 10000])
  })

  it('handles split, store-credit and exchange payments, and never debits more than the bill', () => {
    const split = { ...sale, paid: [{ method: 'voucher', amount: 50 }, { method: 'exchange', amount: 60 }, { method: 'cash', amount: 500 }] }
    const voucher = buildTally({ ...empty, sales: [split] }, { sales: 'bill' }).vouchers[0]
    expect(lines(voucher).slice(0, 3)).toEqual([['Store Credit Vouchers', 5000], ['Exchange Credit', 6000], ['Cash', 4500]])
    expect(sum(voucher)).toBe(0)
  })

  it('adds a day up into one voucher that still balances', () => {
    const second = { ...sale, number: 'INV-2', paid: [{ method: 'upi', amount: 155 }] }
    const other = { ...sale, number: 'INV-3', day: '2026-12-06' }
    const built = buildTally({ ...empty, sales: [sale, second, other] }, { sales: 'day' })
    expect(built.vouchers.map((voucher) => [voucher.day, voucher.number])).toEqual([['2026-12-05', 'POS-20261205'], ['2026-12-06', 'POS-20261206']])
    expect(built.vouchers[0].narration).toBe('POS sales of the day: 2 bills, INV-1 to INV-2')
    expect(lines(built.vouchers[0])).toEqual([
      ['Cash', 15500], ['Round Off', 80], ['UPI Collections', 15500],
      ['Sales Exempt', -10080], ['Sales GST 5%', -20000], ['Output CGST 2.5%', -500], ['Output SGST 2.5%', -500],
    ])
    expect(built.vouchers.every((voucher) => sum(voucher) === 0)).toBe(true)
    expect(built.counts.Sales).toBe(2)
    expect(built.totals.sales).toBe(465)
  })

  it('balances a bill that does not add up and says so', () => {
    const odd = { ...sale, total: 200 }
    const built = buildTally({ ...empty, sales: [{ ...odd, paid: [{ method: 'cash', amount: 200 }] }] }, { sales: 'bill' })
    expect(sum(built.vouchers[0])).toBe(0)
    expect(built.warnings[0]).toMatch(/1 voucher did not add up/)
  })

  it('keeps a bill with no item lines whole, under its own ledger, and says so', () => {
    const bare = { ...sale, rates: [], roundOff: 0 }
    const built = buildTally({ ...empty, sales: [bare] }, { sales: 'bill' })
    expect(lines(built.vouchers[0])).toEqual([['Cash', 15500], ['Sales (items not recorded)', -15500]])
    expect(built.warnings).toHaveLength(1)
    expect(built.warnings[0]).toMatch(/1 bill, credit note or purchase has no item lines/)
  })

  it('writes an entry with no method as cash and says so', () => {
    const built = buildTally({ ...empty, receipts: [{ id: 3, day: '2026-12-07', party: 'Reena Patel', amount: 90, method: 'settlement', note: 'Manual settlement' }] })
    expect(lines(built.vouchers[0])).toEqual([['Cash', 9000], ['Reena Patel', -9000]])
    expect(built.warnings[0]).toMatch(/1 entry has no payment method/)
  })
})

describe('buildTally: credit notes, purchases and money', () => {
  it('reverses a sale on a credit note', () => {
    const note = { number: 'CN-1', day: '2026-12-08', total: 105, roundOff: 0, customer: 'Reena Patel', refunded: [{ method: 'cash', amount: 40 }], dueAdjusted: 45, exchange: 20, rates: [{ rate: 5, taxable: 100, tax: 5 }] }
    const voucher = buildTally({ ...empty, returns: [note] }).vouchers[0]
    expect(voucher.type).toBe('Credit Note')
    expect(lines(voucher)).toEqual([
      ['Sales GST 5%', 10000], ['Output CGST 2.5%', 250], ['Output SGST 2.5%', 250],
      ['Cash', -4000], ['Reena Patel', -4500], ['Exchange Credit', -2000],
    ])
  })

  it('books a purchase with input tax against the supplier, and a refund by store credit as a liability', () => {
    const purchase = { number: 'B-77/4', day: '2026-12-09', total: 1180, supplier: 'Fresh Farms', rates: [{ rate: 18, taxable: 1000, tax: 180 }] }
    const note = { number: 'CN-2', day: '2026-12-09', total: 50, roundOff: 0, customer: null, refunded: [{ method: 'voucher', amount: 50 }], dueAdjusted: 0, exchange: 0, rates: [{ rate: 0, taxable: 50, tax: 0 }] }
    const built = buildTally({ ...empty, purchases: [purchase], returns: [note] })
    const bought = built.vouchers.find((voucher) => voucher.type === 'Purchase') as TallyVoucher
    expect(lines(bought)).toEqual([['Purchase GST 18%', 100000], ['Input CGST 9%', 9000], ['Input SGST 9%', 9000], ['Fresh Farms', -118000]])
    expect(built.ledgers).toContainEqual({ name: 'Fresh Farms', group: 'Sundry Creditors' })
    expect(lines(built.vouchers.find((voucher) => voucher.type === 'Credit Note') as TallyVoucher)).toEqual([['Sales Exempt', 5000], ['Store Credit Vouchers', -5000]])
  })

  it('writes a supplier payment and uses the ledger names given', () => {
    const built = buildTally(
      { ...empty, payments: [{ id: 9, day: '2026-12-10', party: null, amount: 500, method: 'upi', note: 'B-77' }] },
      { parties: 'one', ledgers: { upi: 'HDFC Bank', suppliers: 'Trade Creditors' } },
    )
    expect(built.vouchers[0]).toMatchObject({ type: 'Payment', number: 'POS-P9', narration: 'Paid to supplier: B-77' })
    expect(lines(built.vouchers[0])).toEqual([['Trade Creditors', 50000], ['HDFC Bank', -50000]])
    expect(built.ledgers).toEqual([{ name: 'HDFC Bank', group: 'Bank Accounts' }, { name: 'Trade Creditors', group: 'Sundry Creditors' }])
  })

  it('splits odd tax so CGST and SGST add up to it', () => {
    const odd = { number: 'INV-9', day: '2026-12-05', total: 100.05, roundOff: 0, customer: null, paid: [{ method: 'cash', amount: 100.05 }], rates: [{ rate: 5, taxable: 95.28, tax: 4.77 }] }
    const voucher = buildTally({ ...empty, sales: [odd] }, { sales: 'bill' }).vouchers[0]
    expect(lines(voucher)).toEqual([['Cash', 10005], ['Sales GST 5%', -9528], ['Output CGST 2.5%', -239], ['Output SGST 2.5%', -238]])
  })
})

describe('options and names', () => {
  it('falls back to the defaults for anything wrong', () => {
    expect(cleanTallyOptions(null)).toEqual({ sales: 'day', parties: 'each', ledgers: DEFAULT_TALLY_LEDGERS })
    expect(cleanTallyOptions({ sales: 'x', parties: 'one', ledgers: { cash: '  ', upi: ' HDFC\n Bank ' } })).toMatchObject({ sales: 'day', parties: 'one', ledgers: { cash: 'Cash', upi: 'HDFC Bank' } })
  })
  it('cleans ledger names', () => {
    expect(ledgerName('  A\tB\u0000C  ', 'x')).toBe('A B C')
    expect(ledgerName('', 'Cash')).toBe('Cash')
    expect(ledgerName('n'.repeat(300), 'x')).toHaveLength(100)
  })
})

describe('XML', () => {
  it('escapes text and drops characters XML forbids', () => {
    expect(xmlText(`A & B <C> "D" 'E'\u0001`)).toBe('A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;')
  })

  it('writes ledgers as masters', () => {
    const xml = tallyMastersXml([{ name: 'M & S Traders', group: 'Sundry Creditors' }])
    expect(xml).toContain('<REPORTNAME>All Masters</REPORTNAME>')
    expect(xml).toContain('<LEDGER NAME="M &amp; S Traders" ACTION="Create">')
    expect(xml).toContain('<PARENT>Sundry Creditors</PARENT>')
  })

  it('writes vouchers with debits negative and deemed positive, credits positive', () => {
    const built = buildTally({ ...empty, sales: [{ ...sale, customer: 'A <b> & Co', paid: [] }] }, { sales: 'bill' })
    const xml = tallyVouchersXml(built.vouchers)
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(xml).toContain('<REPORTNAME>Vouchers</REPORTNAME>')
    expect(xml).toContain('<VOUCHER REMOTEID="pos-sale-INV-1" VCHTYPE="Sales" ACTION="Create" OBJVIEW="Accounting Voucher View">')
    expect(xml).toContain('<DATE>20261205</DATE>')
    expect(xml).toContain('<PARTYLEDGERNAME>A &lt;b&gt; &amp; Co</PARTYLEDGERNAME>')
    expect(xml).toContain('<LEDGERNAME>A &lt;b&gt; &amp; Co</LEDGERNAME>\n       <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>\n       <AMOUNT>-155.00</AMOUNT>')
    expect(xml).toContain('<LEDGERNAME>Sales GST 5%</LEDGERNAME>\n       <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>\n       <AMOUNT>100.00</AMOUNT>')
    expect(xml).toContain('<AMOUNT>-0.40</AMOUNT>')
    expect(xml).not.toContain('<b>')
    // Every tag opened is closed.
    const open = xml.match(/<[A-Z][\w.]*[ >]/g)?.length ?? 0
    const close = xml.match(/<\/[A-Z][\w.]*>/g)?.length ?? 0
    expect(open).toBe(close)
  })
})
