import { useEffect, useState, type FormEvent } from 'react'
import type { ReportDef } from '@shop/core/reportCatalog'
import { compareRows, compareTotals, showCell } from '@shop/core/reportCompare'
import { DATE_PRESETS, displayDay, presetRange, previousRange, type DatePreset, type DayRange } from '@shop/core/reportDates'
import { columnLabel, columnTotals, formatCell, isMoneyColumn, isNumericColumn, visibleColumns, type ReportRow } from '@shop/core/reportTable'
import { SCHEDULES, type ReportFileFormat, type ReportSchedule } from '@shop/core/savedReports'
import { deleteSavedReport, getSettings, listSavedReports, REPORT_GROUPS, REPORTS, saveReport, type ReportDefinition, type SavedReportEntry } from '@shop/data'
import { writeDueSavedReports } from '../flows/accountantFiles'
import { printReport, shareReportCsv, shareReportExcel, type ReportPaper } from '../flows/reportFiles'
import { useLang } from '../lang'
import { Problem, Screen, Sheet, useAction, useLoad } from '../ui'
import type { Session } from './Main'

/**
 * How a report compares with the period before and what its chart shows:
 * `key` is the column that names the same thing in both periods (a product,
 * an hour); `value` the figure compared and drawn. Reports of single days or
 * months have no `key`: their lines are different days, so only the totals
 * are compared.
 */
const SHAPES: Record<string, { key?: string; value: string; chart?: string }> = {
  'sales-daily': { value: 'totalAmount', chart: 'period' },
  'sales-monthly': { value: 'totalAmount', chart: 'period' },
  'sales-hourly': { key: 'hour', value: 'totalAmount', chart: 'hour' },
  'sales-products': { key: 'productName', value: 'totalSales', chart: 'productName' },
  'profit-products': { key: 'productName', value: 'profit', chart: 'productName' },
  'profit-categories': { key: 'categoryName', value: 'profit', chart: 'categoryName' },
  'payment-methods': { key: 'paymentMethod', value: 'totalAmount', chart: 'paymentMethod' },
  'gst-rates': { key: 'gstSlab', value: 'taxableAmount' },
  'customer-sales': { key: 'customerName', value: 'totalAmount', chart: 'customerName' },
  'staff-cashiers': { key: 'cashier', value: 'totalAmount', chart: 'cashier' },
  'profit-monthly': { value: 'profit', chart: 'period' },
  'expenses-category': { key: 'categoryName', value: 'amount', chart: 'categoryName' },
}

/** The list of reports; choosing one opens it. */
export function Reports({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [open, setOpen] = useState<{ report: ReportDefinition; preset?: DatePreset } | null>(null)
  const [turn, setTurn] = useState(0)
  const { error, run } = useAction()
  const saved = useLoad(() => listSavedReports(shop.ctx), [shop, turn])
  // Saved reports on a schedule are written when the app is opened here, like the daily backup: nothing runs in the background.
  useEffect(() => {
    void writeDueSavedReports(shop).then((written) => { if (written > 0) setTurn((n) => n + 1) })
  }, [shop])
  if (open) return <ReportView session={session} report={open.report} startPreset={open.preset} onBack={() => { setOpen(null); setTurn((n) => n + 1) }} />
  const openSaved = (entry: SavedReportEntry) => {
    const report = REPORTS.find((item) => item.id === entry.reportId)
    if (report) setOpen({ report, preset: entry.preset })
  }
  return (
    <Screen title={t('Reports')} onBack={onBack}>
      <Problem text={saved.error || error} />
      {saved.value && saved.value.length > 0 && (
        <section>
          <h2>{t('Saved reports')}</h2>
          <div className="list">
            {saved.value.map((entry) => (
              <div key={entry.id} className="pair">
                <button type="button" className="row" onClick={() => openSaved(entry)}>
                  <span>
                    <b>{entry.name}</b>
                    <small>{t(entry.reportTitle || 'This report is no longer available.')} · {t(DATE_PRESETS.find((item) => item.id === entry.preset)?.label ?? '')}{entry.schedule !== 'none' ? ` · ${t(SCHEDULES.find((item) => item.id === entry.schedule)?.label ?? '')}` : ''}</small>
                    {entry.lastError ? <small className="owes">{t('The file could not be written: {problem}', { problem: t(entry.lastError) })}</small> : entry.lastFile ? <small>{t('Last file: {file}', { file: entry.lastFile })}</small> : null}
                  </span>
                  <span>›</span>
                </button>
                <button type="button" className="quiet" style={{ flex: 'none' }} aria-label={t('Remove {name}', { name: entry.name })} onClick={() => void run(async () => { await deleteSavedReport(shop.ctx, session.actor, entry.id); setTurn((n) => n + 1) })}>✕</button>
              </div>
            ))}
          </div>
        </section>
      )}
      {REPORT_GROUPS.map((group) => {
        const reports = REPORTS.filter((report) => report.group === group.id)
        if (!reports.length) return null
        return (
          <section key={group.id}>
            <h2>{t(group.title)}</h2>
            <div className="list">
              {reports.map((report) => (
                <button key={report.id} type="button" className="row" onClick={() => setOpen({ report })}>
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

/** Bars drawn on the screen at once; a longer report shows its first lines. */
const BARS = 31

/** One figure per line as bars, drawn with plain SVG. The table below it has the exact numbers. */
function BarChart({ rows, label, value, title }: { rows: ReportRow[]; label: string; value: string; title: string }) {
  const bars = rows.slice(0, BARS).map((row) => ({ name: String(row[label] ?? ''), amount: Number(row[value]) || 0 }))
  const top = Math.max(...bars.map((bar) => Math.abs(bar.amount)), 0)
  if (bars.length < 2 || top <= 0) return null
  const line = 26
  const [left, width, right] = [112, 180, 88]
  const clip = (text: string) => (text.length > 15 ? `${text.slice(0, 14)}…` : text)
  return (
    <svg role="img" aria-label={title} viewBox={`0 0 ${left + width + right} ${bars.length * line}`} style={{ width: '100%', height: 'auto', display: 'block', margin: '8px 0' }}>
      {bars.map((bar, at) => (
        <g key={at} transform={`translate(0 ${at * line})`}>
          <text x={left - 6} y={line / 2} textAnchor="end" dominantBaseline="central" fontSize="11" fill="currentColor">{clip(bar.name)}</text>
          {/* A loss is drawn hollow, so it is not read as a gain. */}
          <rect x={left} y={5} width={Math.max((Math.abs(bar.amount) / top) * width, 1)} height={line - 10} rx={2} fill={bar.amount < 0 ? 'none' : 'currentColor'} stroke="currentColor" opacity={0.75} />
          <text x={left + Math.max((Math.abs(bar.amount) / top) * width, 1) + 5} y={line / 2} dominantBaseline="central" fontSize="11" fill="currentColor">{formatCell(value, bar.amount)}</text>
        </g>
      ))}
    </svg>
  )
}

function ReportView({ session, report, startPreset, onBack }: { session: Session; report: ReportDefinition; startPreset?: DatePreset; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [preset, setPreset] = useState<DatePreset | 'custom'>(startPreset ?? 'thisMonth')
  const [range, setRange] = useState<DayRange>(() => presetRange(startPreset ?? 'thisMonth', shop.ctx.now()))
  const [all, setAll] = useState(false)
  const [compare, setCompare] = useState(false)
  const [saving, setSaving] = useState(false)
  const [said, setSaid] = useState('')
  const { busy, error, run } = useAction()
  const valid = range.from <= range.to
  const shape = SHAPES[report.id]
  const before = previousRange(range)
  const { value: plain, error: loadError, loading } = useLoad(async () => (valid ? report.run(shop.ctx, range) : []), [report.id, range.from, range.to])
  const { value: earlier, error: earlierError } = useLoad(async () => (compare && valid && report.usesDates ? report.run(shop.ctx, before) : null), [report.id, range.from, range.to, compare])
  const comparing = compare && report.usesDates && Boolean(earlier)
  // Line by line only where a line means the same thing in both periods; otherwise the totals are compared below.
  const def = { compareKey: shape?.key, compareValue: shape?.value } as ReportDef
  const rows = plain && comparing && shape?.key ? compareRows(def, plain, earlier ?? []) : plain
  const changes = plain && comparing ? compareTotals(plain, earlier ?? []) : []
  const keys = rows ? visibleColumns(rows) : []
  const totals = rows ? columnTotals(rows) : {}
  const shown = rows ? (all ? rows : rows.slice(0, ON_SCREEN)) : []
  const dates = report.usesDates ? `${displayDay(range.from)} – ${displayDay(range.to)}` : t('As it stands now')
  const cell = (key: string, value: ReportRow[string]) => (typeof value === 'string' && value ? t(value) : showCell(def, key, value))

  const paper = async (): Promise<ReportPaper> => {
    const settings = await getSettings(shop.ctx)
    const lines = [settings.storeName, dates, comparing ? t('Compared with {from} – {to}', { from: displayDay(before.from), to: displayDay(before.to) }) : ''].filter(Boolean)
    return { title: t(report.title), lines, rows: rows ?? [], label: (text) => t(text) }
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
      {report.usesDates && (
        <label className="check"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />{t('Compare with the period before')}</label>
      )}
      {comparing && <p className="hint">{t('Compared with {from} – {to}', { from: displayDay(before.from), to: displayDay(before.to) })}</p>}
      <Problem text={valid ? loadError || earlierError || error : t('The first date must not be after the last date.')} />
      {said && <p className="hint" role="status">{said}</p>}
      {loading && <p className="hint">{t('Please wait…')}</p>}
      {rows && !rows.length && !loading && <div className="empty"><i aria-hidden="true">📄</i><p>{t('Nothing to show for these dates.')}</p></div>}
      {rows && rows.length > 0 && (
        <>
          {changes.length > 0 && (
            <div className="table-wrap">
              <table className="report" aria-label={t('Compared with the period before')}>
                <thead><tr><th>{t('Total')}</th><th className="n">{t('These dates')}</th><th className="n">{t('Period before')}</th><th className="n">{t('Change')}</th></tr></thead>
                <tbody>
                  {changes.map((change) => (
                    <tr key={change.key}>
                      <td>{t(change.label)}</td>
                      <td className="n">{formatCell(isMoneyColumn(change.key) ? 'totalAmount' : change.key, change.now)}</td>
                      <td className="n">{formatCell(isMoneyColumn(change.key) ? 'totalAmount' : change.key, change.before)}</td>
                      <td className="n">{change.change === null ? '—' : `${change.change > 0 ? '+' : ''}${change.change}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {shape?.chart && plain && <BarChart rows={plain} label={shape.chart} value={shape.value} title={t('Chart: {name}', { name: t(columnLabel(shape.value)) })} />}
          <div className="table-wrap">
            <table className="report">
              <thead><tr>{keys.map((key) => <th key={key} className={isNumericColumn(key, rows) ? 'n' : ''}>{t(columnLabel(key))}</th>)}</tr></thead>
              <tbody>
                {shown.map((row, at) => (
                  <tr key={at}>{keys.map((key) => <td key={key} className={isNumericColumn(key, rows) ? 'n' : ''}>{cell(key, row[key])}</td>)}</tr>
                ))}
              </tbody>
              {Object.keys(totals).length > 0 && (
                <tfoot><tr>{keys.map((key, at) => <td key={key} className={isNumericColumn(key, rows) ? 'n' : ''}>{key in totals ? formatCell(key, totals[key]) : at === 0 ? t('Total') : ''}</td>)}</tr></tfoot>
              )}
            </table>
          </div>
          {rows.length > shown.length && <button type="button" onClick={() => setAll(true)}>{t('Show all {count} lines', { count: rows.length })}</button>}
          <div className="pair">
            <button type="button" disabled={busy} className="soft-good" onClick={() => void run(async () => shareReportExcel(shop, await paper()))}><span aria-hidden="true">▦ </span>{t('Send as Excel')}</button>
            <button type="button" disabled={busy} className="soft-info" onClick={() => void run(async () => shareReportCsv(shop, await paper()))}><span aria-hidden="true">≡ </span>{t('Send as CSV')}</button>
          </div>
          <button type="button" disabled={busy} className="soft-warn" onClick={() => void run(async () => printReport(shop, await paper()))}><span aria-hidden="true">🖨 </span>{t('Print or save as PDF')}</button>
        </>
      )}
      <button type="button" className="dashed" disabled={busy} onClick={() => { setSaid(''); setSaving(true) }}><span aria-hidden="true">☆ </span>{t('Save this report')}</button>
      {saving && (
        <SaveSheet session={session} report={report} preset={report.usesDates ? preset : 'today'} onClose={() => setSaving(false)} onSaved={(name) => { setSaving(false); setSaid(t('Saved as {name}. It is at the top of Reports.', { name })) }} />
      )}
    </Screen>
  )
}

/** Keeps the report with its quick date range under a name; with a schedule it is also written as a file beside the backups. */
function SaveSheet({ session, report, preset, onClose, onSaved }: { session: Session; report: ReportDefinition; preset: DatePreset | 'custom'; onClose: () => void; onSaved: (name: string) => void }) {
  const { t } = useLang()
  const label = DATE_PRESETS.find((item) => item.id === preset)?.label
  const [name, setName] = useState(() => (report.usesDates && label ? `${t(report.title)}, ${t(label)}` : t(report.title)).slice(0, 60))
  const [schedule, setSchedule] = useState<ReportSchedule>('none')
  const [format, setFormat] = useState<ReportFileFormat>('xlsx')
  const { busy, error, setError, run } = useAction()

  function save(event: FormEvent) {
    event.preventDefault()
    // Fixed dates would show the same old days every time, which is not what a saved report is for.
    if (preset === 'custom') return setError(t('Choose one of the quick date ranges (Today, This month…) to save this report.'))
    void run(async () => onSaved((await saveReport(session.shop.ctx, session.actor, { name, reportId: report.id, preset, schedule, format })).name))
  }

  return (
    <Sheet title={t('Save this report')} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <label>{t('Name')}<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
        {report.usesDates && label && <p className="hint">{t('It opens with the dates of “{range}” on the day it is opened.', { range: t(label) })}</p>}
        <label>{t('Write a file on its own')}
          <select value={schedule} onChange={(e) => setSchedule(e.target.value as ReportSchedule)}>
            {SCHEDULES.map((item) => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
          </select>
        </label>
        {schedule !== 'none' && (
          <>
            <label>{t('File')}
              <select value={format} onChange={(e) => setFormat(e.target.value as ReportFileFormat)}>
                <option value="xlsx">Excel</option>
                <option value="csv">CSV</option>
              </select>
            </label>
            <p className="hint">{t('The file is written into Documents/ShopBackups on this phone, beside the backups, the first time Reports is opened that day, week or month.')}</p>
          </>
        )}
        <Problem text={error} />
        <button type="submit" className="primary" disabled={busy}>{t('Save')}</button>
      </form>
    </Sheet>
  )
}
