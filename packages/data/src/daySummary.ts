import { localDay, salesTotals, type SalesTotals } from './bills'
import { openCashDaySummary } from './cashRegister'
import type { Ctx } from './context'
import { customerTotals } from './customers'
import { expenseTotals } from './expenses'
import { returnTotals, type ReturnTotals } from './returns'
import { bestSellers, type BestSeller } from './shopTools'
import { stockTableTotals } from './stockTasks/table'

/*
 * One day of the shop in one object, for the message the owner shares at
 * night. Nothing is added up here: every figure comes from the function the
 * screens already use, so the message can never disagree with Home or Reports.
 */
export interface DaySummary {
  /** Local day, YYYY-MM-DD. */
  day: string
  /** Bills, sales, credit given and money taken by method (cancelled bills left out). */
  sales: SalesTotals
  returns: ReturnTotals
  expenses: number
  /** The open register day on this phone as it stands now; null when no day is open. */
  drawer: { openedAt: string; expectedCash: number } | null
  /** What all customers owe now (not only from this day). */
  customersOwe: { amount: number; customers: number }
  /** Stock as it stands now. */
  stock: { low: number; out: number }
  /** The three products that brought in most money that day. */
  top: BestSeller[]
}

export async function daySummary(ctx: Ctx, day: string = localDay(ctx.now())): Promise<DaySummary> {
  const [sales, returns, expenses, drawer, customers, stock, top] = await Promise.all([
    salesTotals(ctx, day, day), returnTotals(ctx, day, day), expenseTotals(ctx, day, day), openCashDaySummary(ctx), customerTotals(ctx), stockTableTotals(ctx), bestSellers(ctx, day, day, 3),
  ])
  return {
    day, sales, returns, expenses: expenses.total,
    drawer: drawer ? { openedAt: drawer.session.openedAt, expectedCash: drawer.expectedCash } : null,
    customersOwe: { amount: customers.owed, customers: customers.owing },
    stock: { low: stock.low, out: stock.out },
    top,
  }
}
