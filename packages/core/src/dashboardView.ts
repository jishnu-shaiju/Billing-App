/**
 * Dashboard helpers that do not touch the database: alert order and hiding,
 * "updated … ago", delivery progress, averages and the hours to chart.
 */
import type { DashboardAlert } from './types'

const LEVEL_ORDER: Record<DashboardAlert['level'], number> = { high: 0, medium: 1, info: 2 }

/** Most urgent first; the server's order is kept within a level. */
export function sortAlerts(alerts: DashboardAlert[]): DashboardAlert[] {
  return alerts.map((alert, index) => ({ alert, index }))
    .sort((a, b) => LEVEL_ORDER[a.alert.level] - LEVEL_ORDER[b.alert.level] || a.index - b.index)
    .map((entry) => entry.alert)
}

export interface HiddenAlerts {
  /** Local day (YYYY-MM-DD) the keys were hidden on: they come back the next day. */
  day: string
  keys: string[]
}

/** Alerts hidden today, read from what was saved; anything from another day is dropped. */
export function hiddenToday(saved: string | null | undefined, today: string): Set<string> {
  try {
    const parsed = JSON.parse(String(saved ?? '')) as HiddenAlerts
    if (!parsed || parsed.day !== today || !Array.isArray(parsed.keys)) return new Set()
    return new Set(parsed.keys.filter((key) => typeof key === 'string').slice(0, 200))
  } catch {
    return new Set()
  }
}

export function hideAlert(hidden: Set<string>, key: string, today: string): HiddenAlerts {
  return { day: today, keys: [...new Set([...hidden, key])] }
}

/** "just now", "3 min ago", "2 h ago". */
export function agoText(at: string | null | undefined, now: Date = new Date()): string {
  const time = at ? Date.parse(at) : NaN
  if (!Number.isFinite(time)) return ''
  const minutes = Math.floor((now.getTime() - time) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.floor(minutes / 60)} h ago`
}

export interface DeliveryStep {
  key: 'pending' | 'packed' | 'out' | 'delivered'
  label: string
  count: number
  /** Share of all today's orders, 0–100. */
  percent: number
}

export function deliverySteps(delivery: { pending: number; packed: number; out: number; delivered: number }): { total: number; steps: DeliveryStep[] } {
  const steps: Array<Omit<DeliveryStep, 'percent'>> = [
    { key: 'pending', label: 'To pack', count: delivery.pending },
    { key: 'packed', label: 'Packed', count: delivery.packed },
    { key: 'out', label: 'Out', count: delivery.out },
    { key: 'delivered', label: 'Delivered', count: delivery.delivered },
  ]
  const total = steps.reduce((sum, step) => sum + Math.max(0, step.count), 0)
  return { total, steps: steps.map((step) => ({ ...step, percent: total ? Math.round((Math.max(0, step.count) / total) * 1000) / 10 : 0 })) }
}

/** Average bill and item lines a bill; null when there are no bills. */
export function billAverages(sales: number, bills: number, itemLines: number): { average: number; lines: number } | null {
  if (!(bills > 0)) return null
  return { average: Math.round(sales / bills), lines: Math.round((itemLines / bills) * 10) / 10 }
}

/**
 * Hours to draw in the small chart: shop hours with some sale today or last
 * week, padded to at least 8:00–21:00 so the chart keeps one shape all day.
 */
export function chartHours(today: number[], lastWeek: number[]): number[] {
  let first = 8
  let last = 21
  for (let hour = 0; hour < 24; hour += 1) {
    if ((today[hour] ?? 0) > 0 || (lastWeek[hour] ?? 0) > 0) {
      first = Math.min(first, hour)
      last = Math.max(last, hour)
    }
  }
  return Array.from({ length: last - first + 1 }, (_, index) => first + index)
}

/** Share of the limit a delivery person is holding (0–100, capped). */
export function holdingFill(holding: number, limit: number): number {
  if (!(limit > 0)) return 0
  return Math.min(100, Math.round((holding / limit) * 100))
}

/** Sunday (shown shaded in the trend chart). `day` is YYYY-MM-DD. */
export function isSunday(day: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return false
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getDay() === 0
}

/** Above this, a percentage against last week says nothing (last week was almost empty): show last week's amount instead. */
export const SALES_GAP_LIMIT = 300

/**
 * Today's sales against last week at the same time. Null when last week had none;
 * `asPercent` is false when the percentage would be too large to mean anything.
 */
export function salesGap(sales: number, lastWeek: number): { percent: number; up: boolean; asPercent: boolean } | null {
  if (!(Number(lastWeek) > 0)) return null
  const percent = Math.round(((Number(sales) - Number(lastWeek)) / Number(lastWeek)) * 100)
  return { percent: Math.abs(percent), up: percent >= 0, asPercent: Math.abs(percent) <= SALES_GAP_LIMIT }
}
