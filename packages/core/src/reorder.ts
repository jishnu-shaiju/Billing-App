/**
 * Reorder suggestions and the purchase order sent to a supplier.
 * A product is suggested when its stock is at or below its low-stock level,
 * when it will run out within a week at the expected selling rate, or when a
 * cashier flagged its shelf as empty on the till. The expected rate is the
 * last 30 days, adjusted for the days of the week ahead (weekends often sell
 * more), festival seasons the shop has entered, and the same weeks last year.
 */

export const COVER_DAYS = 14
export const RUN_OUT_DAYS = 7

export interface ReorderInput {
  stockQty: number
  /** Quantity sold in the last 30 days. */
  sold30: number
  /** The product's low-stock level (its own, or the shop default). */
  lowLevel: number
  shelfFlagged?: boolean
  /**
   * Expected sales over the next RUN_OUT_DAYS and COVER_DAYS (weekdays,
   * festival seasons and last year counted). Without them, the 30-day rate is used.
   */
  forecastWeek?: number
  forecastCover?: number
}

/** Why a product is on the list, or null when it is not needed yet. */
export function reorderReason(input: ReorderInput): 'flagged' | 'out' | 'low' | 'running-out' | null {
  const stock = Number(input.stockQty) || 0
  const perDay = (Number(input.sold30) || 0) / 30
  if (input.shelfFlagged) return 'flagged'
  if (stock <= 0) return 'out'
  if (stock <= (Number(input.lowLevel) || 0)) return 'low'
  const week = input.forecastWeek ?? perDay * RUN_OUT_DAYS
  if (week > 0 && stock < week) return 'running-out'
  return null
}

/**
 * How much to order: enough for COVER_DAYS of recent sales, and at least
 * twice the low-stock level, minus what is in stock. Whole units, at least 1
 * when the product is on the list.
 */
export function suggestOrderQty(input: ReorderInput): number {
  const stock = Math.max(0, Number(input.stockQty) || 0)
  const perDay = (Number(input.sold30) || 0) / 30
  const cover = input.forecastCover ?? perDay * COVER_DAYS
  const target = Math.max((Number(input.lowLevel) || 0) * 2, Math.ceil(cover - 1e-9))
  const need = Math.ceil(target - stock)
  return reorderReason(input) ? Math.max(1, need) : Math.max(0, need)
}

export interface OrderLine {
  name: string
  quantity: number
  unit: string
  lastCost?: number | null
}

/** The order as a WhatsApp message (*text* shows in bold). */
export function purchaseOrderText(shop: { name: string; phone?: string | null }, supplierName: string, lines: OrderLine[], day: string): string {
  const out: string[] = []
  out.push(`*Order from ${shop.name}*`)
  if (shop.phone) out.push(`Ph: ${shop.phone}`)
  out.push(`To: ${supplierName}`)
  out.push(`Date: ${day}`)
  out.push('')
  lines.forEach((line, index) => {
    const qty = Math.round(line.quantity * 1000) / 1000
    out.push(`${index + 1}. ${line.name} — *${qty} ${line.unit}*`)
  })
  out.push('')
  out.push(`${lines.length} item${lines.length === 1 ? '' : 's'}. Please confirm the rates and delivery date.`)
  return out.join('\n')
}

/** Estimated cost of the order at the last purchase prices (lines without a price are left out). */
export const orderEstimate = (lines: OrderLine[]) => Math.round(lines.reduce((sum, line) => sum + (Number(line.lastCost) || 0) * line.quantity, 0) * 100) / 100

// ---------- expected sales: weekdays, festival seasons, last year ----------

/** A festival or busy season the shop expects to sell more in (entered on the reorder list). */
export interface SalesSeason {
  id: number
  name: string
  /** First and last day, YYYY-MM-DD. */
  startDate: string
  endDate: string
  /** Extra sales expected, in percent (40 = 40% more; -20 = 20% less, e.g. a rainy month). */
  extraPercent: number
  /** Only this category, or every product when null. */
  categoryId: number | null
  categoryName?: string | null
}

export const MIN_WEEKDAY_DAYS = 21
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

/**
 * How each day of the week sells against the average day (1 = average), from
 * the shop's sales per weekday and how many of each weekday had sales. All 1
 * until there are MIN_WEEKDAY_DAYS days of sales; each kept between 0.5 and 2.
 */
export function weekdayFactors(salesByWeekday: number[], daysByWeekday: number[]): number[] {
  const days = daysByWeekday.reduce((sum, n) => sum + (Number(n) || 0), 0)
  if (days < MIN_WEEKDAY_DAYS) return [1, 1, 1, 1, 1, 1, 1]
  const perDay = Array.from({ length: 7 }, (_, d) => (Number(daysByWeekday[d]) > 0 ? (Number(salesByWeekday[d]) || 0) / Number(daysByWeekday[d]) : null))
  const known = perDay.filter((value): value is number => value !== null)
  const mean = known.reduce((sum, value) => sum + value, 0) / (known.length || 1)
  if (!(mean > 0)) return [1, 1, 1, 1, 1, 1, 1]
  return perDay.map((value) => (value === null ? 1 : Math.round(clamp(value / mean, 0.5, 2) * 100) / 100))
}

/** The season covering this day for this category (the biggest change when several do), or null. */
export function seasonOn(seasons: SalesSeason[], day: string, categoryId: number | null | undefined): SalesSeason | null {
  let best: SalesSeason | null = null
  for (const season of seasons) {
    if (day < season.startDate || day > season.endDate) continue
    if (season.categoryId !== null && season.categoryId !== (categoryId ?? null)) continue
    if (!best || Math.abs(season.extraPercent) > Math.abs(best.extraPercent)) best = season
  }
  return best
}

/** YYYY-MM-DD of `day` plus `add` days (local calendar). */
export function addDays(day: string, add: number): string {
  const [year, month, date] = day.split('-').map(Number)
  const next = new Date(year, month - 1, date + add)
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`
}

const weekdayOf = (day: string) => {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date).getDay()
}

/**
 * How much last year's same weeks sold against the weeks before them, for one
 * product: null when there is too little to go on (fewer than 5 units in the
 * weeks before) or the change is small (within 15%). Kept between 0.5 and 3.
 */
export function lastYearRatio(soldThoseDays: number, soldBefore: number, daysThose: number, daysBefore: number): number | null {
  if (!(soldBefore >= 5) || !(daysThose > 0) || !(daysBefore > 0)) return null
  const ratio = (soldThoseDays / daysThose) / (soldBefore / daysBefore)
  if (!Number.isFinite(ratio) || Math.abs(ratio - 1) < 0.15) return null
  return Math.round(clamp(ratio, 0.5, 3) * 100) / 100
}

export interface DemandInput {
  /** Quantity sold in the last 30 days. */
  sold30: number
  /** From weekdayFactors. */
  weekday: number[]
  seasons: SalesSeason[]
  categoryId?: number | null
  /** From lastYearRatio. */
  lastYear?: number | null
  /** The first day to cover (today). */
  today: string
}

export interface Demand {
  /** Expected sales over the next RUN_OUT_DAYS and COVER_DAYS days. */
  week: number
  cover: number
  /** Why it differs from the plain 30-day rate, for the reorder list. */
  notes: string[]
}

/**
 * Expected sales, day by day from today: the 30-day rate, times the weekday's
 * factor, times the festival season covering that day (entered by the shop)
 * or, when there is none, last year's change for these weeks.
 */
export function expectedDemand(input: DemandInput): Demand {
  const perDay = (Number(input.sold30) || 0) / 30
  let week = 0
  let cover = 0
  const seasonsUsed = new Map<string, number>()
  let lastYearDays = 0
  for (let i = 0; i < COVER_DAYS; i++) {
    const day = addDays(input.today, i)
    const season = seasonOn(input.seasons, day, input.categoryId)
    let factor = Number(input.weekday[weekdayOf(day)]) || 1
    if (season) {
      factor *= Math.max(0, 1 + season.extraPercent / 100)
      seasonsUsed.set(season.name, season.extraPercent)
    } else if (input.lastYear) {
      factor *= input.lastYear
      lastYearDays++
    }
    const qty = perDay * factor
    cover += qty
    if (i < RUN_OUT_DAYS) week += qty
  }
  const notes: string[] = []
  if (perDay > 0) {
    for (const [name, percent] of seasonsUsed) notes.push(`${name}: ${percent >= 0 ? '+' : ''}${percent}%`)
    if (lastYearDays && input.lastYear) notes.push(`Last year these weeks sold ${input.lastYear >= 1 ? `${input.lastYear}×` : `${Math.round((1 - input.lastYear) * 100)}% less than`} usual`)
    const top = Math.max(...input.weekday)
    if (top >= 1.2) {
      // Saturday and Sunday read better in that order, so the week is counted from Monday.
      const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => input.weekday[d] >= top - 0.05).map((d) => `${WEEKDAY_NAMES[d]}s`)
      const list = days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}` : days[0]
      notes.push(`${list} sell ${Math.round((top - 1) * 100)}% more`)
    }
  }
  const round = (value: number) => Math.round(value * 1000) / 1000
  return { week: round(week), cover: round(cover), notes }
}

/** Checks a season from the renderer; throws a message for the user. */
export function cleanSeason(input: unknown): Omit<SalesSeason, 'id' | 'categoryName'> {
  const raw = (input ?? {}) as Record<string, unknown>
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : ''
  const date = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '')
  const startDate = date(raw.startDate)
  const endDate = date(raw.endDate)
  const extraPercent = Number(raw.extraPercent)
  const categoryId = raw.categoryId === null || raw.categoryId === undefined || raw.categoryId === '' ? null : Number(raw.categoryId)
  if (!name) throw new Error('Give the season a name, e.g. Onam.')
  if (!startDate || !endDate) throw new Error('Choose the first and last day.')
  if (endDate < startDate) throw new Error('The last day is before the first day.')
  if (addDays(startDate, 92) < endDate) throw new Error('A season can be at most 3 months long.')
  if (!Number.isFinite(extraPercent) || !Number.isInteger(extraPercent) || extraPercent < -90 || extraPercent > 500 || extraPercent === 0) {
    throw new Error('Extra sales must be a whole percent from -90 to 500 (not 0).')
  }
  if (categoryId !== null && (!Number.isInteger(categoryId) || categoryId <= 0)) throw new Error('Choose a category or every product.')
  return { name, startDate, endDate, extraPercent, categoryId }
}
