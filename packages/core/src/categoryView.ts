/**
 * Categories page helpers that do not touch the database: totals of a main
 * category with its sub-categories, the sales trend, margin colour and HSN check.
 */

export interface StatsLike {
  products: number
  sales: number
  lowStock: number
  stockValue: number
}

export interface RollUp {
  /** Sub-categories counted in. */
  subs: number
  products: number
  sales: number
  lowStock: number
  stockValue: number
}

/** For each main category with sub-categories: its own figures plus all of theirs. */
export function rollUp(categories: Array<{ id: number; parentId?: number | null }>, stats: Record<number, StatsLike | undefined>): Map<number, RollUp> {
  const out = new Map<number, RollUp>()
  for (const category of categories) {
    if (!category.parentId) continue
    const own = stats[category.parentId]
    const entry = out.get(category.parentId) ?? { subs: 0, products: own?.products ?? 0, sales: own?.sales ?? 0, lowStock: own?.lowStock ?? 0, stockValue: own?.stockValue ?? 0 }
    const row = stats[category.id]
    entry.subs += 1
    entry.products += row?.products ?? 0
    entry.sales = Math.round((entry.sales + (row?.sales ?? 0)) * 100) / 100
    entry.lowStock += row?.lowStock ?? 0
    entry.stockValue = Math.round((entry.stockValue + (row?.stockValue ?? 0)) * 100) / 100
    out.set(category.parentId, entry)
  }
  return out
}

/**
 * Sales in the period before, worked out from the figures for the period and
 * for twice the period (the doubled figures include the current ones).
 */
export function previousSales(current: Record<number, { sales: number } | undefined>, doubled: Record<number, { sales: number } | undefined>): Record<number, number> {
  const out: Record<number, number> = {}
  for (const key of Object.keys(doubled)) {
    const id = Number(key)
    out[id] = Math.max(0, Math.round(((doubled[id]?.sales ?? 0) - (current[id]?.sales ?? 0)) * 100) / 100)
  }
  return out
}

/** Change against the period before, in whole percent; null when there was nothing before. */
export function salesTrend(now: number, before: number | undefined): number | null {
  if (!before || !(before > 0)) return null
  return Math.round(((now - before) / before) * 100)
}

/** Margin colour: red below 5%, amber below 10%, green from 10% (null = no cost prices). */
export function marginColour(margin: number | null | undefined): 'bad' | 'warn' | 'ok' | 'muted' {
  if (margin === null || margin === undefined) return 'muted'
  if (margin < 5) return 'bad'
  if (margin < 10) return 'warn'
  return 'ok'
}

/** An HSN code has 4, 6 or 8 digits (empty = none). */
export function hsnProblem(hsn: string): string | null {
  const value = hsn.trim()
  if (!value) return null
  return /^(\d{4}|\d{6}|\d{8})$/.test(value) ? null : 'An HSN code has 4, 6 or 8 digits.'
}
