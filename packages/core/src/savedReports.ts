import { DATE_PRESETS, dayOf, parseDay, type DatePreset } from './reportDates'
import { FILTER_FIELDS, cleanFilters, reportDef, type ReportFilters } from './reportCatalog'

/*
 * Saved reports: a report with its quick date range and filters, kept under a
 * name. A saved report can also be written to a folder on its own every day,
 * week or month (the first time the app is open in that day, week or month).
 */

export type ReportSchedule = 'none' | 'daily' | 'weekly' | 'monthly'
export type ReportFileFormat = 'xlsx' | 'csv'

export const SCHEDULES: Array<{ id: ReportSchedule; label: string }> = [
  { id: 'none', label: 'Not on its own' },
  { id: 'daily', label: 'Every day' },
  { id: 'weekly', label: 'Every Monday' },
  { id: 'monthly', label: 'On the 1st of the month' },
]

export interface SavedReportInput {
  name: string
  reportType: string
  preset: DatePreset
  filters: ReportFilters
  schedule: ReportSchedule
  format: ReportFileFormat
  folder: string | null
}

export interface SavedReport extends SavedReportInput {
  id: number
  lastRunAt: string | null
  lastFile: string | null
  lastError: string | null
  createdBy: string | null
  createdAt: string
}

export interface AiExportSummary {
  id: number
  periodFrom: string
  periodTo: string
  fileName: string
  size: number
  createdBy: string | null
  createdAt: string
}

const PRESETS = new Set(DATE_PRESETS.map((preset) => preset.id))

/** Checks and tidies what the page sends; throws a message for the user. */
export function cleanSavedReport(input: unknown): SavedReportInput {
  const value = (input ?? {}) as Record<string, unknown>
  const name = String(value.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!name) throw new Error('Give the saved report a name.')
  const reportType = String(value.reportType ?? '')
  const def = reportDef(reportType)
  if (!def || reportType === 'detailed') throw new Error('Choose a report to save.')
  const preset = String(value.preset ?? '') as DatePreset
  if (!PRESETS.has(preset)) throw new Error('Choose a date range for the saved report.')
  const schedule = String(value.schedule ?? 'none') as ReportSchedule
  if (!SCHEDULES.some((item) => item.id === schedule)) throw new Error('Choose how often to save the report.')
  const format = String(value.format ?? 'xlsx') as ReportFileFormat
  if (format !== 'xlsx' && format !== 'csv') throw new Error('Choose Excel or CSV.')
  const folder = value.folder ? String(value.folder) : null
  if (schedule !== 'none' && !folder) throw new Error('Choose the folder the report is saved to.')
  // Only the filters this report has.
  const all = cleanFilters(value.filters)
  const filters: ReportFilters = {}
  for (const key of def.filters) {
    const field = FILTER_FIELDS[key]
    if (all[field] !== undefined && all[field] !== null) (filters as Record<string, unknown>)[field] = all[field]
  }
  return { name, reportType, preset, filters, schedule, format, folder }
}

/** Local day the current day, week (from Monday) or month started. */
export function periodStart(schedule: ReportSchedule, now: Date): string | null {
  if (schedule === 'none') return null
  if (schedule === 'daily') return dayOf(now)
  if (schedule === 'monthly') return dayOf(new Date(now.getFullYear(), now.getMonth(), 1))
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7))
  return dayOf(day)
}

/** Whether a scheduled report has not yet been written this day, week or month. */
export function scheduleDue(schedule: ReportSchedule, lastRunAt: string | null, now: Date = new Date()): boolean {
  const start = periodStart(schedule, now)
  if (!start) return false
  if (!lastRunAt) return true
  const last = new Date(lastRunAt)
  if (Number.isNaN(last.getTime())) return true
  return parseDay(dayOf(last)).getTime() < parseDay(start).getTime()
}

/** A file name from the report's name and dates: letters, digits, - and _ only. */
export function reportFileName(name: string, from: string, to: string, format: ReportFileFormat): string {
  const base = name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'report'
  return `${base}_${from === to ? from : `${from}_to_${to}`}.${format}`
}

/** Questions to paste into an approved AI tool with the AI export, per area. */
export const AI_QUESTIONS: Array<{ area: string; questions: string[] }> = [
  {
    area: 'Sales and profit',
    questions: [
      'Compare this period with the period before: what changed most in sales, bills and average bill, and what are the likely reasons?',
      'Which categories and products grew or fell the most? Which ones give the most profit, and which sell a lot but earn little?',
      'Which days of the week and hours are busiest and quietest? How should I plan staff and offers around them?',
      'Are discounts and offers bringing in more sales, or only lowering the bill? Which ones should I stop or change?',
    ],
  },
  {
    area: 'Customers',
    questions: [
      'Which customer codes bought less than in the period before, or have stopped coming? Which ones should I contact first?',
      'How much of my sales comes from regular customers compared with walk-ins? How can I grow the regular group?',
      'Which customers have unpaid dues that are getting old, and how should I follow them up politely?',
    ],
  },
  {
    area: 'Stock and purchases',
    questions: [
      'Which products are likely to run out soon and should be ordered now? Which ones are overstocked for how fast they sell?',
      'Which items are close to expiry or slow moving, and what can I do to sell them before they are wasted?',
      'Are my purchase prices going up for any products? Should I change selling prices or suppliers?',
    ],
  },
  {
    area: 'Staff, cash and delivery',
    questions: [
      'Compare the staff codes: bills per hour, removed items, discounts and cash differences. Is anything unusual that I should check?',
      'Are there days with cash shortages or many removed items? Is there a pattern by staff code, day or time?',
      'How are deliveries doing: on-time share, delivery charges compared with cost, and which areas order the most?',
    ],
  },
]

/** All the questions as text to copy, with a short note to the AI tool first. */
export function aiQuestionsText(area?: string): string {
  const groups = area ? AI_QUESTIONS.filter((group) => group.area === area) : AI_QUESTIONS
  const intro = 'The attached file is a report from my supermarket billing system. Customers, staff and delivery staff are shown as codes. Answer using only the figures in the file, and say when the data is not enough.'
  return [intro, '', ...groups.flatMap((group) => [`${group.area}:`, ...group.questions.map((question, index) => `${index + 1}. ${question}`), ''])].join('\n').trim()
}
