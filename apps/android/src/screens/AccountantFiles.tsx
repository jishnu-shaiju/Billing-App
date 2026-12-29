import { useState } from 'react'
import { previousMonth } from '@shop/core/monthPack'
import { DATE_PRESETS, dayOf, displayDay, presetRange, type DatePreset, type DayRange } from '@shop/core/reportDates'
import { TALLY_LEDGER_LABELS, type TallyLedgerNames, type TallyOptions } from '@shop/core/tally'
import { aiQuestions, getTallyOptions, saveTallyOptions, type TallyExport } from '@shop/data'
import { can } from '../can'
import { previewTally, shareAiExport, shareGstPack, shareMonthPack, shareTally } from '../flows/accountantFiles'
import { useLang } from '../lang'
import { Problem, Screen, Sheet, rupees, useAction, useLoad } from '../ui'
import type { Session } from './Main'

const LEDGER_KEYS = Object.keys(TALLY_LEDGER_LABELS) as Array<keyof TallyLedgerNames>

/** Files for the accountant: the GST filing pack, Tally, the month-end pack and the file for an AI tool. */
export function AccountantFiles({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [preset, setPreset] = useState<DatePreset | 'custom'>('lastMonth')
  const [range, setRange] = useState<DayRange>(() => presetRange('lastMonth', shop.ctx.now()))
  const [month, setMonth] = useState(() => previousMonth(dayOf(shop.ctx.now())))
  const [said, setSaid] = useState('')
  const [tally, setTally] = useState(false)
  const [questions, setQuestions] = useState('')
  const { busy, error, run } = useAction()
  const valid = range.from <= range.to

  if (!can(session.user, 'reports')) {
    return <Screen title={t('Files for the accountant')} onBack={onBack}><p className="hint">{t('Only a Manager or the owner can open this.')}</p></Screen>
  }

  const choose = (next: DatePreset | 'custom') => {
    setPreset(next)
    if (next !== 'custom') setRange(presetRange(next, shop.ctx.now()))
  }
  const act = (work: () => Promise<string>) => {
    setSaid('')
    void run(async () => setSaid(t('{file} is ready to send.', { file: await work() })))
  }

  return (
    <Screen title={t('Files for the accountant')} onBack={onBack}>
      <p className="hint">{t('Each file opens the share screen: send it by WhatsApp or email, or save it on the phone. Nothing is sent by the app itself.')}</p>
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
      <p className="hint">{displayDay(range.from)} – {displayDay(range.to)}</p>
      <Problem text={valid ? error : t('The first date must not be after the last date.')} />
      {said && <p className="hint" role="status">{said}</p>}

      <div className="list">
        <button type="button" className="row" disabled={busy || !valid} onClick={() => act(() => shareGstPack(shop, range, t('GST filing pack')))}>
          <span><b>{t('GST filing pack')}</b><small>{t('One Excel workbook for these dates: GSTR-3B summary, B2B bills, B2C by rate, credit notes, HSN and documents issued.')}</small></span><span>›</span>
        </button>
        <button type="button" className="row" disabled={busy || !valid} onClick={() => { setSaid(''); setTally(true) }}>
          <span><b>{t('Tally files')}</b><small>{t('Ledgers and vouchers for these dates, to import into Tally.')}</small></span><span>›</span>
        </button>
        <button type="button" className="row" disabled={busy || !valid} onClick={() => act(async () => {
          const sent = await shareAiExport(shop, range, t('File for an AI tool'))
          setQuestions(sent.questions)
          return sent.fileName
        })}>
          <span><b>{t('File for an AI tool')}</b><small>{t('The figures of these dates against the dates before, with questions ready to ask. Customers and staff are codes only: no names, no phone numbers.')}</small></span><span>›</span>
        </button>
      </div>

      <h2>{t('Month-end pack')}</h2>
      <p className="hint">{t('One zip for a month: sales by day, GST, HSN, returns, purchases, expenses, profit, dues, stock value, the GST filing pack and the Tally files.')}</p>
      <div className="form">
        <label>{t('Month')}<input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
        <button type="button" className="primary" disabled={busy} onClick={() => act(async () => (await shareMonthPack(shop, month, t('Month-end pack'))).fileName)}>{t('Send the month-end pack')}</button>
      </div>

      {tally && <TallySheet session={session} range={range} onClose={() => setTally(false)} onSent={(file) => { setTally(false); setSaid(t('{file} is ready to send.', { file })) }} />}
      {questions && (
        <Sheet title={t('Questions to ask')} onClose={() => setQuestions('')}>
          <p className="hint">{t('Give the file to the AI tool, then ask these. Copy them from here.')}</p>
          {aiQuestions().map((group) => (
            <section key={group.area}>
              <h3>{group.area}</h3>
              <ol>{group.questions.map((question) => <li key={question}>{question}</li>)}</ol>
            </section>
          ))}
          <button type="button" className="primary" onClick={() => void shop.platform.files.shareText(t('Questions to ask'), questions)}>{t('Send the questions')}</button>
        </Sheet>
      )}
    </Screen>
  )
}

/** The Tally choices (remembered) and what the files will hold, before they are sent. */
function TallySheet({ session, range, onClose, onSent }: { session: Session; range: DayRange; onClose: () => void; onSent: (file: string) => void }) {
  const { t } = useLang()
  const { shop } = session
  const [options, setOptions] = useState<TallyOptions | null>(null)
  const [names, setNames] = useState(false)
  const { busy, error, run } = useAction()
  const loaded = useLoad(async () => {
    const saved = await getTallyOptions(shop.ctx)
    setOptions(saved)
    return saved
  }, [shop])
  const preview = useLoad<TallyExport | null>(async () => (options ? previewTally(shop, range, options) : null), [options, range.from, range.to])
  const set = (patch: Partial<TallyOptions>) => options && setOptions({ ...options, ...patch })
  const counts = preview.value?.build.counts
  const totals = preview.value?.build.totals
  const nothing = preview.value ? preview.value.build.vouchers.length === 0 : false

  const send = () => void run(async () => {
    if (!options) return
    // The names are kept first, so the accountant's ledgers are typed only once.
    const kept = await saveTallyOptions(shop.ctx, session.actor, options)
    onSent((await shareTally(shop, range, kept, t('Tally files'))).fileName)
  })

  return (
    <Sheet title={t('Tally files')} onClose={onClose}>
      <p className="hint">{displayDay(range.from)} – {displayDay(range.to)}</p>
      <Problem text={loaded.error || preview.error || error} />
      {options && (
        <>
          <div className="form">
            <label>{t('Sales vouchers')}
              <select value={options.sales} onChange={(e) => set({ sales: e.target.value === 'bill' ? 'bill' : 'day' })}>
                <option value="day">{t('One for each day')}</option>
                <option value="bill">{t('One for each bill')}</option>
              </select>
            </label>
            <label>{t('Credit customers and suppliers')}
              <select value={options.parties} onChange={(e) => set({ parties: e.target.value === 'one' ? 'one' : 'each' })}>
                <option value="each">{t('A ledger for each one')}</option>
                <option value="one">{t('One ledger for all customers, one for all suppliers')}</option>
              </select>
            </label>
            <label className="check"><input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} />{t('Change the ledger names')}</label>
            {names && (
              <>
                <p className="hint">{t('Type each name exactly as the ledger is called in Tally. The names are remembered.')}</p>
                {LEDGER_KEYS.map((key) => (
                  <label key={key}>{t(TALLY_LEDGER_LABELS[key])}
                    <input value={options.ledgers[key]} maxLength={100} onChange={(e) => set({ ledgers: { ...options.ledgers, [key]: e.target.value } })} />
                  </label>
                ))}
              </>
            )}
          </div>
          {counts && totals && (
            <dl className="sums">
              <div className="sum-row"><dt>{t('Sales vouchers')}: {counts.Sales}</dt><dd>{rupees(totals.sales, true)}</dd></div>
              <div className="sum-row"><dt>{t('Credit notes')}: {counts['Credit Note']}</dt><dd>{rupees(totals.returns, true)}</dd></div>
              <div className="sum-row"><dt>{t('Purchases')}: {counts.Purchase}</dt><dd>{rupees(totals.purchases, true)}</dd></div>
              <div className="sum-row"><dt>{t('Received from customers')}: {counts.Receipt}</dt><dd>{rupees(totals.receipts, true)}</dd></div>
              <div className="sum-row"><dt>{t('Paid to suppliers')}: {counts.Payment}</dt><dd>{rupees(totals.payments, true)}</dd></div>
            </dl>
          )}
          {preview.value?.build.warnings.map((warning) => <p key={warning} className="warn">{warning}</p>)}
          {preview.value && preview.value.leftOut > 0 && <p className="warn">{t('{count} entries of money that came back from a supplier or was handed back to a customer are not in the files. Enter them in Tally by hand.', { count: preview.value.leftOut })}</p>}
          {nothing && <p className="hint">{t('Nothing to export for these dates.')}</p>}
          <p className="hint">{t('In Tally, take a backup first. Then import the ledgers file, and after it the vouchers file.')}</p>
          <button type="button" className="primary" disabled={busy || nothing || !preview.value} onClick={send}>{t('Send the Tally files')}</button>
        </>
      )}
    </Sheet>
  )
}
