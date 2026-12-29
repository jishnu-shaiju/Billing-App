import { describe, expect, it } from 'vitest'
import { buildCashSlip, buildRegisterReport, buildRegisterShareText, changeText, formatWhen, registerReportKind, registerReportRows, type RegisterReportData } from '../src/registerReport'
import { documentToText, layoutDocument } from '../src/layout'
import { encodeDocument } from '../src/encode'

const at = (hour: number, minute = 0) => new Date(2026, 11, 1, hour, minute).toISOString()

const open: RegisterReportData = {
  session: { openedAt: at(8), openedBy: 'Asha', openingCash: 500, status: 'open' },
  to: at(12),
  invoiceCount: 2,
  totalSales: 290,
  salesByMethod: { cash: 145, upi: 100 },
  creditSales: 45,
  dueCollectedCash: 20,
  returnsCount: 1,
  returnsTotal: 20,
  cashRefunds: 20,
  cashIn: 100,
  cashOut: 50,
  movements: [{ kind: 'out', amount: 50, reason: 'Tea', createdAt: at(11, 45) }, { kind: 'in', amount: 10, reason: 'Wrong entry', createdAt: at(11, 50), cancelledAt: at(11, 55) }],
  expectedCash: 695,
}
const closed: RegisterReportData = {
  ...open,
  session: { ...open.session, status: 'closed', closedAt: at(20), closedBy: 'Ravi' },
  countedCash: 650,
  difference: -45,
}
const text = (summary: RegisterReportData, options = {}) => documentToText(buildRegisterReport(summary, 'KRISHNA STORE', options))

describe('X / Z register report', () => {
  it('is an X report while the day is open and a Z report once closed', () => {
    expect(registerReportKind(open)).toBe('X')
    expect(registerReportKind(closed)).toBe('Z')
  })

  it('times are printed dd/mm/yyyy, hh:mm am/pm in plain ASCII', () => {
    expect(formatWhen(at(8))).toBe('01/12/2026, 08:00 am')
    expect(formatWhen(at(20, 5))).toBe('01/12/2026, 08:05 pm')
    expect(formatWhen(at(0, 30))).toBe('01/12/2026, 12:30 am')
    expect(formatWhen(at(12))).toBe('01/12/2026, 12:00 pm')
    expect(formatWhen(null)).toBe('-')
    expect(formatWhen('nonsense')).toBe('-')
  })

  it('X report: header, who opened, the drawer figures, cash in / out; no count', () => {
    const lines = text(open)
    expect(lines.slice(0, 7).map((line) => line.trim())).toEqual([
      'KRISHNA STORE', 'X REPORT (NOT CLOSED)', '-'.repeat(48),
      `Opened${' '.repeat(22)}01/12/2026, 08:00 am`, `by${' '.repeat(42)}Asha`, `Printed${' '.repeat(21)}01/12/2026, 12:00 pm`, '-'.repeat(48),
    ])
    const all = lines.join('\n')
    expect(all).toMatch(/^Invoices\s+2$/m)
    expect(all).toMatch(/^Total sales\s+290\.00$/m)
    expect(all).toMatch(/^ {2}Cash\s+145\.00\n {2}UPI\s+100\.00$/m)
    expect(all).toMatch(/^On credit \(due\)\s+45\.00$/m)
    expect(all).toMatch(/^Returns\s+1 \/ 20\.00$/m)
    expect(all).toMatch(/^Expected in drawer\s+695\.00$/m)
    expect(all).toMatch(/^Cash in \/ out\n- Tea\s+50\.00$/m)
    expect(all).not.toContain('Counted')
    // A cancelled entry is not in the sums, so it is not listed.
    expect(all).not.toContain('Wrong entry')
  })

  it('Z report: closed time and who, the count and the shortage in bold', () => {
    const doc = buildRegisterReport(closed, 'KRISHNA STORE')
    const all = documentToText(doc).join('\n')
    expect(all).toContain('Z REPORT (DAY CLOSE)')
    expect(all).toMatch(/^Closed\s+01\/12\/2026, 08:00 pm\nby\s+Ravi$/m)
    expect(all).toMatch(/^Counted\s+650\.00\nSHORT\s+45\.00$/m)
    expect(layoutDocument(doc)).toContainEqual({ kind: 'text', text: `SHORT${' '.repeat(38)}45.00`, align: 'left', bold: true, size: 'normal' })
    expect(text({ ...closed, countedCash: 700, difference: 5 }).join('\n')).toMatch(/^EXCESS\s+5\.00$/m)
    expect(text({ ...closed, countedCash: 695, difference: 0 }).join('\n')).toMatch(/^Difference\s+0\.00$/m)
  })

  it('lists dues collected by other methods; nothing about delivery', () => {
    const all = text({ ...open, collectedByMethod: { upi: 40 } }).join('\n')
    expect(all).toMatch(/^Dues collected \(UPI\)\s+40\.00$/m)
    expect(all).not.toMatch(/[Dd]elivery/)
    expect(all).not.toContain('Counter')
  })

  it('blind count: a cashier\'s X report leaves out the drawer sum; a Z report never does', () => {
    const all = text(open, { hideDrawer: true }).join('\n')
    expect(all).not.toContain('695.00')
    expect(all).not.toContain('Opening cash')
    expect(all).toMatch(/^Expected in drawer\s+counted at close$/m)
    expect(text(closed, { hideDrawer: true }).join('\n')).toMatch(/^Expected in drawer\s+695\.00$/m)
  })

  it('lists every drawer line even at 0, so the sum can be checked by eye', () => {
    const labels = registerReportRows(open).filter((row) => row !== null).map((row) => row![0])
    expect(labels.slice(labels.indexOf('Opening cash'))).toEqual(['Opening cash', '+ Cash sales', '+ Due collected (cash)', '+ Vouchers sold (cash)', '- Cash refunds', '- Paid to suppliers', '+ Cash in', '- Cash out', '- Moved to safe', 'Expected in drawer'])
    expect(text(open).join('\n')).toMatch(/^- Paid to suppliers\s+0\.00$/m)
  })

  it('safe drops and last week', () => {
    const all = text({ ...open, safeDrops: 300, lastWeek: { totalSales: 250 } }).join('\n')
    expect(all).toMatch(/^- Moved to safe\s+300\.00$/m)
    expect(all).toMatch(/^ {2}Same time last week\s+250\.00 \+16%$/m)
    expect(changeText(290, 0)).toBe('')
    expect(changeText(200, 250)).toBe('-20%')
  })

  it('what was left for tomorrow, UPI and card checks, hand-overs, drawer opens, removed items, speed', () => {
    const all = text({
      ...closed,
      session: { ...closed.session, floatLeft: 500, restTo: 'owner', upiReported: 90, cardReported: 0 },
      counts: [{ kind: 'handover', difference: -10, holder: 'Asha', nextHolder: 'Ravi', createdAt: at(14) }, { kind: 'spot', difference: 0, createdAt: at(16, 30) }],
      drawerOpens: [{}, {}],
      voidsCount: 3, voidsValue: 120, voidsByCashier: [{ cashier: 'Asha', count: 3, value: 120 }],
      cashierSpeed: [{ cashier: 'Asha', bills: 2, medianSeconds: 95 }, { cashier: 'Ravi', bills: 1, medianSeconds: null }],
    }).join('\n')
    expect(all).toMatch(/^Left in drawer for next day\s+500\.00\nTaken by owner\s+150\.00$/m)
    expect(all).toMatch(/^UPI app total\s+90\.00\n {2}App recorded\s+100\.00\n {2}UPI app less by\s+10\.00$/m)
    expect(all).toMatch(/^Card machine total\s+0\.00\n {2}App recorded\s+0\.00$/m)
    expect(all).toMatch(/^Hand-over Asha > Ravi\s+short 10\.00$/m)
    expect(all).toMatch(/^Spot check 04:30 pm\s+0\.00$/m)
    expect(all).toMatch(/^Drawer opened, no sale\s+2$/m)
    expect(all).toMatch(/^Items removed\s+3 \/ 120\.00\n {2}Asha\s+3 \/ 120\.00$/m)
    expect(all).toMatch(/^ {2}Asha\s+2 \/ 1m 35s\n {2}Ravi\s+1 \/ -$/m)
  })

  it('prints the note and who approved a large difference', () => {
    const z = { ...closed, session: { ...closed.session, notes: 'Gave ₹45 change twice to the same customer by mistake', differenceApprovedBy: 'Meena' } }
    const lines = text(z)
    expect(lines).toContain('Note: Gave Rs.45 change twice to the same')
    expect(lines).toContain('Difference approved by Meena')
  })

  it('fits the printer width on 80 mm and 58 mm, as printer text, and ends with a cut', async () => {
    const full: RegisterReportData = {
      ...closed,
      session: { ...closed.session, notes: 'A long note '.repeat(12), differenceApprovedBy: 'Meena', floatLeft: 500, upiReported: 90 },
      lastWeek: { totalSales: 250 },
      cashierSpeed: [{ cashier: 'A cashier with a very long name indeed', bills: 2, medianSeconds: 95 }],
      movements: [{ kind: 'out', amount: 50, reason: 'A very long reason for taking cash out of the drawer today', createdAt: at(11) }],
    }
    for (const [paperWidth, columns] of [[80, 48], [58, 32]] as const) {
      const doc = buildRegisterReport(full, 'KRISHNA STORE', { paperWidth })
      const items = layoutDocument(doc)
      expect(items.every((item) => item.kind !== 'raster')).toBe(true)
      for (const item of items) if (item.kind === 'text') expect(item.text.length).toBeLessThanOrEqual(columns)
      expect(items[items.length - 1]).toEqual({ kind: 'cut' })
      const { bytes, layout } = await encodeDocument(doc)
      expect(layout).toBe('text')
      expect([...bytes.subarray(-6)]).toEqual([0x1b, 0x64, 4, 0x1d, 0x56, 0x00])
    }
  })

  it('message for the owner: sales, payments, the count and anything to check', () => {
    const z = { ...closed, session: { ...closed.session, notes: 'Gave change twice', differenceApprovedBy: 'Meena' }, safeDrops: 300, lastWeek: { totalSales: 250 } }
    const message = buildRegisterShareText(z, 'KRISHNA STORE')
    expect(message.split('\n')[0]).toBe('*KRISHNA STORE*')
    expect(message).toContain('*Day closed*')
    expect(message).toContain('*Total sales: ₹290.00*')
    expect(message).toContain('Last week same time: ₹250.00 (+16%)')
    expect(message).toContain('  UPI: ₹100.00')
    expect(message).toContain('Dues collected: ₹20.00')
    expect(message).toContain('Moved to safe: ₹300.00')
    expect(message).toContain('*SHORT ₹45.00*')
    expect(message).toContain('Cash entries cancelled: 1')
    expect(message).toContain('Approved by Meena')
    expect(message).toContain('Closed by Ravi')
    expect(buildRegisterShareText(open, 'KRISHNA STORE')).toContain('*Day so far (not closed)*')
    expect(message).not.toMatch(/[Dd]elivery/)
  })
})

describe('cash in / out slip', () => {
  const movement = { kind: 'out' as const, amount: 50, reason: 'Tea and snacks for the staff meeting this evening', createdBy: 'Asha', createdAt: at(11, 45), slipNumber: 7 }

  it('has the title, number, date, who, the amount large, the reason and two lines to sign', () => {
    const doc = buildCashSlip(movement, 'KRISHNA STORE')
    const lines = documentToText(doc).map((line) => line.trimEnd())
    expect(lines.map((line) => line.trim()).slice(0, 3)).toEqual(['KRISHNA STORE', 'CASH PAID OUT', '-'.repeat(48)])
    expect(lines).toContain(`No.${' '.repeat(44)}7`)
    expect(lines).toContain(`Date${' '.repeat(24)}01/12/2026, 11:45 am`)
    expect(lines).toContain(`By${' '.repeat(42)}Asha`)
    expect(layoutDocument(doc)).toContainEqual({ kind: 'text', text: 'Rs 50.00', align: 'center', bold: true, size: 'double' })
    expect(lines).toContain('For: Tea and snacks for the staff meeting this')
    expect(lines.filter((line) => line === '_'.repeat(32))).toHaveLength(2)
    expect(lines).toContain('Received by (name & sign)')
    expect(lines).toContain('Cashier (sign)')
    expect(doc.blocks[doc.blocks.length - 1]).toEqual({ kind: 'cut' })
  })

  it('cash received, cancelled, without a number, on 58 mm', () => {
    const doc = buildCashSlip({ kind: 'in', amount: 100, reason: 'Change from bank', createdAt: at(9), cancelledAt: at(10) }, 'KRISHNA STORE', 58)
    const lines = documentToText(doc)
    expect(lines.every((line) => line.length <= 32)).toBe(true)
    const trimmed = lines.map((line) => line.trim())
    expect(trimmed).toContain('CASH RECEIVED')
    expect(trimmed).toContain('CANCELLED')
    expect(trimmed).toContain('Given by (name & sign)')
    expect(trimmed.some((line) => line.startsWith('No.'))).toBe(false)
    expect(lines).toContain(`By${' '.repeat(29)}-`)
  })
})
