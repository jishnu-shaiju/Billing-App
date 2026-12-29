import { useState, type FormEvent } from 'react'
import { DENOMINATIONS, countsTotal, type NoteCounts } from '@shop/core/cashRegister'
import { SAFE_DROP_REASON } from '@shop/core/voids'
import {
  addCashMovement, cancelCashMovement, cashCloseReminder, cashDaySummary, cashDifferenceNeedsApproval, CASH_REASONS, closeCashDay, drawerOverLimit, getSettings, listCashDays, openCashDay, openCashDaySummary,
  localDay, openingSuggestion, ShopError,
  type CashDaySummary, type CashMovement,
} from '@shop/data'
import { can } from '../can'
import { shareDaySummary } from '../flows/daySummary'
import { useLang } from '../lang'
import { NumberInput, Problem, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../ui'
import { METHOD_NAMES } from './Customers'
import type { Session } from './Main'

type Counts = Record<number, string>

const cleanCounts = (typed: Counts): NoteCounts => {
  const result: NoteCounts = {}
  for (const note of DENOMINATIONS) {
    const count = Math.floor(toNumber(typed[note] ?? ''))
    if (count > 0) result[note] = count
  }
  return result
}

/** The cash drawer: opening the day, cash in and out, closing with a count, and the days before. */
export function CashRegister({ session, onBack, onPrint }: { session: Session; onBack: () => void; onPrint?: (summary: CashDaySummary) => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const senior = can(user, 'approve')
  const [view, setView] = useState<'now' | 'close' | 'past' | { day: string }>('now')
  const [sheet, setSheet] = useState<'none' | 'in' | 'out' | 'safe' | { cancel: CashMovement }>('none')
  const data = useLoad(async () => {
    const [summary, suggestion, settings, reminder] = await Promise.all([openCashDaySummary(shop.ctx), openingSuggestion(shop.ctx), getSettings(shop.ctx), cashCloseReminder(shop.ctx)])
    return { summary, suggestion, settings, reminder }
  }, [shop, view, sheet])

  if (view === 'past') return <PastDays session={session} onBack={() => setView('now')} onOpen={(day) => setView({ day })} />
  if (typeof view === 'object') return <DayView session={session} id={view.day} onBack={() => setView('past')} onPrint={onPrint} />
  const summary = data.value?.summary
  if (view === 'close' && summary && data.value) {
    return <CloseDay session={session} summary={summary} limit={data.value.settings.cashDifferenceLimit} senior={senior} onBack={() => setView('now')} onClosed={(day) => setView({ day })} />
  }

  return (
    <Screen title={t('Cash register')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setView('past')}>{t('Past days')}</button>}>
      <Problem text={data.error} />
      {!data.value && data.loading && <p className="hint">{t('Please wait…')}</p>}
      {data.value && !summary && <OpenDay session={session} left={data.value.suggestion?.left ?? null} onOpened={data.reload} />}
      {data.value && summary && (
        <>
          <div className="tile">
            <span>{t('Day opened')}</span>
            <strong>{shortTime(summary.session.openedAt)}</strong>
            <small>{[summary.session.openedBy, t('opening cash {amount}', { amount: rupees(summary.session.openingCash, true) })].filter(Boolean).join(' · ')}</small>
          </div>
          {data.value.reminder.due && <p className="warn">{t('This day is still open. Count the cash and close it.')}</p>}
          {drawerOverLimit(summary.expectedCash, data.value.settings.drawerCashLimit) && (
            <button type="button" className="alert" onClick={() => setSheet('safe')}>{t('The drawer holds more than {limit}. Move some to the safe.', { limit: rupees(data.value.settings.drawerCashLimit) })}</button>
          )}
          <div className="pair">
            <button type="button" onClick={() => setSheet('in')}>{t('Cash in')}</button>
            <button type="button" onClick={() => setSheet('out')}>{t('Cash out')}</button>
          </div>
          <button type="button" className="primary" onClick={() => setView('close')}>{t('Close the day')}</button>
          <section>
            <h2>{t('The day so far')}</h2>
            <Figures summary={summary} showDrawer={senior} />
            {onPrint && <button type="button" onClick={() => onPrint(summary)}>{t('Print')}</button>}
            <ShareSummary session={session} showDrawer={senior} />
          </section>
          <Movements movements={summary.movements} onCancel={senior ? (movement) => setSheet({ cancel: movement }) : undefined} />
        </>
      )}
      {(sheet === 'in' || sheet === 'out' || sheet === 'safe') && <MoveSheet session={session} kind={sheet === 'in' ? 'in' : 'out'} safe={sheet === 'safe'} onClose={() => setSheet('none')} />}
      {typeof sheet === 'object' && <CancelEntry session={session} movement={sheet.cancel} onClose={() => setSheet('none')} />}
    </Screen>
  )
}

/** Notes and coins, one box each; the total is shown below. */
function NoteCounter({ counts, onChange }: { counts: Counts; onChange: (counts: Counts) => void }) {
  const { t } = useLang()
  return (
    <>
      <div className="tiles">
        {DENOMINATIONS.map((note) => (
          <label key={note}>₹{note} ×
            <input type="number" inputMode="numeric" min={0} step={1} value={counts[note] ?? ''} aria-label={t('How many of ₹{note}', { note })} onChange={(e) => onChange({ ...counts, [note]: e.target.value })} onFocus={(e) => e.target.select()} />
          </label>
        ))}
      </div>
      <p className="tile"><span>{t('Counted')}</span><strong>{rupees(countsTotal(cleanCounts(counts)), true)}</strong></p>
    </>
  )
}

/** Either count the notes or type the total. */
function CashCount({ byNotes, setByNotes, counts, setCounts, total, setTotal, label }: { byNotes: boolean; setByNotes: (on: boolean) => void; counts: Counts; setCounts: (counts: Counts) => void; total: string; setTotal: (text: string) => void; label: string }) {
  const { t } = useLang()
  return (
    <>
      <div className="choice" role="group" aria-label={t('How to count')}>
        <button type="button" className={byNotes ? 'on' : ''} aria-pressed={byNotes} onClick={() => setByNotes(true)}>{t('Count notes and coins')}</button>
        <button type="button" className={!byNotes ? 'on' : ''} aria-pressed={!byNotes} onClick={() => setByNotes(false)}>{t('Type the total')}</button>
      </div>
      {byNotes ? <NoteCounter counts={counts} onChange={setCounts} /> : <NumberInput label={label} value={total} onChange={setTotal} />}
    </>
  )
}

function OpenDay({ session, left, onOpened }: { session: Session; left: number | null; onOpened: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [byNotes, setByNotes] = useState(false)
  const [counts, setCounts] = useState<Counts>({})
  const [total, setTotal] = useState(left === null ? '' : String(left))
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (!byNotes && total.trim() === '') throw new ShopError('Enter the cash in the drawer.')
      await openCashDay(shop.ctx, actor, byNotes ? { counts: cleanCounts(counts) } : { openingCash: toNumber(total) })
      onOpened()
    })
  }

  return (
    <form onSubmit={submit}>
      <p>{t('The day is not open. Count the cash in the drawer to begin.')}</p>
      {left !== null && <p className="hint">{t('The last day left {amount} in the drawer.', { amount: rupees(left, true) })}</p>}
      <CashCount byNotes={byNotes} setByNotes={setByNotes} counts={counts} setCounts={setCounts} total={total} setTotal={setTotal} label={t('Cash in the drawer (₹)')} />
      <Problem text={error} />
      <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Open the day')}</button>
    </form>
  )
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className="sum-row"><dt>{strong ? <strong>{label}</strong> : label}</dt><dd>{strong ? <strong>{value}</strong> : value}</dd></div>
}

/** One day's figures. The drawer sum is left out for a Cashier while the day is open, so the count at close is a real count. */
/** Today in a short message for the owner or a partner, through the share sheet. For those who may see reports. */
function ShareSummary({ session, showDrawer }: { session: Session; showDrawer: boolean }) {
  const { t } = useLang()
  const { busy, error, run } = useAction()
  if (!can(session.user, 'reports')) return null
  return (
    <>
      <Problem text={error} />
      <button type="button" disabled={busy} onClick={() => void run(async () => { await shareDaySummary(session.shop, t, { showDrawer }) })}>{t('Share today’s summary')}</button>
    </>
  )
}

function Figures({ summary, showDrawer }: { summary: CashDaySummary; showDrawer: boolean }) {
  const { t } = useLang()
  const s = summary
  const money = (amount: number) => rupees(amount, true)
  const closed = s.session.status === 'closed'
  const otherOut = Math.round((s.cashOut - s.expensesCash) * 100) / 100
  const rest = s.countedCash !== null && s.session.floatLeft !== null ? Math.round((s.countedCash - s.session.floatLeft) * 100) / 100 : 0
  return (
    <>
      <dl className="sums">
        <Line label={t('Bills')} value={String(s.invoiceCount)} />
        <Line label={t('Sales')} value={money(s.totalSales)} strong />
        {Object.entries(s.salesByMethod).map(([method, amount]) => <Line key={method} label={`· ${t(METHOD_NAMES[method] ?? method)}`} value={money(amount)} />)}
        <Line label={`· ${t('On credit')}`} value={money(s.creditSales)} />
        {Object.entries(s.collectedByMethod).map(([method, amount]) => <Line key={method} label={t('From customers on account ({method})', { method: t(METHOD_NAMES[method] ?? method) })} value={money(amount)} />)}
        {s.cancelledCount > 0 && <Line label={t('Bills cancelled')} value={String(s.cancelledCount)} />}
      </dl>
      {!showDrawer && !closed ? <p className="hint">{t('The cash that should be in the drawer is shown after it is counted.')}</p> : (
        <dl className="sums">
          <Line label={t('Opening cash')} value={money(s.session.openingCash)} />
          <Line label={`+ ${t('Cash sales')}`} value={money(s.salesByMethod.cash ?? 0)} />
          <Line label={`+ ${t('From customers on account (cash)')}`} value={money(s.dueCollectedCash)} />
          <Line label={`+ ${t('Cash in')}`} value={money(s.cashIn)} />
          <Line label={`− ${t('Cash out')}`} value={money(otherOut)} />
          <Line label={`− ${t('Expenses from the drawer')}`} value={money(s.expensesCash)} />
          {s.voucherSalesCash > 0 && <Line label={`+ ${t('Gift vouchers sold (cash)')}`} value={money(s.voucherSalesCash)} />}
          <Line label={`− ${t('Paid to suppliers')}`} value={money(s.supplierPaymentsCash)} />
          <Line label={`− ${t('Cash handed back')}`} value={money(s.cashRefunds)} />
          <Line label={`− ${t('Moved to the safe')}`} value={money(s.safeDrops)} />
          <Line label={t('Should be in the drawer')} value={money(s.expectedCash)} strong />
          {s.countedCash !== null && <Line label={t('Counted')} value={money(s.countedCash)} strong />}
          {s.difference !== null && <Line label={s.difference < 0 ? t('Short by') : s.difference > 0 ? t('More than it should be by') : t('No difference')} value={money(Math.abs(s.difference))} strong />}
          {s.session.floatLeft !== null && <Line label={t('Left for tomorrow')} value={money(s.session.floatLeft)} />}
          {rest > 0 && <Line label={s.session.restTo === 'owner' ? t('Taken by the owner') : t('Put in the safe')} value={money(rest)} />}
          {s.session.upiReported !== null && <Line label={t('UPI app shows')} value={`${money(s.session.upiReported)} / ${money((s.salesByMethod.upi ?? 0) + (s.collectedByMethod.upi ?? 0))}`} />}
          {s.session.cardReported !== null && <Line label={t('Card machine shows')} value={`${money(s.session.cardReported)} / ${money((s.salesByMethod.card ?? 0) + (s.collectedByMethod.card ?? 0))}`} />}
        </dl>
      )}
      {closed && s.session.differenceApprovedBy && <p className="hint">{t('Difference approved by {name}', { name: s.session.differenceApprovedBy })}</p>}
      {closed && s.session.notes && <p className="hint">{s.session.notes}</p>}
    </>
  )
}

function Movements({ movements, onCancel }: { movements: CashMovement[]; onCancel?: (movement: CashMovement) => void }) {
  const { t } = useLang()
  if (movements.length === 0) return null
  return (
    <section>
      <h2>{t('Cash in and out')}</h2>
      <div className="list">
        {movements.map((m) => (
          <div key={m.id} className={`row plain ${m.cancelledAt ? 'off' : ''}`}>
            <span>
              <strong>{t(m.reason)}</strong>
              <small>{[shortTime(m.createdAt, false), m.createdBy, m.note, m.expenseId ? t('Expense') : '', m.cancelledAt ? `${t('Cancelled')}: ${m.cancelReason ?? ''}` : ''].filter(Boolean).join(' · ')}</small>
            </span>
            <span className="right">
              <span className={m.kind === 'in' ? 'paid' : 'owes'}>{m.kind === 'in' ? '+' : '−'}{rupees(m.amount, true)}</span>
              {onCancel && !m.cancelledAt && !m.expenseId && <button type="button" className="quiet" onClick={() => onCancel(m)}>{t('Cancel entry')}</button>}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}

function MoveSheet({ session, kind, safe, onClose }: { session: Session; kind: 'in' | 'out'; safe: boolean; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [reason, setReason] = useState(safe ? SAFE_DROP_REASON : '')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await addCashMovement(shop.ctx, actor, { kind, amount: toNumber(amount), reason, note })
      onClose()
    })
  }

  return (
    <Sheet title={kind === 'in' ? t('Cash in') : t('Cash out')} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="choice small" role="group" aria-label={t('Usual reasons')}>
          {CASH_REASONS[kind].map((r) => <button key={r} type="button" className={reason === r ? 'on' : ''} aria-pressed={reason === r} onClick={() => setReason(r)}>{t(r)}</button>)}
        </div>
        <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required /></label>
        <NumberInput label={t('Amount (₹)')} value={amount} onChange={setAmount} autoFocus />
        <label>{t('Note')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {kind === 'out' && <p className="hint">{t('For shop expenses like rent or tea, use Expenses: they are then counted in the profit.')}</p>}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

function CancelEntry({ session, movement, onClose }: { session: Session; movement: CashMovement; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [reason, setReason] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await cancelCashMovement(shop.ctx, actor, movement.id, reason)
      onClose()
    })
  }

  return (
    <Sheet title={t('Cancel entry')} onClose={onClose}>
      <p>{t(movement.reason)} · {movement.kind === 'in' ? '+' : '−'}{rupees(movement.amount, true)}</p>
      <p className="hint">{t('The entry stays in the list, marked cancelled, and is left out of the drawer sum.')}</p>
      <form onSubmit={submit}>
        <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus /></label>
        <Problem text={error} />
        <button className="danger" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Cancel entry')}</button>
      </form>
    </Sheet>
  )
}

/** Closing: first the count, with nothing to match it to; then the difference and what is left for tomorrow. */
function CloseDay({ session, summary, limit, senior, onBack, onClosed }: { session: Session; summary: CashDaySummary; limit: number; senior: boolean; onBack: () => void; onClosed: (dayId: string) => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [step, setStep] = useState<'count' | 'check'>('count')
  const [byNotes, setByNotes] = useState(true)
  const [counts, setCounts] = useState<Counts>({})
  const [total, setTotal] = useState('')
  const [upi, setUpi] = useState('')
  const [card, setCard] = useState('')
  const [reason, setReason] = useState('')
  const [float, setFloat] = useState('')
  const [restTo, setRestTo] = useState<'safe' | 'owner'>('safe')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, setError, run } = useAction()

  const counted = byNotes ? countsTotal(cleanCounts(counts)) : toNumber(total)
  const difference = Math.round((counted - summary.expectedCash) * 100) / 100
  const large = cashDifferenceNeedsApproval(difference, limit)
  const left = float.trim() === '' ? counted : toNumber(float)
  const upiInApp = (summary.salesByMethod.upi ?? 0) + (summary.collectedByMethod.upi ?? 0)
  const cardInApp = (summary.salesByMethod.card ?? 0) + (summary.collectedByMethod.card ?? 0)

  function check(event: FormEvent) {
    event.preventDefault()
    if (!byNotes && total.trim() === '') { setError(t('Enter the cash counted in the drawer.')); return }
    setError('')
    setFloat(String(counted))
    setStep('check')
  }

  function close(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (large && !reason.trim()) throw new ShopError('Write the reason.')
      const approvedById = large && !senior ? (await shop.users.approve(username, password, `cash difference ${difference}`)).id : null
      const done = await closeCashDay(shop.ctx, actor, {
        ...(byNotes ? { counts: cleanCounts(counts) } : { countedCash: counted }),
        notes: reason, floatLeft: left, restTo, upiReported: upi.trim() === '' ? null : toNumber(upi), cardReported: card.trim() === '' ? null : toNumber(card), approvedById,
      })
      onClosed(done.session.id)
    })
  }

  if (step === 'count') {
    return (
      <Screen title={t('Close the day')} onBack={onBack}>
        <form onSubmit={check}>
          <p>{t('Count the cash in the drawer.')}</p>
          <CashCount byNotes={byNotes} setByNotes={setByNotes} counts={counts} setCounts={setCounts} total={total} setTotal={setTotal} label={t('Cash counted (₹)')} />
          <NumberInput label={t('UPI app total for the day (₹), if you want to compare')} value={upi} onChange={setUpi} />
          <NumberInput label={t('Card machine total for the day (₹), if you want to compare')} value={card} onChange={setCard} />
          <Problem text={error} />
          <button className="primary" type="submit">{t('Check')}</button>
        </form>
      </Screen>
    )
  }

  return (
    <Screen title={t('Close the day')} onBack={() => setStep('count')}>
      <form onSubmit={close}>
        <dl className="sums">
          <Line label={t('Should be in the drawer')} value={rupees(summary.expectedCash, true)} />
          <Line label={t('Counted')} value={rupees(counted, true)} />
          <Line label={difference < 0 ? t('Short by') : difference > 0 ? t('More than it should be by') : t('No difference')} value={rupees(Math.abs(difference), true)} strong />
          {upi.trim() !== '' && <Line label={t('UPI: app {app}, this phone {phone}', { app: rupees(toNumber(upi), true), phone: rupees(upiInApp, true) })} value={toNumber(upi) === upiInApp ? '✓' : rupees(Math.abs(toNumber(upi) - upiInApp), true)} />}
          {card.trim() !== '' && <Line label={t('Card: machine {app}, this phone {phone}', { app: rupees(toNumber(card), true), phone: rupees(cardInApp, true) })} value={toNumber(card) === cardInApp ? '✓' : rupees(Math.abs(toNumber(card) - cardInApp), true)} />}
        </dl>
        {large && <p className="warn">{t('The difference is more than {limit}. Write the reason.', { limit: rupees(limit) })}</p>}
        <label>{large ? t('Reason') : t('Note')}<input value={reason} onChange={(e) => setReason(e.target.value)} required={large} /></label>
        {large && !senior && (
          <>
            <p className="hint">{t('A Manager must approve.')}</p>
            <label>{t('Manager’s username')}<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
            <label>{t('Manager’s password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          </>
        )}
        <NumberInput label={t('Cash left in the drawer for tomorrow (₹)')} value={float} onChange={setFloat} />
        {left < counted && (
          <div className="choice" role="group" aria-label={t('Where does the rest go?')}>
            <button type="button" className={restTo === 'safe' ? 'on' : ''} aria-pressed={restTo === 'safe'} onClick={() => setRestTo('safe')}>{t('{amount} to the safe', { amount: rupees(counted - left, true) })}</button>
            <button type="button" className={restTo === 'owner' ? 'on' : ''} aria-pressed={restTo === 'owner'} onClick={() => setRestTo('owner')}>{t('{amount} to the owner', { amount: rupees(counted - left, true) })}</button>
          </div>
        )}
        <Problem text={error} />
        <div className="pair">
          <button type="button" onClick={() => setStep('count')}>{t('Count again')}</button>
          <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Close the day')}</button>
        </div>
      </form>
    </Screen>
  )
}

function PastDays({ session, onBack, onOpen }: { session: Session; onBack: () => void; onOpen: (dayId: string) => void }) {
  const { t } = useLang()
  const [differencesOnly, setDifferencesOnly] = useState(false)
  const days = useLoad(() => listCashDays(session.shop.ctx, { differencesOnly, limit: 120 }), [session.shop, differencesOnly])
  return (
    <Screen title={t('Past days')} onBack={onBack}>
      <div className="find">
        <label className="check"><input type="checkbox" checked={differencesOnly} onChange={(e) => setDifferencesOnly(e.target.checked)} /><span>{t('Only days that were short or over')}</span></label>
      </div>
      <Problem text={days.error} />
      <div className="list">
        {(days.value ?? []).map((day) => (
          <button key={day.id} type="button" className="row" onClick={() => onOpen(day.id)}>
            <span>
              <strong>{shortTime(day.openedAt)}</strong>
              <small>{day.status === 'open' ? t('Day still open') : [day.closedBy, day.countedCash === null ? '' : t('counted {amount}', { amount: rupees(day.countedCash, true) })].filter(Boolean).join(' · ')}</small>
            </span>
            {day.difference !== null && day.difference < 0 && <span className="owes">{t('short {amount}', { amount: rupees(-day.difference, true) })}</span>}
            {day.difference !== null && day.difference > 0 && <span className="hint">{t('over {amount}', { amount: rupees(day.difference, true) })}</span>}
            {day.difference === 0 && <span className="paid">✓</span>}
          </button>
        ))}
        {days.value && days.value.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
      </div>
    </Screen>
  )
}

function DayView({ session, id, onBack, onPrint }: { session: Session; id: string; onBack: () => void; onPrint?: (summary: CashDaySummary) => void }) {
  const { t } = useLang()
  const senior = can(session.user, 'approve')
  const data = useLoad(() => cashDaySummary(session.shop.ctx, id), [session.shop, id])
  const summary = data.value
  return (
    <Screen title={summary ? shortTime(summary.session.openedAt) : t('Past days')} onBack={onBack}>
      <Problem text={data.error} />
      {!summary && <p className="hint">{data.loading ? t('Please wait…') : t('Nothing found.')}</p>}
      {summary && (
        <>
          <div className="tile">
            <span>{summary.session.status === 'closed' ? t('Day closed') : t('Day still open')}</span>
            <strong>{summary.session.closedAt ? shortTime(summary.session.closedAt) : shortTime(summary.session.openedAt)}</strong>
            <small>{[summary.session.openedBy, summary.session.closedBy].filter(Boolean).join(' → ')}</small>
          </div>
          <Figures summary={summary} showDrawer={senior} />
          {onPrint && <button type="button" onClick={() => onPrint(summary)}>{t('Print')}</button>}
          {/* Only on a day closed today (the page shown right after closing): the message is about today. */}
          {summary.session.closedAt && localDay(new Date(summary.session.closedAt)) === localDay(session.shop.ctx.now()) && <ShareSummary session={session} showDrawer />}
          <Movements movements={summary.movements} />
        </>
      )}
    </Screen>
  )
}
