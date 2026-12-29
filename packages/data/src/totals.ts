import type { SqlDriver } from './driver'
import { REBUILD_TOTALS } from './schema'

/*
 * The running totals (stock, customer and supplier balances) are a
 * convenience; the rows are the truth. `checkTotals` compares them and
 * `rebuildTotals` makes them again from the rows.
 */

const PAIRS = [
  { ledger: 'stock_movements', owner: 'product_id', amount: 'qty_m', totals: 'stock_levels' },
  { ledger: 'customer_ledger', owner: 'customer_id', amount: 'amount_paise', totals: 'customer_balances' },
  { ledger: 'supplier_ledger', owner: 'supplier_id', amount: 'amount_paise', totals: 'supplier_balances' },
] as const

export interface TotalMismatch {
  totals: string
  owner: string
  kept: number
  summed: number
}

export async function checkTotals(db: SqlDriver): Promise<TotalMismatch[]> {
  const wrong: TotalMismatch[] = []
  for (const p of PAIRS) {
    const rows = await db.all<{ owner: string; kept: number | null; summed: number | null }>(
      `SELECT s.owner AS owner, t.total AS kept, s.summed AS summed
         FROM (SELECT ${p.owner} AS owner, SUM(${p.amount}) AS summed FROM ${p.ledger} WHERE deleted_at IS NULL GROUP BY ${p.owner}) s
         LEFT JOIN ${p.totals} t ON t.${p.owner} = s.owner
        WHERE t.total IS NOT s.summed
       UNION ALL
       SELECT t.${p.owner}, t.total, 0 FROM ${p.totals} t
        WHERE t.total <> 0 AND NOT EXISTS (SELECT 1 FROM ${p.ledger} l WHERE l.${p.owner} = t.${p.owner} AND l.deleted_at IS NULL)`,
    )
    for (const r of rows) wrong.push({ totals: p.totals, owner: r.owner, kept: r.kept ?? 0, summed: r.summed ?? 0 })
  }
  return wrong
}

export async function rebuildTotals(db: SqlDriver): Promise<void> {
  await db.transaction(async (tx) => {
    for (const { sql } of REBUILD_TOTALS) await tx.exec(sql)
  })
}
