import { useState } from 'react'
import { DATE_PRESETS, displayDay, presetRange, type DatePreset, type DayRange } from '@shop/core/reportDates'
import { columnLabel, columnTotals, formatCell, isNumericColumn, visibleColumns } from '@shop/core/reportTable'
import { getSettings, REPORT_GROUPS, REPORTS, type ReportDefinition } from '@shop/data'
import { printReport, shareReportCsv, shareReportExcel, type ReportPaper } from '../flows/reportFiles'
import { useLang } from '../lang'
import { Problem, Screen, useAction, useLoad } from '../ui'
import type { Session } from './Main'

/** The list of reports; choosing one opens it. */
export function Reports({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const [open, setOpen] = useState<ReportDefinition | null>(null)
  if (open) return <ReportView session={session} report={open} onBack={() => setOpen(null)} />
  return (
    <Screen title={t('Reports')} onBack={onBack}>
      {REPORT_GROUPS.map((group) => {
        const reports = REPORTS.filter((report) => report.group === group.id)
        if (!reports.length) return null
        return (
          <section key={group.id}>
            <h2>{t(group.title)}</h2>
            <div className="list">
              {reports.map((report) => (
                <button key={report.id} type="button" className="row" onClick={() => setOpen(report)}>
                  <span><b>{t(report.title)}</b><small>{t(report.description)}</small></span><span>›</span>
                </button>
              ))}
            </div>
          </section>
        )
      })}
    </Screen>
  )
}

/** Rows shown on the screen at once; the files always carry every row. */
const ON_SCREEN = 200

function ReportView({ session, report, onBack }: { session: Session; report: ReportDefinition; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [preset, setPreset] = useState<DatePreset | 'custom'>('thisMonth')
  const [range, setRange] = useState<DayRange>(() => presetRange('thisMonth', shop.ctx.now()))
  const [all, setAll] = useState(false)
  const { busy, error, run } = useAction()
  const valid = range.from <= range.to
  const { value: rows, error: loadError, loading } = useLoad(async () => (valid ? report.run(shop.ctx, range) : []), [report.id, range.from, range.to])
  const keys = rows ? visibleColumns(rows) : []
  const totals = rows ? columnTotals(rows) : {}
  const shown = rows ? (all ? rows : rows.slice(0, ON_SCREEN)) : []
  const dates = report.usesDates ? `${displayDay(range.from)} – ${displayDay(range.to)}` : t('As it stands now')

  const paper = async (): Promise<ReportPaper> => {
    const settings = await getSettings(shop.ctx)
    return { title: t(report.title), lines: [settings.storeName, dates].filter(Boolean), rows: rows ?? [], label: (text) => t(text) }
  }
  const choose = (next: DatePreset | 'custom') => {
    setPreset(next)
    setAll(false)
    if (next !== 'custom') setRange(presetRange(next, shop.ctx.now()))
  }

  return (
    <Screen title={t(report.title)} onBack={onBack}>
      <p className="hint">{t(report.description)}</p>
      {report.usesDates && (
        <div className="form">
          <label>{t('Dates')}
            <select value={preset} onChange={(e) => choose(e.target.value as DatePreset | 'custom')}>
              {DATE_PRESETS.map((item) => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
              <option value="custom">{t('Choose dates')}</option>
            </select>
          </label>
          {preset === 'custom' && (
            <div className="pair">
              <label>{t('From')}<input type="date" value={range.from} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} /></label>
              <label>{t('To')}<input type="date" value={range.to} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} /></label>
            </div>
          )}
        </div>
      )}
      <p className="hint">{dates}</p>
      <Problem text={valid ? loadError || error : t('The first date must not be after the last date.')} />
      {loading && <p className="hint">{t('Please wait…')}</p>}
      {rows && !rows.length && !loading && <p className="hint">{t('Nothing to show for these dates.')}</p>}
      {rows && rows.length > 0 && (
        <>
          <div className="table-wrap">
            <table className="report">
              <thead><tr>{keys.map((key) => <th key={key} className={isNumericColumn(key, rows) ? 'n' : ''}>{t(columnLabel(key))}</th>)}</tr></thead>
              <tbody>
                {shown.map((row, at) => (
                  <tr key={at}>{keys.map((key) => <td key={key} className={isNumericColumn(key, rows) ? 'n' : ''}>{typeof row[key] === 'string' && row[key] ? t(String(row[key])) : formatCell(key, row[key])}</td>)}</tr>
                ))}
              </tbody>
              {Object.keys(totals).length > 0 && (
                <tfoot><tr>{keys.map((key, at) => <td key={key} className={isNumericColumn(key, rows) ? 'n' : ''}>{key in totals ? formatCell(key, totals[key]) : at === 0 ? t('Total') : ''}</td>)}</tr></tfoot>
              )}
            </table>
          </div>
          {rows.length > shown.length && <button type="button" onClick={() => setAll(true)}>{t('Show all {count} lines', { count: rows.length })}</button>}
          <div className="pair">
            <button type="button" disabled={busy} onClick={() => void run(async () => shareReportExcel(shop, await paper()))}>{t('Send as Excel')}</button>
            <button type="button" disabled={busy} onClick={() => void run(async () => shareReportCsv(shop, await paper()))}>{t('Send as CSV')}</button>
          </div>
          <button type="button" disabled={busy} onClick={() => void run(async () => printReport(shop, await paper()))}>{t('Print or save as PDF')}</button>
        </>
      )}
    </Screen>
  )
}
