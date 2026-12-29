import type { SalaryLine } from './pay'
import type { AttendanceRegister, RosterCell, RosterWeek } from './time'

/*
 * Pages and messages for staff: the week's roster, the month's attendance
 * register and a payslip. Each comes as plain text (for the Share button)
 * and as a page to print or save as PDF. They are in English, like the
 * accountant's files. Every value from the shop goes through escapeHtml.
 */

export interface StaffSheetShop { name: string; phone?: string | null; address?: string | null }

const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const money = (value: number): string => `₹${(Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const noon = (day: string) => new Date(`${day}T12:00:00`)
const dayName = (day: string): string => noon(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const monthName = (month: string): string => {
  const date = noon(`${month}-01`)
  return Number.isNaN(date.getTime()) ? month : date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}
const METHOD: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer' }
const JOB: Record<string, string> = { cashier: 'Cashier', packer: 'Packer', delivery: 'Delivery', helper: 'Helper', manager: 'Manager', other: 'Staff' }

const page = (title: string, body: string, size: string): string => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  @page { size: ${size}; margin: 10mm; }
  body { margin: 0; font-family: Arial, "Noto Sans Malayalam", "Noto Sans", sans-serif; color: #111; background: #fff; font-size: 10.5pt; }
  header { display: flex; justify-content: space-between; gap: 20px; border-bottom: 2px solid #111; padding-bottom: 8px; }
  h1 { margin: 0; font-size: 17pt; }
  h2 { margin: 0; font-size: 13pt; text-align: right; }
  header p { margin: 2px 0; color: #444; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { text-align: left; font-size: 9pt; color: #555; border-bottom: 1px solid #999; padding: 4px; }
  td { padding: 4px; border-bottom: 0.5px solid #ddd; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; }
  tr.total td { font-weight: 700; border-top: 1.5px solid #111; border-bottom: 0; font-size: 12pt; }
  .who { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 24px; margin: 12px 0 4px; }
  .who b { display: inline-block; min-width: 92px; color: #555; font-weight: 400; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 0 24px; }
  .draft { margin: 10px 0 0; padding: 6px 10px; border: 1.5px dashed #a15c00; color: #a15c00; font-weight: 700; }
  .sign { display: flex; justify-content: space-between; margin-top: 46px; color: #444; }
  .sign span { border-top: 1px solid #555; padding-top: 4px; min-width: 180px; text-align: center; }
  .note { margin-top: 12px; color: #555; font-size: 9pt; }
  .grid th, .grid td { border: 0.5px solid #999; text-align: center; }
  .grid th.name, .grid td.name { text-align: left; }
  .reg { font-size: 7.5pt; table-layout: fixed; }
  .reg th, .reg td { padding: 2px 1px; }
  .reg th.name, .reg td.name { width: 34mm; padding-left: 3px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .reg td.sum, .reg th.sum { width: 9mm; font-weight: 700; }
  .hol { background: #eee; }
  .A { font-weight: 700; }
</style></head><body>${body}</body></html>`

const shopHead = (shop: StaffSheetShop, title: string, sub: string): string => `<header><div><h1>${escapeHtml(shop.name)}</h1>
  ${shop.address ? `<p>${escapeHtml(shop.address)}</p>` : ''}${shop.phone ? `<p>Phone: ${escapeHtml(shop.phone)}</p>` : ''}</div><div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(sub)}</p></div></header>`

// ---------- Roster ----------

function cellText(week: RosterWeek, cell: RosterCell, withTimes: boolean): string {
  if (cell.state === 'none') return '—'
  if (cell.state === 'off') return 'Off'
  if (cell.state === 'leave') return 'Leave'
  const shift = week.shifts.find((entry) => entry.id === cell.shiftId)
  return shift ? (withTimes ? `${shift.name} ${shift.start}–${shift.end}` : shift.name) : '—'
}

/** The week as a message: everyone, or one person's own days. Null when that person is not on this roster. */
export function rosterText(week: RosterWeek, shopName: string, employeeId?: string | null): string | null {
  const lines = [`*${shopName}: duty roster*`, `Week from ${dayName(week.days[0])}`, '']
  if (employeeId) {
    const row = week.rows.find((entry) => entry.employeeId === employeeId)
    if (!row) return null
    lines.push(`${row.name}, your duty this week:`)
    week.days.forEach((date, index) => lines.push(`${dayName(date)}: ${week.holidays[date] ? `Holiday (${week.holidays[date]})` : cellText(week, row.cells[index], true)}`))
  } else {
    week.days.forEach((date, index) => {
      lines.push(`*${dayName(date)}*${week.holidays[date] ? ` (holiday: ${week.holidays[date]})` : ''}`)
      for (const shift of week.shifts) {
        const names = week.rows.filter((row) => row.cells[index].state === 'shift' && row.cells[index].shiftId === shift.id).map((row) => row.name)
        if (names.length) lines.push(`${shift.name} (${shift.start}–${shift.end}): ${names.join(', ')}`)
      }
      const away = week.rows.filter((row) => row.cells[index].state === 'off' || row.cells[index].state === 'leave').map((row) => row.name)
      if (away.length) lines.push(`Off: ${away.join(', ')}`)
      lines.push('')
    })
  }
  return lines.join('\n').trim()
}

export function rosterHtml(week: RosterWeek, shop: StaffSheetShop): string {
  const head = week.days.map((date) => `<th${week.holidays[date] ? ' class="hol"' : ''}>${escapeHtml(dayName(date))}${week.holidays[date] ? `<br>${escapeHtml(week.holidays[date])}` : ''}</th>`).join('')
  const rows = week.rows.map((row) => `<tr><td class="name">${escapeHtml(row.name)}</td>${
    row.cells.map((cell, index) => `<td${week.holidays[week.days[index]] ? ' class="hol"' : ''}>${escapeHtml(cellText(week, cell, false))}</td>`).join('')
  }</tr>`).join('')
  const shifts = week.shifts.filter((shift) => shift.active).map((shift) => `${escapeHtml(shift.name)} ${escapeHtml(shift.start)}–${escapeHtml(shift.end)}`).join(' · ')
  const body = `${shopHead(shop, 'Duty roster', `Week from ${dayName(week.days[0])}`)}
  <table class="grid"><thead><tr><th class="name">Name</th>${head}</tr></thead><tbody>${rows || '<tr><td colspan="8">Nobody is working here yet.</td></tr>'}</tbody></table>
  ${shifts ? `<p class="note">Shifts: ${shifts}</p>` : ''}`
  return page(`Roster ${week.days[0]}`, body, 'A4 landscape')
}

// ---------- Month register ----------

const REGISTER_KEY = 'P present · L present, came late · A absent (on the roster, no clock-in, no leave) · PL paid leave · SL sick leave · UL unpaid leave · H shop holiday · O day off. Empty: nothing planned, or a day still to come.'

/** The register as a message: one line of totals for each person. */
export function registerText(register: AttendanceRegister, shopName: string): string {
  const lines = [`*${shopName}: attendance*`, monthName(register.month), '']
  for (const row of register.rows) lines.push(`${row.name}: present ${row.present}${row.late ? ` (late ${row.late})` : ''}, absent ${row.absent}, leave ${row.leave}, ${row.hours} h`)
  if (!register.rows.length) lines.push('Nobody worked here in this month.')
  const holidays = Object.entries(register.holidays).map(([day, name]) => `${Number(day.slice(8))}: ${name}`).join(', ')
  if (holidays) lines.push('', `Shop holidays: ${holidays}`)
  return lines.join('\n').trim()
}

export function registerHtml(register: AttendanceRegister, shop: StaffSheetShop): string {
  const dayHead = register.days.map((day) => `<th${register.holidays[day] ? ' class="hol"' : ''}>${Number(day.slice(8))}<br>${'SMTWTFS'[noon(day).getDay()]}</th>`).join('')
  const rows = register.rows.map((row, index) => `<tr><td>${index + 1}</td><td class="name">${escapeHtml(row.name)}</td>${
    row.marks.map((mark, at) => `<td class="${register.holidays[register.days[at]] ? 'hol ' : ''}${mark === 'A' ? 'A' : ''}">${escapeHtml(mark)}</td>`).join('')
  }<td class="sum">${row.present}</td><td class="sum">${row.late}</td><td class="sum">${row.absent}</td><td class="sum">${row.leave}</td><td class="sum">${row.hours}</td></tr>`).join('')
  const holidays = Object.entries(register.holidays).map(([day, name]) => `${Number(day.slice(8))}: ${escapeHtml(name)}`).join(', ')
  const body = `${shopHead(shop, 'Attendance register', monthName(register.month))}
  <table class="grid reg"><thead><tr><th style="width:6mm">#</th><th class="name">Name</th>${dayHead}<th class="sum">P</th><th class="sum">Late</th><th class="sum">A</th><th class="sum">Lv</th><th class="sum">Hrs</th></tr></thead>
  <tbody>${rows || `<tr><td colspan="${register.days.length + 7}">Nobody worked here in this month.</td></tr>`}</tbody></table>
  <p class="note">${REGISTER_KEY} The P column counts P and L.</p>
  ${holidays ? `<p class="note">Shop holidays: ${holidays}</p>` : ''}
  <div class="sign"><span>Prepared by</span><span>For ${escapeHtml(shop.name)}</span></div>`
  return page(`Attendance ${register.month}`, body, 'A4 landscape')
}

// ---------- Payslip ----------

export interface PayslipFigures {
  earnings: Array<{ label: string; amount: number }>
  deductions: Array<{ label: string; amount: number }>
  gross: number
  off: number
  net: number
  /** Not paid yet: the figures can still change. */
  draft: boolean
}

/** What the slip adds up: the saved payment once the month is paid, otherwise the sheet as it stands now (a draft). */
export function payslipFigures(line: SalaryLine): PayslipFigures {
  const paid = line.paid
  const earnings = [
    { label: line.payType === 'daily' ? `Wages (${line.daysPresent + line.paidLeave} days × ${money(line.payRate)})` : 'Salary for the month', amount: paid?.basePay ?? line.basePay },
    { label: `Overtime (${line.overtimeHours} h)`, amount: paid?.overtimePay ?? line.overtimePay },
    { label: line.bonusNames.length ? `Bonus: ${line.bonusNames.join(', ')}` : 'Bonus', amount: paid ? paid.runBonus : line.runBonus },
    { label: 'Other bonus', amount: paid?.bonus ?? 0 },
    { label: 'Target incentive', amount: paid ? paid.incentive : line.incentive },
  ].filter((row, index) => index === 0 || row.amount > 0)
  const deductions = [
    { label: `Late arrivals (${line.lateDays} late, ${line.lateCutDays} day${line.lateCutDays === 1 ? '' : 's'} cut)`, amount: paid ? paid.lateCut : line.lateCut },
    { label: 'Advance taken off', amount: paid?.advanceDeducted ?? 0 },
    { label: 'Other', amount: paid?.otherDeducted ?? 0 },
  ].filter((row) => row.amount > 0)
  const paise = (rows: Array<{ amount: number }>) => rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0)
  const gross = paise(earnings) / 100
  const off = paise(deductions) / 100
  return { earnings, deductions, gross, off, net: paid ? paid.net : (paise(earnings) - paise(deductions)) / 100, draft: !paid }
}

/** The slip as a short message. */
export function payslipText(line: SalaryLine, month: string, shopName: string): string {
  const { earnings, deductions, net } = payslipFigures(line)
  const out = [`*${shopName}*`, `Payslip: ${monthName(month)}`, line.name, '']
  out.push(`Days present: ${line.daysPresent}${line.paidLeave ? `, paid leave: ${line.paidLeave}` : ''}${line.unpaidLeave ? `, unpaid leave: ${line.unpaidLeave}` : ''}${line.absent ? `, absent: ${line.absent}` : ''}`)
  for (const row of earnings) out.push(`${row.label}: ${money(row.amount)}`)
  for (const row of deductions) out.push(`${row.label}: - ${money(row.amount)}`)
  out.push('', line.paid ? `*Net paid: ${money(net)}* (${METHOD[line.paid.method] ?? line.paid.method}, ${line.paid.paidOn})` : `*DRAFT. Net to pay: ${money(net)}* (not paid yet, the figures can still change)`)
  return out.join('\n')
}

export function payslipHtml(line: SalaryLine, month: string, shop: StaffSheetShop): string {
  const paid = line.paid
  const { earnings, deductions, gross, off, net } = payslipFigures(line)
  const rows = (list: Array<{ label: string; amount: number }>) => list.map((row) => `<tr><td>${escapeHtml(row.label)}</td><td class="num">${money(row.amount)}</td></tr>`).join('')
  const target = line.target ? `<p class="note">Sales target: ${money(line.target.done)} of ${money(line.target.goal)}.</p>` : ''
  const body = `${shopHead(shop, 'Payslip', monthName(month))}
  <div class="who">
    <div><b>Name</b> ${escapeHtml(line.name)}</div><div><b>Job</b> ${escapeHtml(JOB[line.job] ?? line.job)}</div>
    <div><b>Pay</b> ${money(line.payRate)} ${line.payType === 'daily' ? 'a day' : 'a month'}</div><div><b>Days employed</b> ${line.employedDays}</div>
    <div><b>Days present</b> ${line.daysPresent}</div><div><b>Paid leave</b> ${line.paidLeave}</div>
    <div><b>Unpaid leave</b> ${line.unpaidLeave}</div><div><b>Absent</b> ${line.absent}</div>
    <div><b>Shop holidays</b> ${line.holidays}</div><div><b>Late days</b> ${line.lateDays}</div>
  </div>
  ${paid ? '' : '<p class="draft">DRAFT: not paid yet. The figures can still change.</p>'}
  <div class="cols">
    <table><thead><tr><th>Earnings</th><th class="num">Amount</th></tr></thead><tbody>${rows(earnings)}<tr class="total"><td>Total</td><td class="num">${money(gross)}</td></tr></tbody></table>
    <table><thead><tr><th>Taken off</th><th class="num">Amount</th></tr></thead><tbody>${rows(deductions) || `<tr><td>Nothing</td><td class="num">${money(0)}</td></tr>`}<tr class="total"><td>Total</td><td class="num">${money(off)}</td></tr></tbody></table>
  </div>
  <table><tbody><tr class="total"><td>${paid ? 'Net paid' : 'Net to pay'}</td><td class="num">${money(net)}</td></tr></tbody></table>
  ${paid ? `<p class="note">Paid by ${escapeHtml(METHOD[paid.method] ?? paid.method)} on ${escapeHtml(paid.paidOn)}${paid.note ? `. Note: ${escapeHtml(paid.note)}` : ''}</p>` : ''}
  ${target}
  <div class="sign"><span>Employee</span><span>For ${escapeHtml(shop.name)}</span></div>
  <p class="note">This slip shows what the shop paid. It is not a statement for PF, ESI or income tax.</p>`
  return page(`Payslip ${line.name} ${month}`, body, 'A5 landscape')
}
