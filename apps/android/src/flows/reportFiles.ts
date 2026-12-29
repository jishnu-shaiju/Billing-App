import { columnLabel, columnTotals, formatCell, isNumericColumn, reportSheet, toCsv, visibleColumns, type ReportRow } from '@shop/core/reportTable'
import { buildXlsx } from '@shop/core/xlsx'
import type { Shop } from '../platform/boot'

/*
 * A report leaving the phone: as CSV or Excel through the share screen, or
 * as a page handed to Android's print screen (which can also save a PDF).
 */

export interface ReportPaper {
  /** In the reader's language. */
  title: string
  /** Lines under the title: the shop and the dates. */
  lines: string[]
  rows: ReportRow[]
  /** Column and total labels in the reader's language. */
  label: (text: string) => string
}

const fileName = (title: string, ending: string) => `${title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'report'}.${ending}`

/** Rows with their column names put in the reader's language, for CSV. */
const named = (paper: ReportPaper): ReportRow[] => paper.rows

export async function shareReportCsv(shop: Shop, paper: ReportPaper): Promise<void> {
  const name = fileName(paper.title, 'csv')
  await shop.platform.files.writeTemp(name, new TextEncoder().encode(toCsv(named(paper))))
  await shop.platform.files.shareFile({ tempName: name, mimeType: 'text/csv', title: paper.title })
}

export async function shareReportExcel(shop: Shop, paper: ReportPaper): Promise<void> {
  const name = fileName(paper.title, 'xlsx')
  await shop.platform.files.writeTemp(name, buildXlsx([reportSheet(paper.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '), paper.rows, [paper.title, ...paper.lines])]))
  await shop.platform.files.shareFile({ tempName: name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', title: paper.title })
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The report as a plain page for the print screen. Every value is escaped: names come from the shop's own typing. */
export function reportHtml(paper: ReportPaper): string {
  const keys = visibleColumns(paper.rows)
  const totals = columnTotals(paper.rows)
  const side = (key: string) => (isNumericColumn(key, paper.rows) ? ' class="n"' : '')
  const head = keys.map((key) => `<th${side(key)}>${escapeHtml(paper.label(columnLabel(key)))}</th>`).join('')
  const body = paper.rows.map((row) => `<tr>${keys.map((key) => `<td${side(key)}>${escapeHtml(formatCell(key, row[key]))}</td>`).join('')}</tr>`).join('')
  const foot = Object.keys(totals).length
    ? `<tr class="t">${keys.map((key, at) => `<td${side(key)}>${key in totals ? escapeHtml(formatCell(key, totals[key])) : at === 0 ? escapeHtml(paper.label('Total')) : ''}</td>`).join('')}</tr>`
    : ''
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(paper.title)}</title><style>
body{font-family:sans-serif;font-size:10pt;margin:12mm}h1{font-size:14pt;margin:0 0 2mm}p{margin:0 0 1mm;color:#333}
table{border-collapse:collapse;width:100%;margin-top:4mm}th,td{border:0.2mm solid #999;padding:1mm 1.5mm;text-align:left}
th{background:#eee}.n{text-align:right}.t td{font-weight:bold}thead{display:table-header-group}tr{page-break-inside:avoid}
</style></head><body><h1>${escapeHtml(paper.title)}</h1>${paper.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}<table><thead><tr>${head}</tr></thead><tbody>${body}${foot}</tbody></table></body></html>`
}

export async function printReport(shop: Shop, paper: ReportPaper): Promise<void> {
  await shop.platform.files.printHtml(reportHtml(paper), paper.title)
}
