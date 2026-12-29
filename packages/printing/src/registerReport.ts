/*
 * X report (day still open: figures so far) and Z report (day closed: final
 * figures with the counted cash), and the slip for one cash in / out, printed
 * on the receipt printer. Taken from the old app's src/main/registerReport.ts,
 * without the delivery lines and the counter name. English only, as before.
 */
import { paymentCheck } from '@shop/core/cashRegister'
import { durationText } from '@shop/core/cashierSpeed'
import type { PrintBlock, PrintDocument } from './layout'
import { normalizePaperWidth, type PaperWidth } from './paper'

const METHOD_LABELS: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', exchange: 'Exchange credit', voucher: 'Gift voucher' }

/** One cash in / out of the drawer. */
export interface RegisterMovement {
  kind: 'in' | 'out'
  amount: number
  reason: string
  createdBy?: string | null
  /** ISO time. */
  createdAt: string
  /** A wrong entry cancelled by a Manager: left out of the report, printed "CANCELLED" on its slip. */
  cancelledAt?: string | null
  /** A short number for the slip ("No."), if the app keeps one. */
  slipNumber?: string | number | null
}

/**
 * The figures of one cash register day, in rupees. The same shape as
 * @shop/core/types CashRegisterSummary (ids and delivery figures are not
 * needed), so the app can pass its summary as it is.
 */
export interface RegisterReportData {
  session: {
    /** 'closed' makes it a Z report; 'open' an X report. */
    status: 'open' | 'closed'
    /** ISO times. */
    openedAt: string
    openedBy?: string | null
    openingCash: number
    closedAt?: string | null
    closedBy?: string | null
    notes?: string | null
    /** The Manager or Admin who let a Cashier close the day with a large difference. */
    differenceApprovedBy?: string | null
    /** Cash left in the drawer for the next day, and where the rest went. */
    floatLeft?: number | null
    restTo?: 'safe' | 'owner' | null
    /** UPI app and card machine totals typed at close. */
    upiReported?: number | null
    cardReported?: number | null
  }
  /** When the figures were taken (ISO time); printed as "Printed" on an X report. */
  to: string
  invoiceCount: number
  totalSales: number
  /** Amount received per method ('cash', 'upi', 'card'...). */
  salesByMethod: Record<string, number>
  /** Sales left unpaid (customer credit). */
  creditSales: number
  /** Customer due collected in cash. */
  dueCollectedCash: number
  /** Dues collected by other methods, per method. */
  collectedByMethod?: Record<string, number>
  /** Cash moved from the drawer to the safe. */
  safeDrops?: number
  /** The same hours a week earlier, to compare. */
  lastWeek?: { totalSales: number } | null
  returnsCount: number
  returnsTotal: number
  cashRefunds: number
  /** Suppliers paid in cash from the drawer. */
  supplierPaymentsCash?: number
  /** Gift vouchers sold for cash. */
  voucherSalesCash?: number
  cashIn: number
  cashOut: number
  /** Items taken off bills after scanning. */
  voidsCount?: number
  voidsValue?: number
  voidsByCashier?: Array<{ cashier: string; count: number; value: number }>
  cashierSpeed?: Array<{ cashier: string; bills: number; medianSeconds: number | null }>
  movements: RegisterMovement[]
  /** Spot checks and hand-overs during the day. */
  counts?: Array<{ kind: 'spot' | 'handover'; difference: number; holder?: string | null; nextHolder?: string | null; createdAt: string }>
  /** Times the drawer was opened without a sale (only the number is printed). */
  drawerOpens?: unknown[]
  expectedCash: number
  countedCash?: number | null
  /** counted − expected (negative = short). */
  difference?: number | null
}

export interface RegisterReportOptions {
  /** Leave out the drawer figures (a cashier printing the X report while the day is open). Ignored once the day is closed. */
  hideDrawer?: boolean
  paperWidth?: PaperWidth
}

const money = (value: number) => (Number(value) || 0).toFixed(2)
const two = (value: number) => String(value).padStart(2, '0')

/** "01:30 pm" in the phone's time zone. */
function clock(date: Date): string {
  const hour = date.getHours()
  return `${two(hour % 12 || 12)}:${two(date.getMinutes())} ${hour < 12 ? 'am' : 'pm'}`
}

const time = (iso: string): string => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : clock(date)
}

/** "01/12/2026, 01:30 pm" in the phone's time zone; "-" when there is none. */
export function formatWhen(iso: string | null | undefined): string {
  const date = iso ? new Date(iso) : null
  if (!date || Number.isNaN(date.getTime())) return '-'
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}, ${clock(date)}`
}

/** "+12%" / "-5%" against last week; empty when last week had no sales. */
export function changeText(now: number, before: number): string {
  if (!(before > 0)) return ''
  const percent = Math.round(((now - before) / before) * 100)
  return `${percent > 0 ? '+' : ''}${percent}%`
}

export function registerReportKind(summary: Pick<RegisterReportData, 'session'>): 'X' | 'Z' {
  return summary.session.status === 'closed' ? 'Z' : 'X'
}

type Row = [string, string, boolean?] | null

/** The report's rows: [label, amount, bold?]; null = a separator line. */
export function registerReportRows(summary: RegisterReportData, options: RegisterReportOptions = {}): Row[] {
  const methodRows = Object.entries(summary.salesByMethod)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([method, amount]) => [`  ${METHOD_LABELS[method] ?? method}`, money(amount)] as [string, string])
  const result: Row[] = [
    ['Invoices', String(summary.invoiceCount)],
    ['Total sales', money(summary.totalSales), true],
    ...(summary.lastWeek ? [['  Same time last week', `${money(summary.lastWeek.totalSales)} ${changeText(summary.totalSales, summary.lastWeek.totalSales)}`.trim()] as [string, string]] : []),
    ['Received by method', ''],
    ...methodRows,
    ['On credit (due)', money(summary.creditSales)],
    ...Object.entries(summary.collectedByMethod ?? {}).sort(([a], [b]) => a.localeCompare(b))
      .map(([method, amount]) => [`Dues collected (${METHOD_LABELS[method] ?? method})`, money(amount)] as [string, string]),
    ['Returns', `${summary.returnsCount} / ${money(summary.returnsTotal)}`],
    ...(summary.voidsCount ? [['Items removed', `${summary.voidsCount} / ${money(summary.voidsValue ?? 0)}`] as [string, string]] : []),
    ...(summary.voidsByCashier ?? []).filter((row) => row.count > 0).map((row) => [`  ${row.cashier}`, `${row.count} / ${money(row.value)}`] as [string, string]),
    ...(summary.cashierSpeed?.length ? [['Cashier speed (bills / time per bill)', ''] as [string, string]] : []),
    ...(summary.cashierSpeed ?? []).map((row) => [`  ${row.cashier}`, `${row.bills} / ${durationText(row.medianSeconds)}`] as [string, string]),
  ]
  // Blind count: a cashier's X report leaves out the drawer sum, so the count at close is not made "to match".
  if (options.hideDrawer && summary.session.status === 'open') return [...result, null, ['Expected in drawer', 'counted at close']]
  result.push(
    null,
    ['Opening cash', money(summary.session.openingCash)],
    ['+ Cash sales', money(summary.salesByMethod.cash ?? 0)],
    ['+ Due collected (cash)', money(summary.dueCollectedCash)],
    // Every line, even at 0, so the sum can be checked by eye.
    ['+ Vouchers sold (cash)', money(summary.voucherSalesCash ?? 0)],
    ['- Cash refunds', money(summary.cashRefunds)],
    ['- Paid to suppliers', money(summary.supplierPaymentsCash ?? 0)],
    ['+ Cash in', money(summary.cashIn)],
    ['- Cash out', money(summary.cashOut)],
    ['- Moved to safe', money(summary.safeDrops ?? 0)],
    ['Expected in drawer', money(summary.expectedCash), true],
  )
  if (summary.countedCash !== null && summary.countedCash !== undefined) {
    const difference = summary.difference ?? 0
    result.push(['Counted', money(summary.countedCash), true])
    result.push([difference < 0 ? 'SHORT' : difference > 0 ? 'EXCESS' : 'Difference', money(Math.abs(difference)), true])
    const session = summary.session
    if (session.floatLeft !== null && session.floatLeft !== undefined) {
      result.push(['Left in drawer for next day', money(session.floatLeft)])
      const rest = Math.round((summary.countedCash - session.floatLeft) * 100) / 100
      if (rest > 0) result.push([session.restTo === 'owner' ? 'Taken by owner' : 'Put in the safe', money(rest)])
    }
  }
  for (const row of paymentCheck(summary, { upi: summary.session.upiReported, card: summary.session.cardReported })) {
    if (row.reported === null) continue
    const label = row.method === 'upi' ? 'UPI app' : 'Card machine'
    result.push(null, [`${label} total`, money(row.reported)], ['  App recorded', money(row.system)])
    if (row.difference) result.push([`  ${label} ${row.difference < 0 ? 'less' : 'more'} by`, money(Math.abs(row.difference)), true])
  }
  for (const count of summary.counts ?? []) {
    const label = count.kind === 'handover' ? `Hand-over ${count.holder ?? ''} > ${count.nextHolder ?? ''}` : `Spot check ${time(count.createdAt)}`
    result.push([label.trim(), `${count.difference < 0 ? 'short ' : count.difference > 0 ? 'over ' : ''}${money(Math.abs(count.difference))}`])
  }
  if (summary.drawerOpens?.length) result.push(['Drawer opened, no sale', String(summary.drawerOpens.length)])
  return result
}

/** Cash in / out lines for the report: cancelled ones are left out (they are not in the sums). */
const liveMovements = (summary: RegisterReportData) => summary.movements.filter((movement) => !movement.cancelledAt)

/** A label on the left (kept with its leading spaces) and a value on the right. */
const pair = (left: string, value: string, bold = false): PrintBlock => {
  const indent = left.length - left.trimStart().length
  return { kind: 'row', bold, cells: [...(indent ? [{ text: '', width: indent }] : []), { text: left.trim() }, { text: value, width: 'auto', align: 'right' }] }
}

/** The X or Z report as a document for the receipt printer. */
export function buildRegisterReport(summary: RegisterReportData, storeName: string, options: RegisterReportOptions = {}): PrintDocument {
  const kind = registerReportKind(summary)
  const blocks: PrintBlock[] = [
    { kind: 'text', text: storeName, align: 'center', bold: true, size: 'tall' },
    { kind: 'text', text: `${kind} REPORT${kind === 'Z' ? ' (DAY CLOSE)' : ' (NOT CLOSED)'}`, align: 'center', bold: true },
    { kind: 'rule' },
    pair('Opened', formatWhen(summary.session.openedAt)),
    ...(summary.session.openedBy ? [pair('by', summary.session.openedBy)] : []),
    pair(kind === 'Z' ? 'Closed' : 'Printed', formatWhen(kind === 'Z' ? summary.session.closedAt : summary.to)),
    ...(kind === 'Z' && summary.session.closedBy ? [pair('by', summary.session.closedBy)] : []),
    { kind: 'rule' },
  ]
  for (const row of registerReportRows(summary, options)) blocks.push(row === null ? { kind: 'rule' } : pair(row[0], row[1], Boolean(row[2])))
  if (liveMovements(summary).length) {
    blocks.push({ kind: 'rule' }, { kind: 'text', text: 'Cash in / out', bold: true })
    for (const movement of liveMovements(summary)) blocks.push(pair(`${movement.kind === 'in' ? '+' : '-'} ${movement.reason}`, money(movement.amount)))
  }
  if (summary.session.notes || summary.session.differenceApprovedBy) blocks.push({ kind: 'rule' })
  if (summary.session.notes) blocks.push({ kind: 'text', text: `Note: ${summary.session.notes}` })
  if (summary.session.differenceApprovedBy) blocks.push({ kind: 'text', text: `Difference approved by ${summary.session.differenceApprovedBy}` })
  blocks.push({ kind: 'cut' })
  return { paperWidth: normalizePaperWidth(options.paperWidth), blocks }
}

/** A slip for one cash in / out, with lines to sign, for the petty cash file. */
export function buildCashSlip(movement: RegisterMovement, storeName: string, paperWidth: PaperWidth = 80): PrintDocument {
  const sign = (text: string): PrintBlock[] => [{ kind: 'feed', lines: 2 }, { kind: 'text', text: '_'.repeat(32) }, { kind: 'text', text }]
  const blocks: PrintBlock[] = [
    { kind: 'text', text: storeName, align: 'center', bold: true, size: 'tall' },
    { kind: 'text', text: movement.kind === 'out' ? 'CASH PAID OUT' : 'CASH RECEIVED', align: 'center', bold: true },
    ...(movement.cancelledAt ? [{ kind: 'text', text: 'CANCELLED', align: 'center', bold: true } as PrintBlock] : []),
    { kind: 'rule' },
    ...(movement.slipNumber !== null && movement.slipNumber !== undefined && movement.slipNumber !== '' ? [pair('No.', String(movement.slipNumber))] : []),
    pair('Date', formatWhen(movement.createdAt)),
    pair('By', movement.createdBy || '-'),
    { kind: 'rule' },
    { kind: 'text', text: `Rs ${money(movement.amount)}`, align: 'center', bold: true, size: 'double' },
    { kind: 'text', text: `For: ${movement.reason}` },
    ...sign(movement.kind === 'out' ? 'Received by (name & sign)' : 'Given by (name & sign)'),
    ...sign('Cashier (sign)'),
    { kind: 'cut' },
  ]
  return { paperWidth: normalizePaperWidth(paperWidth), blocks }
}

/**
 * The day's report as a message for the owner, for the share sheet (WhatsApp
 * shows *text* in bold). Short: sales, how they were paid, the drawer count
 * and anything to check.
 */
export function buildRegisterShareText(summary: RegisterReportData, storeName: string): string {
  const kind = registerReportKind(summary)
  const rupees = (value: number) => `₹${(Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const day = new Date(summary.session.openedAt).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  const lines: string[] = [
    `*${storeName}*`,
    kind === 'Z' ? `*Day closed* · ${day}` : `*Day so far (not closed)* · ${day}`,
    `${formatWhen(summary.session.openedAt)} → ${formatWhen(kind === 'Z' ? summary.session.closedAt : summary.to)}`,
    '',
    `Bills: ${summary.invoiceCount}`,
    `*Total sales: ${rupees(summary.totalSales)}*`,
  ]
  if (summary.lastWeek) {
    const change = changeText(summary.totalSales, summary.lastWeek.totalSales)
    lines.push(`Last week same time: ${rupees(summary.lastWeek.totalSales)}${change ? ` (${change})` : ''}`)
  }
  for (const [method, amount] of Object.entries(summary.salesByMethod).sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`  ${METHOD_LABELS[method] ?? method}: ${rupees(amount)}`)
  }
  if (summary.creditSales) lines.push(`  On credit: ${rupees(summary.creditSales)}`)
  const collected = (summary.dueCollectedCash ?? 0) + Object.values(summary.collectedByMethod ?? {}).reduce((total, amount) => total + amount, 0)
  if (collected) lines.push(`Dues collected: ${rupees(collected)}`)
  if (summary.returnsCount) lines.push(`Returns: ${summary.returnsCount} · ${rupees(summary.returnsTotal)}`)
  if (summary.voidsCount) lines.push(`Items removed: ${summary.voidsCount} · ${rupees(summary.voidsValue ?? 0)}`)
  if (summary.cashOut) lines.push(`Cash paid out: ${rupees(summary.cashOut)}`)
  if (summary.safeDrops) lines.push(`Moved to safe: ${rupees(summary.safeDrops)}`)
  lines.push('', `Expected in drawer: ${rupees(summary.expectedCash)}`)
  if (summary.countedCash !== null && summary.countedCash !== undefined) {
    const difference = summary.difference ?? 0
    lines.push(`Counted: ${rupees(summary.countedCash)}`)
    lines.push(Math.abs(difference) < 0.005 ? '*Drawer matches*' : `*${difference < 0 ? 'SHORT' : 'EXCESS'} ${rupees(Math.abs(difference))}*`)
  }
  for (const row of paymentCheck(summary, { upi: summary.session.upiReported, card: summary.session.cardReported })) {
    if (row.reported === null) continue
    const label = row.method === 'upi' ? 'UPI app' : 'Card machine'
    lines.push(row.difference ? `*${label} ${row.difference < 0 ? 'less' : 'more'} than recorded by ${rupees(Math.abs(row.difference))}*` : `${label} matches`)
  }
  const handoverShort = (summary.counts ?? []).filter((count) => count.kind === 'handover' && count.difference < -0.004)
  for (const count of handoverShort) lines.push(`Hand-over ${count.holder ?? ''} → ${count.nextHolder ?? ''}: short ${rupees(-count.difference)}`)
  if (summary.drawerOpens?.length) lines.push(`Drawer opened without a sale: ${summary.drawerOpens.length} times`)
  const cancelled = summary.movements.filter((movement) => movement.cancelledAt).length
  if (cancelled) lines.push(`Cash entries cancelled: ${cancelled}`)
  if (summary.session.floatLeft !== null && summary.session.floatLeft !== undefined) lines.push(`Left for tomorrow: ${rupees(summary.session.floatLeft)}`)
  if (summary.session.notes) lines.push(`Note: ${summary.session.notes}`)
  if (summary.session.differenceApprovedBy) lines.push(`Approved by ${summary.session.differenceApprovedBy}`)
  if (kind === 'Z' && summary.session.closedBy) lines.push(`Closed by ${summary.session.closedBy}`)
  return lines.join('\n')
}
