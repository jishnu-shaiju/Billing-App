import { fromPaise, toPaise } from './billing'

/*
 * Tally export: the shop's sales, credit notes, purchases, money received
 * from customers and money paid to suppliers, as accounting vouchers in
 * Tally's XML import format (Tally.ERP 9 and TallyPrime).
 *
 * Vouchers are accounting-only (no stock items): Tally keeps the books, the
 * POS keeps the stock. Every voucher is built in paise and must balance; a
 * difference of a few paise goes to the round-off ledger, anything bigger is
 * reported and the voucher is still written so nothing is silently dropped.
 */

// ---- what the database hands over ----

export interface TallyPart { method: string; amount: number }
export interface TallyRate { rate: number; taxable: number; tax: number }

export interface TallySale {
  number: string
  /** Local day, YYYY-MM-DD. */
  day: string
  total: number
  roundOff: number
  customer: string | null
  /** How it was paid at the till: cash, upi, card, cheque, voucher (store credit), exchange. The rest is on credit. */
  paid: TallyPart[]
  rates: TallyRate[]
  /** Sold to a GSTIN of another state: the tax goes to the IGST ledgers. */
  igst?: boolean
}

export interface TallyReturn {
  number: string
  day: string
  total: number
  roundOff: number
  customer: string | null
  /** Money given back, by method (voucher = store credit). */
  refunded: TallyPart[]
  /** Taken off what the customer owed. */
  dueAdjusted: number
  /** Used to pay for an exchange bill. */
  exchange: number
  rates: TallyRate[]
  /** The bill it reverses was IGST. */
  igst?: boolean
}

export interface TallyPurchase {
  number: string
  day: string
  total: number
  supplier: string | null
  rates: TallyRate[]
}

export interface TallyMoney {
  id: number
  day: string
  party: string | null
  amount: number
  method: string | null
  note: string
}

export interface TallyData {
  from: string
  to: string
  shopName: string
  sales: TallySale[]
  returns: TallyReturn[]
  purchases: TallyPurchase[]
  /** Money received from customers against what they owe. */
  receipts: TallyMoney[]
  /** Money paid to suppliers. */
  payments: TallyMoney[]
}

// ---- how it is written ----

export interface TallyOptions {
  /** One sales voucher per bill, or one per day. */
  sales: 'bill' | 'day'
  /** Each credit customer and supplier as its own ledger, or one ledger for all customers and one for all suppliers. */
  parties: 'each' | 'one'
  ledgers: TallyLedgerNames
}

export interface TallyLedgerNames {
  cash: string
  upi: string
  card: string
  cheque: string
  roundOff: string
  storeCredit: string
  exchange: string
  customers: string
  suppliers: string
}

export const DEFAULT_TALLY_LEDGERS: TallyLedgerNames = {
  cash: 'Cash',
  upi: 'UPI Collections',
  card: 'Card Collections',
  cheque: 'Cheques Received',
  roundOff: 'Round Off',
  storeCredit: 'Store Credit Vouchers',
  exchange: 'Exchange Credit',
  customers: 'Credit Customers',
  suppliers: 'Suppliers',
}

export const TALLY_LEDGER_LABELS: Record<keyof TallyLedgerNames, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  cheque: 'Cheque',
  roundOff: 'Round off',
  storeCredit: 'Store credit vouchers',
  exchange: 'Exchange credit',
  customers: 'Credit customers (one ledger)',
  suppliers: 'Suppliers (one ledger)',
}

export const DEFAULT_TALLY_OPTIONS: TallyOptions = { sales: 'day', parties: 'each', ledgers: DEFAULT_TALLY_LEDGERS }

/** Tally's own groups the ledgers are made under. */
const GROUP_OF: Record<keyof TallyLedgerNames, string> = {
  cash: 'Cash-in-Hand',
  upi: 'Bank Accounts',
  card: 'Bank Accounts',
  cheque: 'Bank Accounts',
  roundOff: 'Indirect Expenses',
  storeCredit: 'Current Liabilities',
  exchange: 'Current Liabilities',
  customers: 'Sundry Debtors',
  suppliers: 'Sundry Creditors',
}

/** A ledger name Tally accepts: one line, no control characters, at most 100 characters. */
export function ledgerName(text: unknown, fallback: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  return clean || fallback
}

/** Options read from storage or sent by the page; anything wrong falls back to the default. */
export function cleanTallyOptions(input: unknown): TallyOptions {
  const value = (input && typeof input === 'object' ? input : {}) as { sales?: unknown; parties?: unknown; ledgers?: unknown }
  const given = (value.ledgers && typeof value.ledgers === 'object' ? value.ledgers : {}) as Record<string, unknown>
  const ledgers = { ...DEFAULT_TALLY_LEDGERS }
  for (const key of Object.keys(ledgers) as Array<keyof TallyLedgerNames>) ledgers[key] = ledgerName(given[key], DEFAULT_TALLY_LEDGERS[key])
  return { sales: value.sales === 'bill' ? 'bill' : 'day', parties: value.parties === 'one' ? 'one' : 'each', ledgers }
}

export type TallyVoucherType = 'Sales' | 'Credit Note' | 'Purchase' | 'Receipt' | 'Payment'

export interface TallyEntry {
  ledger: string
  /** Paise: above 0 is a debit, below 0 a credit. */
  paise: number
}

export interface TallyVoucher {
  type: TallyVoucherType
  day: string
  number: string
  /** Stays the same when the same days are exported again, so Tally can tell it has this voucher. */
  remoteId: string
  narration: string
  entries: TallyEntry[]
}

export interface TallyLedger { name: string; group: string }

export interface TallyBuild {
  vouchers: TallyVoucher[]
  ledgers: TallyLedger[]
  /** Things the accountant should know before importing. */
  warnings: string[]
  counts: Record<TallyVoucherType, number>
  totals: { sales: number; returns: number; purchases: number; receipts: number; payments: number }
}

/** A few paise of rounding go to the round-off ledger without comment. */
const SMALL_PAISE = 100

const rateText = (rate: number) => String(Math.round(rate * 100) / 100)
const salesLedger = (rate: number) => (rate > 0 ? `Sales GST ${rateText(rate)}%` : 'Sales Exempt')
const purchaseLedger = (rate: number) => (rate > 0 ? `Purchase GST ${rateText(rate)}%` : 'Purchase Exempt')
const taxLedger = (side: 'Output' | 'Input', half: 'CGST' | 'SGST', rate: number) => `${side} ${half} ${rateText(rate / 2)}%`
const igstLedger = (rate: number) => `Output IGST ${rateText(rate)}%`

/** Collects entries per ledger, so a voucher has one line per ledger. */
class Lines {
  private readonly map = new Map<string, number>()
  add(ledger: string, paise: number) {
    if (!paise) return
    this.map.set(ledger, (this.map.get(ledger) ?? 0) + paise)
  }
  sum(): number {
    let total = 0
    for (const value of this.map.values()) total += value
    return total
  }
  /** Debits first, then credits, each in the order added. */
  entries(): TallyEntry[] {
    const all = [...this.map.entries()].filter(([, paise]) => paise !== 0).map(([ledger, paise]) => ({ ledger, paise }))
    return [...all.filter((entry) => entry.paise > 0), ...all.filter((entry) => entry.paise < 0)]
  }
}

/** CGST is half the tax rounded to paise; SGST is the rest (as in the GST reports). */
function halves(taxPaise: number): [number, number] {
  const cgst = Math.round(taxPaise / 2)
  return [cgst, taxPaise - cgst]
}

export function buildTally(data: TallyData, optionsInput: unknown = DEFAULT_TALLY_OPTIONS): TallyBuild {
  const options = cleanTallyOptions(optionsInput)
  const names = options.ledgers
  const ledgers = new Map<string, string>()
  const warnings: string[] = []
  const vouchers: TallyVoucher[] = []
  const use = (name: string, group: string) => {
    if (!ledgers.has(name)) ledgers.set(name, group)
    return name
  }
  const own = (key: keyof TallyLedgerNames) => use(names[key], GROUP_OF[key])

  let unknownMethods = 0
  const moneyLedger = (method: string | null | undefined): string => {
    const key = String(method ?? '').trim().toLowerCase()
    if (key === 'cash') return own('cash')
    if (key === 'upi') return own('upi')
    if (key === 'card') return own('card')
    if (key === 'cheque') return own('cheque')
    if (key === 'voucher') return own('storeCredit')
    if (key === 'exchange') return own('exchange')
    unknownMethods += 1
    return own('cash')
  }
  const customerLedger = (name: string | null) =>
    options.parties === 'each' && name ? use(ledgerName(name, names.customers), 'Sundry Debtors') : own('customers')
  const supplierLedger = (name: string | null) =>
    options.parties === 'each' && name ? use(ledgerName(name, names.suppliers), 'Sundry Creditors') : own('suppliers')

  let unbalanced = 0
  let noLines = 0
  /** Bills, credit notes or purchases saved without item lines cannot be split by tax rate. */
  const UNSPLIT_SALES = 'Sales (items not recorded)'
  const UNSPLIT_PURCHASES = 'Purchase (items not recorded)'
  /** Makes the voucher add up: small differences to round off, bigger ones too but counted. */
  const balance = (lines: Lines) => {
    const off = lines.sum()
    if (!off) return
    if (Math.abs(off) > SMALL_PAISE) unbalanced += 1
    lines.add(own('roundOff'), -off)
  }
  const push = (type: TallyVoucherType, day: string, number: string, remoteId: string, narration: string, lines: Lines) => {
    balance(lines)
    const entries = lines.entries()
    if (entries.length < 2) return
    vouchers.push({ type, day, number, remoteId: `pos-${remoteId}`.replace(/[^\w.-]/g, '-').slice(0, 100), narration: narration.slice(0, 250), entries })
  }

  // ---- sales ----
  const saleLines = (sale: TallySale, lines: Lines) => {
    const total = toPaise(sale.total)
    let left = total
    for (const part of sale.paid) {
      const amount = Math.min(Math.max(toPaise(part.amount), 0), left)
      lines.add(moneyLedger(part.method), amount)
      left -= amount
    }
    if (left > 0) lines.add(customerLedger(sale.customer), left)
    if (!sale.rates.length) {
      noLines += 1
      lines.add(use(UNSPLIT_SALES, 'Sales Accounts'), -(total - toPaise(sale.roundOff)))
    }
    for (const row of sale.rates) {
      lines.add(use(salesLedger(row.rate), 'Sales Accounts'), -toPaise(row.taxable))
      if (row.rate > 0 && sale.igst) {
        lines.add(use(igstLedger(row.rate), 'Duties & Taxes'), -toPaise(row.tax))
      } else if (row.rate > 0) {
        const [cgst, sgst] = halves(toPaise(row.tax))
        lines.add(use(taxLedger('Output', 'CGST', row.rate), 'Duties & Taxes'), -cgst)
        lines.add(use(taxLedger('Output', 'SGST', row.rate), 'Duties & Taxes'), -sgst)
      }
    }
    lines.add(own('roundOff'), -toPaise(sale.roundOff))
  }
  if (options.sales === 'bill') {
    for (const sale of data.sales) {
      const lines = new Lines()
      saleLines(sale, lines)
      push('Sales', sale.day, sale.number, `sale-${sale.number}`, `POS bill ${sale.number}${sale.customer ? `, ${sale.customer}` : ''}`, lines)
    }
  } else {
    const days = new Map<string, TallySale[]>()
    for (const sale of data.sales) days.set(sale.day, [...(days.get(sale.day) ?? []), sale])
    for (const [day, sales] of [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const lines = new Lines()
      for (const sale of sales) {
        // Each bill is balanced on its own first, so one odd bill cannot hide in the day's total.
        const one = new Lines()
        saleLines(sale, one)
        balance(one)
        for (const entry of one.entries()) lines.add(entry.ledger, entry.paise)
      }
      const first = sales[0].number
      const last = sales[sales.length - 1].number
      push('Sales', day, `POS-${day.replace(/-/g, '')}`, `sales-${day}`, `POS sales of the day: ${sales.length} ${sales.length === 1 ? 'bill' : 'bills'}, ${first}${sales.length > 1 ? ` to ${last}` : ''}`, lines)
    }
  }

  // ---- credit notes ----
  for (const note of data.returns) {
    const lines = new Lines()
    if (!note.rates.length) {
      noLines += 1
      lines.add(use(UNSPLIT_SALES, 'Sales Accounts'), toPaise(note.total) - toPaise(note.roundOff))
    }
    for (const row of note.rates) {
      lines.add(use(salesLedger(row.rate), 'Sales Accounts'), toPaise(row.taxable))
      if (row.rate > 0 && note.igst) {
        lines.add(use(igstLedger(row.rate), 'Duties & Taxes'), toPaise(row.tax))
      } else if (row.rate > 0) {
        const [cgst, sgst] = halves(toPaise(row.tax))
        lines.add(use(taxLedger('Output', 'CGST', row.rate), 'Duties & Taxes'), cgst)
        lines.add(use(taxLedger('Output', 'SGST', row.rate), 'Duties & Taxes'), sgst)
      }
    }
    lines.add(own('roundOff'), toPaise(note.roundOff))
    for (const part of note.refunded) lines.add(moneyLedger(part.method), -toPaise(part.amount))
    if (note.dueAdjusted > 0) lines.add(customerLedger(note.customer), -toPaise(note.dueAdjusted))
    if (note.exchange > 0) lines.add(own('exchange'), -toPaise(note.exchange))
    push('Credit Note', note.day, note.number, `return-${note.number}`, `POS credit note ${note.number}${note.customer ? `, ${note.customer}` : ''}`, lines)
  }

  // ---- purchases ----
  for (const purchase of data.purchases) {
    const lines = new Lines()
    if (!purchase.rates.length) {
      noLines += 1
      lines.add(use(UNSPLIT_PURCHASES, 'Purchase Accounts'), toPaise(purchase.total))
    }
    for (const row of purchase.rates) {
      lines.add(use(purchaseLedger(row.rate), 'Purchase Accounts'), toPaise(row.taxable))
      if (row.rate > 0) {
        const [cgst, sgst] = halves(toPaise(row.tax))
        lines.add(use(taxLedger('Input', 'CGST', row.rate), 'Duties & Taxes'), cgst)
        lines.add(use(taxLedger('Input', 'SGST', row.rate), 'Duties & Taxes'), sgst)
      }
    }
    lines.add(supplierLedger(purchase.supplier), -toPaise(purchase.total))
    push('Purchase', purchase.day, purchase.number, `purchase-${purchase.number}`, `POS purchase ${purchase.number}${purchase.supplier ? `, ${purchase.supplier}` : ''}`, lines)
  }

  // ---- money in from customers, money out to suppliers ----
  for (const receipt of data.receipts) {
    const lines = new Lines()
    const amount = toPaise(receipt.amount)
    lines.add(moneyLedger(receipt.method), amount)
    lines.add(customerLedger(receipt.party), -amount)
    push('Receipt', receipt.day, `POS-R${receipt.id}`, `receipt-${receipt.id}`, `Received from ${receipt.party ?? 'customer'}${receipt.note ? `: ${receipt.note}` : ''}`, lines)
  }
  for (const payment of data.payments) {
    const lines = new Lines()
    const amount = toPaise(payment.amount)
    lines.add(supplierLedger(payment.party), amount)
    lines.add(moneyLedger(payment.method), -amount)
    push('Payment', payment.day, `POS-P${payment.id}`, `payment-${payment.id}`, `Paid to ${payment.party ?? 'supplier'}${payment.note ? `: ${payment.note}` : ''}`, lines)
  }

  if (unknownMethods) warnings.push(`${unknownMethods} ${unknownMethods === 1 ? 'entry has' : 'entries have'} no payment method on record and ${unknownMethods === 1 ? 'is' : 'are'} written as ${names.cash}.`)
  if (noLines) warnings.push(`${noLines} ${noLines === 1 ? 'bill, credit note or purchase has' : 'bills, credit notes or purchases have'} no item lines on record, so ${noLines === 1 ? 'its' : 'their'} value cannot be split by tax rate. It is under “items not recorded” ledgers for the accountant to place.`)
  if (unbalanced) warnings.push(`${unbalanced} ${unbalanced === 1 ? 'voucher' : 'vouchers'} did not add up by more than ₹1; the difference is in ${names.roundOff}. Check ${unbalanced === 1 ? 'it' : 'them'} after importing.`)

  const counts: Record<TallyVoucherType, number> = { Sales: 0, 'Credit Note': 0, Purchase: 0, Receipt: 0, Payment: 0 }
  for (const voucher of vouchers) counts[voucher.type] += 1
  const sum = (rows: Array<{ total?: number; amount?: number }>) => fromPaise(rows.reduce((total, row) => total + toPaise(row.total ?? row.amount ?? 0), 0))
  return {
    vouchers,
    ledgers: [...ledgers.entries()].map(([name, group]) => ({ name, group })).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name)),
    warnings,
    counts,
    totals: { sales: sum(data.sales), returns: sum(data.returns), purchases: sum(data.purchases), receipts: sum(data.receipts), payments: sum(data.payments) },
  }
}

// ---- XML ----

/** Text safe inside XML: markup characters escaped, characters XML 1.0 forbids removed. */
export function xmlText(value: unknown): string {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

const amountText = (paise: number) => `${paise < 0 ? '-' : ''}${Math.floor(Math.abs(paise) / 100)}.${String(Math.abs(paise) % 100).padStart(2, '0')}`

function envelope(report: 'Vouchers' | 'All Masters', messages: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    ' <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    ' <BODY>',
    '  <IMPORTDATA>',
    `   <REQUESTDESC><REPORTNAME>${report}</REPORTNAME></REQUESTDESC>`,
    '   <REQUESTDATA>',
    ...messages,
    '   </REQUESTDATA>',
    '  </IMPORTDATA>',
    ' </BODY>',
    '</ENVELOPE>',
    '',
  ].join('\n')
}

/** The ledgers the vouchers use, to import first (Masters). */
export function tallyMastersXml(ledgers: TallyLedger[]): string {
  return envelope('All Masters', ledgers.map((ledger) => [
    '    <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `     <LEDGER NAME="${xmlText(ledger.name)}" ACTION="Create">`,
    `      <NAME.LIST><NAME>${xmlText(ledger.name)}</NAME></NAME.LIST>`,
    `      <PARENT>${xmlText(ledger.group)}</PARENT>`,
    '     </LEDGER>',
    '    </TALLYMESSAGE>',
  ].join('\n')))
}

/** The vouchers, to import second (Transactions / Vouchers). */
export function tallyVouchersXml(vouchers: TallyVoucher[]): string {
  return envelope('Vouchers', vouchers.map((voucher) => {
    // The party is the money or customer side: the first debit of a sale or payment, the first credit otherwise.
    const debitSide = voucher.type === 'Sales' || voucher.type === 'Payment'
    const party = voucher.entries.find((entry) => (debitSide ? entry.paise > 0 : entry.paise < 0))?.ledger ?? voucher.entries[0]?.ledger ?? ''
    // In Tally a debit is a negative amount marked "deemed positive".
    return [
      '    <TALLYMESSAGE xmlns:UDF="TallyUDF">',
      `     <VOUCHER REMOTEID="${xmlText(voucher.remoteId)}" VCHTYPE="${xmlText(voucher.type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
      `      <DATE>${voucher.day.replace(/-/g, '')}</DATE>`,
      `      <VOUCHERTYPENAME>${xmlText(voucher.type)}</VOUCHERTYPENAME>`,
      `      <VOUCHERNUMBER>${xmlText(voucher.number)}</VOUCHERNUMBER>`,
      `      <PARTYLEDGERNAME>${xmlText(party)}</PARTYLEDGERNAME>`,
      '      <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>',
      `      <NARRATION>${xmlText(voucher.narration)}</NARRATION>`,
      ...voucher.entries.map((entry) => [
        '      <ALLLEDGERENTRIES.LIST>',
        `       <LEDGERNAME>${xmlText(entry.ledger)}</LEDGERNAME>`,
        `       <ISDEEMEDPOSITIVE>${entry.paise > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`,
        `       <AMOUNT>${amountText(-entry.paise)}</AMOUNT>`,
        '      </ALLLEDGERENTRIES.LIST>',
      ].join('\n')),
      '     </VOUCHER>',
      '    </TALLYMESSAGE>',
    ].join('\n')
  }))
}
