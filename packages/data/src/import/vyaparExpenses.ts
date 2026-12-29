import { logActivity } from '../activity'
import { localDay } from '../bills'
import { inTransaction, insertRow, text, type Actor, type Ctx } from '../context'
import type { SqlDriver } from '../driver'
import { expenseCategoryFor } from '../expenses'
import { toPaise } from '../units'

/*
 * Brings the expenses of a Vyapar file into Expenses.
 *
 * In Vyapar (database format 112) an expense is a row of kb_transactions with
 * txn_type 7. Its category is the kb_names row (name_type 2) named in
 * txn_category_id, its amount is what was paid (txn_cash_amount) plus what
 * was left unpaid (txn_balance_amount), and how it was paid is in
 * txn_payment_mapping → kb_paymentTypes (CASH, CHEQUE or BANK). Some expenses
 * also list expense items (kb_lineitems → kb_items of item_type 2).
 *
 * Each expense keeps "txn:<id>" as its source reference, so bringing the
 * same file in again adds nothing, even for an expense removed since.
 * Nothing touches a register day: these are past expenses.
 */

export interface VyaparExpensesReport {
  /** Expenses added now. */
  expenses: number
  /** Categories added now. */
  categories: number
  /** Their sum, in rupees. */
  total: number
  /** Things that were changed or left behind, one line each. */
  notCarried: string[]
}

const VYAPAR_EXPENSE = 7
const VYAPAR_EXPENSE_CATEGORY = 2
const SOURCE = 'vyapar'
const NO_CATEGORY = 'Other'

interface Txn {
  txn_id: number; txn_date: string | null; txn_cash_amount: number | null; txn_balance_amount: number | null; txn_description: string | null
  category_id: number | null; category: string | null; pay_type: string | null; items: string | null
}

export async function importVyaparExpenses(ctx: Ctx, actor: Actor, source: SqlDriver): Promise<VyaparExpensesReport> {
  const tables = new Set((await source.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name))
  for (const needed of ['kb_transactions', 'kb_names']) {
    if (!tables.has(needed)) throw new Error('This file is not a Vyapar backup.')
  }
  const columns = new Set((await source.all<{ name: string }>('PRAGMA table_info(kb_transactions)')).map((r) => r.name))
  const column = (name: string, otherwise = 'NULL') => (columns.has(name) ? `t.${name}` : otherwise)
  // How it was paid: the largest part when an expense was paid in more than one way. Older files keep one payment type on the transaction itself.
  const payType = !tables.has('kb_paymentTypes')
    ? 'NULL'
    : tables.has('txn_payment_mapping')
      ? '(SELECT p.paymentType_type FROM txn_payment_mapping m JOIN kb_paymentTypes p ON p.paymentType_id = m.payment_id WHERE m.txn_id = t.txn_id ORDER BY m.amount DESC, m.id LIMIT 1)'
      : columns.has('txn_payment_type_id') ? '(SELECT p.paymentType_type FROM kb_paymentTypes p WHERE p.paymentType_id = t.txn_payment_type_id)' : 'NULL'
  const items = tables.has('kb_lineitems') && tables.has('kb_items')
    ? "(SELECT GROUP_CONCAT(i.item_name, ', ') FROM kb_lineitems l JOIN kb_items i ON i.item_id = l.item_id WHERE l.lineitem_txn_id = t.txn_id)"
    : 'NULL'
  const txns = await source.all<Txn>(
    `SELECT t.txn_id, ${column('txn_date')} AS txn_date, ${column('txn_cash_amount', '0')} AS txn_cash_amount, ${column('txn_balance_amount', '0')} AS txn_balance_amount, ${column('txn_description')} AS txn_description,
            n.name_id AS category_id, n.full_name AS category, ${payType} AS pay_type, ${items} AS items
       FROM kb_transactions t LEFT JOIN kb_names n ON n.name_id = ${column('txn_category_id')} AND n.name_type = ${VYAPAR_EXPENSE_CATEGORY}
      WHERE t.txn_type = ${VYAPAR_EXPENSE} ORDER BY t.txn_id`,
  )
  const firms = columns.has('txn_firm_id') ? (await source.get<{ n: number }>(`SELECT COUNT(DISTINCT txn_firm_id) AS n FROM kb_transactions WHERE txn_type = ${VYAPAR_EXPENSE}`))?.n ?? 0 : 0

  return inTransaction(ctx, async (tx) => {
    const notCarried: string[] = []
    const report: VyaparExpensesReport = { expenses: 0, categories: 0, total: 0, notCarried }
    const today = localDay(tx.now())
    let totalPaise = 0
    let already = 0, noAmount = 0, noDate = 0, noCategory = 0, unpaid = 0, later = 0

    for (const txn of txns) {
      const ref = `txn:${txn.txn_id}`
      if (await tx.db.get('SELECT 1 AS yes FROM expenses WHERE source = ? AND source_ref = ?', [SOURCE, ref])) { already += 1; continue }
      const balance = Number(txn.txn_balance_amount ?? 0) || 0
      const paise = toPaise((Number(txn.txn_cash_amount ?? 0) || 0) + balance)
      if (!(paise > 0)) { noAmount += 1; continue }
      const day = String(txn.txn_date ?? '').slice(0, 10)
      const when = new Date(String(txn.txn_date ?? '').replace(' ', 'T'))
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(when.getTime())) { noDate += 1; continue }
      if (day > today) later += 1
      if (toPaise(balance) > 0) unpaid += 1

      const name = text(txn.category)
      if (!name) noCategory += 1
      const category = await expenseCategoryFor(tx, (name ?? NO_CATEGORY).slice(0, 60), name && txn.category_id !== null ? { source: SOURCE, ref: `name:${txn.category_id}` } : undefined)
      if (category.created) report.categories += 1
      // Vyapar's "cash" is the shop's cash in hand; anything else went through a bank.
      const paidFrom = txn.pay_type === null || String(txn.pay_type).toUpperCase() === 'CASH' ? 'drawer' : 'bank'
      await insertRow(tx, 'expenses', {
        expense_date: day, category_id: category.id, amount_paise: paise, paid_from: paidFrom, note: text(txn.txn_description) ?? text(txn.items), user_id: actor.id, user_name: actor.name,
        source: SOURCE, source_ref: ref, at: when.toISOString(),
      })
      report.expenses += 1
      totalPaise += paise
    }

    if (already) notCarried.push(`${already} expenses were already brought in earlier: left as they are.`)
    if (noAmount) notCarried.push(`${noAmount} expenses had no amount: left behind.`)
    if (noDate) notCarried.push(`${noDate} expenses had no date: left behind.`)
    if (noCategory) notCarried.push(`${noCategory} expenses had no category: they were put in "${NO_CATEGORY}".`)
    if (unpaid) notCarried.push(`${unpaid} expenses were not fully paid in Vyapar: brought in at their full amount. What is still owed for them is not kept.`)
    if (later) notCarried.push(`${later} expenses are dated after today: brought in with that date.`)
    if (firms > 1) notCarried.push(`The expenses of ${firms} firms in Vyapar were brought in together.`)
    if (report.expenses) notCarried.push('Expenses paid in cash in Vyapar are marked as paid from the drawer, without a register day.')

    report.total = totalPaise / 100
    await logActivity(tx, actor, 'import:vyapar_expenses', { expenses: report.expenses, categories: report.categories, total: report.total, notCarried: notCarried.length }, true)
    return report
  })
}
