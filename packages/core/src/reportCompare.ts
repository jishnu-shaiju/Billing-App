import { columnLabel, columnTotals, formatCell, isMoneyColumn, type ReportRow } from './reportTable'
import type { ReportDef } from './reportCatalog'

/*
 * Comparing a report with the period before, and sorting and searching its
 * rows on the page.
 */

/** Extra columns added when comparing row by row. */
export const PREVIOUS = 'previous'
export const CHANGE = 'changePercent'

/** Change from `before` to `now` in percent, or null when there is nothing to compare with. */
export function changePercent(now: number, before: number): number | null {
  if (!Number.isFinite(now) || !Number.isFinite(before) || before === 0) return null
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10
}

/**
 * Adds the figure from the period before, and the change, to each row with
 * the same key (product, customer, hour…). Rows found only in the period
 * before are added with nothing now, so a product that stopped selling shows.
 */
export function compareRows(def: ReportDef, rows: ReportRow[], previous: ReportRow[]): ReportRow[] {
  const key = def.compareKey
  const value = def.compareValue
  if (!key || !value) return rows
  const before = new Map<string, ReportRow>()
  for (const row of previous) before.set(String(row[key]), row)
  const merged = rows.map((row) => {
    const old = before.get(String(row[key]))
    before.delete(String(row[key]))
    const then = old ? Number(old[value]) || 0 : 0
    return { ...row, [PREVIOUS]: then, [CHANGE]: old ? changePercent(Number(row[value]) || 0, then) : null }
  })
  for (const old of before.values()) {
    const blank: ReportRow = {}
    for (const column of Object.keys(rows[0] ?? old)) blank[column] = typeof old[column] === 'number' ? 0 : old[column] ?? null
    blank[value] = 0
    merged.push({ ...blank, [PREVIOUS]: Number(old[value]) || 0, [CHANGE]: -100 })
  }
  return merged
}

export interface TotalChange {
  key: string
  label: string
  now: number
  before: number
  change: number | null
}

/** The totals of both periods, side by side. */
export function compareTotals(rows: ReportRow[], previous: ReportRow[]): TotalChange[] {
  const now = columnTotals(rows)
  const then = columnTotals(previous.length ? previous : rows.map(() => ({})))
  return Object.keys(now)
    .filter((key) => key !== PREVIOUS)
    .map((key) => ({ key, label: columnLabel(key), now: now[key], before: then[key] ?? 0, change: changePercent(now[key], then[key] ?? 0) }))
}

export type SortDirection = 'asc' | 'desc'

/** Numbers by value, text in name order; empty cells always last. */
export function sortRows(rows: ReportRow[], key: string, direction: SortDirection): ReportRow[] {
  const sign = direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = a[key]
    const y = b[key]
    const xEmpty = x === null || x === undefined || x === ''
    const yEmpty = y === null || y === undefined || y === ''
    if (xEmpty || yEmpty) return xEmpty === yEmpty ? 0 : xEmpty ? 1 : -1
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign
    return String(x).localeCompare(String(y), 'en-IN', { numeric: true, sensitivity: 'base' }) * sign
  })
}

/** Rows with every word of `text` somewhere in the given columns. */
export function searchRows(rows: ReportRow[], text: string, columns: string[]): ReportRow[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return rows
  return rows.filter((row) => {
    const haystack = columns.map((column) => String(row[column] ?? '')).join(' ').toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

/** How a cell is shown; the period-before column is shown like the figure it compares. */
export function showCell(def: ReportDef | undefined, key: string, value: ReportRow[string]): string {
  if (key === CHANGE) return value === null || value === undefined ? '—' : `${Number(value) > 0 ? '+' : ''}${value}%`
  if (key === PREVIOUS && def?.compareValue) return formatCell(isMoneyColumn(def.compareValue) ? 'totalAmount' : def.compareValue, value)
  return formatCell(key, value)
}
