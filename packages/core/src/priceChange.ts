/* Supplier price changes: how a new cost compares with the last one paid. */

/** Changes smaller than this (%) are rounding, not a price change. */
export const PRICE_CHANGE_MIN_PCT = 0.5
/** A rise of this much (%) or more is shown as a warning. */
export const PRICE_RISE_ALERT_PCT = 5

export interface CostChange {
  /** Percent, one decimal; positive = dearer. */
  pct: number
  previous: number
  tone: 'up' | 'up-big' | 'down'
}

export function costChange(previousInput: unknown, nowInput: unknown): CostChange | null {
  const previous = Number(previousInput)
  const now = Number(nowInput)
  if (!(previous > 0) || !(now > 0)) return null
  const pct = Math.round(((now - previous) / previous) * 1000) / 10
  if (Math.abs(pct) < PRICE_CHANGE_MIN_PCT) return null
  return { pct, previous, tone: pct < 0 ? 'down' : pct >= PRICE_RISE_ALERT_PCT ? 'up-big' : 'up' }
}

export function costChangeText(change: CostChange): string {
  return `${change.pct > 0 ? '▲' : '▼'} ${Math.abs(change.pct)}% vs last ₹${change.previous.toFixed(2)}`
}
