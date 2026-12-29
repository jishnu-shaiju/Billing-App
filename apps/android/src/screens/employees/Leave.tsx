import { useState, type FormEvent } from 'react'
import {
  leaveBalances, listEmployees, listHolidays, listLeave, localDay, removeHoliday, removeLeave, saveHoliday, saveLeave,
  type Employee, type LeaveKind,
} from '@shop/data'
import { useLang } from '../../lang'
import { Problem, Screen, Sheet, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { dayLabel, LEAVE_NAMES } from './shared'

/** Leave taken and left for the year, and the days the shop is closed. */
export function LeaveAndHolidays({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const thisYear = Number(localDay(shop.ctx.now()).slice(0, 4))
  const [year, setYear] = useState(thisYear)
  const [sheet, setSheet] = useState<'none' | 'leave' | 'holiday'>('none')
  const [turn, setTurn] = useState(0)
  const data = useLoad(async () => {
    const [balances, leave, holidays, people] = await Promise.all([leaveBalances(shop.ctx, year), listLeave(shop.ctx, year), listHolidays(shop.ctx, `${year}-01-01`, `${year}-12-31`), listEmployees(shop.ctx)])
    return { balances, leave, holidays, people }
  }, [shop, year, sheet, turn])
  const { busy, error, run } = useAction()
  const after = () => setTurn((n) => n + 1)

  const dropLeave = (id: string) => {
    if (!window.confirm(t('Remove this leave? The days go back to what is left.'))) return
    void run(async () => { await removeLeave(shop.ctx, actor, id); after() })
  }
  const dropHoliday = (day: string) => {
    if (!window.confirm(t('Remove this holiday?'))) return
    void run(async () => { await removeHoliday(shop.ctx, actor, day); after() })
  }

  return (
    <Screen title={t('Leave and holidays')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setSheet('leave')}>{t('Add leave')}</button>}>
      <div className="pair">
        <button type="button" onClick={() => setYear(year - 1)} aria-label={t('Year before')}>‹</button>
        <strong className="center">{year}</strong>
        <button type="button" disabled={year >= thisYear + 1} onClick={() => setYear(year + 1)} aria-label={t('Year after')}>›</button>
      </div>
      <Problem text={data.error || error} />
      <section>
        <h2>{t('Leave left')}</h2>
        <div className="list">
          {(data.value?.balances ?? []).map((balance) => (
            <div key={balance.employeeId} className="row plain">
              <span><strong>{balance.name}</strong><small>{t('Taken {taken} of {allowed}', { taken: balance.taken, allowed: balance.allowed })}{balance.unpaid > 0 ? ` · ${t('unpaid {days}', { days: balance.unpaid })}` : ''}</small></span>
              <span className={balance.left > 0 ? 'paid' : 'owes'}>{t('{days} left', { days: balance.left })}</span>
            </div>
          ))}
          {data.value && data.value.balances.length === 0 && <p className="hint center">{t('Add people first, in Employees, People.')}</p>}
        </div>
      </section>
      <section>
        <h2>{t('Leave in {year}', { year })}</h2>
        <div className="list">
          {(data.value?.leave ?? []).map((entry) => (
            <div key={entry.id} className="row plain">
              <span>
                <strong>{entry.employeeName}</strong>
                <small>{entry.fromDay === entry.toDay ? dayLabel(entry.fromDay) : `${dayLabel(entry.fromDay)} – ${dayLabel(entry.toDay)}`} · {t(LEAVE_NAMES[entry.kind])} · {t('{days} days', { days: entry.days })}{entry.note ? ` · ${entry.note}` : ''}</small>
              </span>
              <button type="button" className="quiet" disabled={busy} onClick={() => dropLeave(entry.id)}>{t('Remove')}</button>
            </div>
          ))}
          {data.value && data.value.leave.length === 0 && <p className="hint center">{t('No leave recorded in this year.')}</p>}
        </div>
      </section>
      <section>
        <h2>{t('Shop holidays')}</h2>
        <p className="hint">{t('On a holiday nobody is marked absent, and it does not count as leave.')}</p>
        <div className="list">
          {(data.value?.holidays ?? []).map((holiday) => (
            <div key={holiday.day} className="row plain">
              <span><strong>{holiday.name}</strong><small>{dayLabel(holiday.day)}</small></span>
              <button type="button" className="quiet" disabled={busy} onClick={() => dropHoliday(holiday.day)}>{t('Remove')}</button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => setSheet('holiday')}>{t('Add a holiday')}</button>
      </section>
      {sheet === 'leave' && data.value && <LeaveSheet session={session} people={data.value.people} onClose={() => setSheet('none')} />}
      {sheet === 'holiday' && <HolidaySheet session={session} onClose={() => setSheet('none')} />}
    </Screen>
  )
}

function LeaveSheet({ session, people, onClose }: { session: Session; people: Employee[]; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const today = localDay(shop.ctx.now())
  const [employeeId, setEmployeeId] = useState(people[0]?.id ?? '')
  const [fromDay, setFromDay] = useState(today)
  const [toDay, setToDay] = useState(today)
  const [kind, setKind] = useState<LeaveKind>('paid')
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveLeave(shop.ctx, actor, { employeeId, fromDay, toDay: toDay < fromDay ? fromDay : toDay, kind, note })
      onClose()
    })
  }
  return (
    <Sheet title={t('Add leave')} onClose={onClose}>
      <form onSubmit={submit}>
        <label>{t('Person')}
          <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select>
        </label>
        <div className="pair">
          <label>{t('First day')}<input type="date" value={fromDay} onChange={(e) => setFromDay(e.target.value)} required /></label>
          <label>{t('Last day')}<input type="date" value={toDay} min={fromDay} onChange={(e) => setToDay(e.target.value)} required /></label>
        </div>
        <div className="choice" role="group" aria-label={t('Kind of leave')}>
          {(['paid', 'sick', 'unpaid'] as const).map((one) => <button key={one} type="button" className={kind === one ? 'on' : ''} aria-pressed={kind === one} onClick={() => setKind(one)}>{t(LEAVE_NAMES[one])}</button>)}
        </div>
        <p className="hint">{t('Paid and sick leave come out of the leave days of the year. Unpaid leave is taken off the salary.')}</p>
        <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || !employeeId}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

function HolidaySheet({ session, onClose }: { session: Session; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [day, setDay] = useState(localDay(shop.ctx.now()))
  const [name, setName] = useState('')
  const { busy, error, run } = useAction()
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveHoliday(shop.ctx, actor, day, name)
      onClose()
    })
  }
  return (
    <Sheet title={t('Add a holiday')} onClose={onClose}>
      <form onSubmit={submit}>
        <label>{t('Day')}<input type="date" value={day} onChange={(e) => setDay(e.target.value)} required /></label>
        <label>{t('Name of the holiday')}<input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Onam')} required /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}
