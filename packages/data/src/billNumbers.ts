import { financialYearCode, normalizeInvoicePrefix } from '@shop/core/billNumber'
import { insertRow, type Ctx } from './context'

/*
 * Bill numbers: PREFIX-L-FY-NNNNN, for example INV-A-2627-00001. L is this
 * phone's letter, so two phones can never make the same number, and each
 * phone's numbers run without gaps. The number starts again at 1 every
 * financial year (1 April). GST allows 16 characters, which leaves 3 for the
 * prefix.
 */

export const DEVICE_PREFIX_MAX = 3
export const DEFAULT_PREFIX = 'INV'

export function devicePrefixError(value: unknown): string | null {
  const prefix = normalizeInvoicePrefix(value)
  if (!prefix) return 'Enter a prefix, e.g. INV.'
  if (!/^[A-Z0-9]+$/.test(prefix)) return 'Use only letters and digits.'
  if (prefix.length > DEVICE_PREFIX_MAX) return `Use at most ${DEVICE_PREFIX_MAX} characters, so the bill number stays within the 16 GST allows.`
  return null
}

export function formatBillNumber(prefix: string, deviceLetter: string, financialYear: string, sequence: number): string {
  const usable = devicePrefixError(prefix) ? DEFAULT_PREFIX : normalizeInvoicePrefix(prefix)
  return `${usable}-${deviceLetter}-${financialYear}-${String(sequence).padStart(5, '0')}`
}

/** Takes the next number of this phone's series. Call it inside the transaction that saves the bill, so a failed bill uses no number. */
export async function nextBillNumber(ctx: Ctx, series: string, prefix: string, date: Date = ctx.now()): Promise<string> {
  const year = financialYearCode(date)
  const at = ctx.now().toISOString()
  const changed = await ctx.db.run('UPDATE bill_sequences SET last_number = last_number + 1, updated_at = ? WHERE device_id = ? AND series = ? AND financial_year = ?', [at, ctx.device.id, series, year])
  if (changed.changes === 0) await insertRow(ctx, 'bill_sequences', { series, financial_year: year, last_number: 1 })
  const row = await ctx.db.get<{ last_number: number }>('SELECT last_number FROM bill_sequences WHERE device_id = ? AND series = ? AND financial_year = ?', [ctx.device.id, series, year])
  return formatBillNumber(prefix, ctx.device.billLetter, year, row?.last_number ?? 1)
}

/** What the next number would be, without taking it (Settings preview). */
export async function previewBillNumber(ctx: Ctx, series: string, prefix: string, date: Date = ctx.now()): Promise<string> {
  const year = financialYearCode(date)
  const row = await ctx.db.get<{ last_number: number }>('SELECT last_number FROM bill_sequences WHERE device_id = ? AND series = ? AND financial_year = ?', [ctx.device.id, series, year])
  return formatBillNumber(prefix, ctx.device.billLetter, year, (row?.last_number ?? 0) + 1)
}
