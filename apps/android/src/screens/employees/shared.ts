import { getSettings, type Ctx, type StaffSheetShop } from '@shop/data'

/* Names and small helpers the employee screens share. Every name here is shown through t(). */

export const JOB_NAMES: Record<string, string> = { cashier: 'Cashier', packer: 'Packer', delivery: 'Delivery', helper: 'Helper', manager: 'Manager', other: 'Other' }
export const PAY_METHOD_NAMES: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank', salary: 'From salary' }
export const LEAVE_NAMES: Record<string, string> = { paid: 'Paid leave', sick: 'Sick leave', unpaid: 'Unpaid leave' }
export const ADVANCE_NAMES: Record<string, string> = { advance: 'Advance given', repaid: 'Paid back', deducted: 'Taken from salary' }
export const ID_NAMES: Record<string, string> = { aadhaar: 'Aadhaar', voter: 'Voter ID', licence: 'Driving licence', pan: 'PAN', other: 'Other' }
export const MARK_NAMES: Record<string, string> = { P: 'Present', L: 'Late', A: 'Absent', PL: 'Paid leave', SL: 'Sick leave', UL: 'Unpaid leave', H: 'Holiday', O: 'Day off' }
/** What a staff alert says; {value} is a count, or a share of sales for discounts. */
export const ALERT_NAMES: Record<string, string> = {
  discounts: 'Gives a lot of discount ({value} of sales)',
  cancelled: 'Cancels many bills ({value})',
  late: 'Late on {value} days',
  'clock-out': 'Forgot to clock out {value} times',
}
export const alertValue = (kind: string, value: number): string => (kind === 'discounts' ? `${Math.round(value * 1000) / 10}%` : String(value))

const noon = (day: string) => new Date(`${day}T12:00:00`)
/** Mon 7 Dec */
export const dayLabel = (day: string): string => noon(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
/** December 2026 */
export const monthLabel = (month: string): string => noon(`${month}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
/** 9:05 am */
export const clockLabel = (stamp: string): string => new Date(stamp).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
/** 09:05, for a time field. */
export function clockField(stamp: string | null): string {
  if (!stamp) return ''
  const date = new Date(stamp)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
/** The moment a day and a clock time on this phone mean; '' when either is missing. */
export function momentOf(day: string, time: string): string {
  if (!day || !time) return ''
  const date = new Date(`${day}T${time}:00`)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}
/** 8 h 30 min */
export const hoursLabel = (minutes: number): string => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
export function shiftMonth(month: string, by: number): string {
  const date = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** The shop's name and address for the top of a printed page. */
export async function sheetShop(ctx: Ctx): Promise<StaffSheetShop> {
  const settings = await getSettings(ctx)
  return { name: settings.storeName, phone: settings.phone, address: settings.address }
}
