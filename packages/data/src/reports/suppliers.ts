import type { ReportRow } from '@shop/core/reportTable'
import type { Ctx } from '../context'
import { listSupplierPayments, suppliersDue } from '../suppliers'
import type { ReportDefinition, ReportRange } from './index'

/* Reports about suppliers: what was bought, what the shop owes, what it paid. */

async function purchasesReport(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await ctx.db.all<{ received_date: string; supplier: string; bill: string | null; taxable: number; tax: number; total: number; paid: number }>(
    `SELECT p.received_date, s.name AS supplier, p.supplier_bill_no AS bill, p.taxable_paise AS taxable, p.tax_paise AS tax, p.total_paise AS total, p.paid_now_paise AS paid
     FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.deleted_at IS NULL AND p.status = 'saved' AND p.received_date >= ? AND p.received_date <= ? ORDER BY p.received_date, p.at`,
    [range.from, range.to],
  )
  return rows.map((r) => ({ date: r.received_date, supplierName: r.supplier, billNo: r.bill ?? '', taxableAmount: r.taxable / 100, gstAmount: r.tax / 100, totalAmount: r.total / 100, paid: r.paid / 100 }))
}

async function owedReport(ctx: Ctx): Promise<ReportRow[]> {
  return (await suppliersDue(ctx)).map((row) => ({ supplierName: row.name, phone: row.phone ?? '', balance: row.balance, oldestBill: row.oldest === 'opening' ? 'From before' : row.oldest, dueDate: row.dueDate ?? '', daysLeft: row.days }))
}

async function paymentsReport(ctx: Ctx, range: ReportRange): Promise<ReportRow[]> {
  const rows = await listSupplierPayments(ctx, { from: range.from, to: range.to, limit: 5000 })
  return rows.reverse().map((row) => ({ date: row.at.slice(0, 10), supplierName: row.supplierName, paymentMethod: row.method, reference: row.reference ?? '', billNo: row.billNumber ?? '', amount: row.amount }))
}


export const SUPPLIER_REPORTS: ReportDefinition[] = [
  { id: 'supplier-purchases', group: 'suppliers', title: 'Purchases', description: 'Every purchase bill with its GST and what was paid on the day.', usesDates: true, run: purchasesReport },
  { id: 'supplier-owed', group: 'suppliers', title: 'Money owed to suppliers', description: 'What the shop owes each supplier now and when it is due.', usesDates: false, run: (ctx) => owedReport(ctx) },
  { id: 'supplier-payments', group: 'suppliers', title: 'Payments to suppliers', description: 'Money paid to suppliers; a minus line is money that came back.', usesDates: true, run: paymentsReport },
]
