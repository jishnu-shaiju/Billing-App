import { useState, type FormEvent } from 'react'
import { addDays } from '@shop/core/employeeView'
import {
  attendanceRegister, listAttendance, listEmployees, localDay, registerHtml, registerText, removeAttendance, saveAttendance,
  type AttendanceRecord, type Employee,
} from '@shop/data'
import { useLang } from '../../lang'
import { Problem, Screen, Sheet, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { clockField, clockLabel, dayLabel, hoursLabel, MARK_NAMES, momentOf, monthLabel, sheetShop } from './shared'

type Fix = { record: AttendanceRecord | null }

/** Who came on a day, fixing a time with a reason, and the month register. */
export function Attendance({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const today = localDay(shop.ctx.now())
  const [tab, setTab] = useState<'day' | 'month'>('day')
  const [day, setDay] = useState(today)
  const [fix, setFix] = useState<Fix | null>(null)
  const data = useLoad(async () => {
    const [records, forgotten, people] = await Promise.all([listAttendance(shop.ctx, day, day), listAttendance(shop.ctx, addDays(today, -31), today), listEmployees(shop.ctx)])
    return { records, forgotten: forgotten.filter((record) => record.missingOut && record.day !== day), people }
  }, [shop, day, fix])

  const row = (record: AttendanceRecord, withDay: boolean) => (
    <button key={record.id} type="button" className="row" onClick={() => setFix({ record })}>
      <span>
        <strong>{record.employeeName}</strong>
        <small>
          {withDay ? `${dayLabel(record.day)} · ` : ''}{clockLabel(record.clockIn)} – {record.clockOut ? clockLabel(record.clockOut) : '…'}
          {record.note ? ` · ${record.note}` : ''}
        </small>
      </span>
      <span className="right">
        {record.minutes !== null && <span>{hoursLabel(record.minutes)}</span>}
        {record.missingOut && <small className="owes">{t('Forgot to clock out')}</small>}
        {record.late && <small className="owes">{t('Late')}</small>}
        {record.leftEarly && <small className="owes">{t('Left early')}</small>}
        {record.source === 'manager' && <small>{t('Fixed by {name}', { name: record.editedBy })}</small>}
      </span>
    </button>
  )

  return (
    <Screen title={t('Attendance')} onBack={onBack} action={tab === 'day' ? <button type="button" className="chip" onClick={() => setFix({ record: null })}>{t('Add')}</button> : undefined}>
      <div className="choice" role="group" aria-label={t('Show')}>
        <button type="button" className={tab === 'day' ? 'on' : ''} aria-pressed={tab === 'day'} onClick={() => setTab('day')}>{t('One day')}</button>
        <button type="button" className={tab === 'month' ? 'on' : ''} aria-pressed={tab === 'month'} onClick={() => setTab('month')}>{t('Month register')}</button>
      </div>
      {tab === 'month' ? <Register session={session} /> : (
        <>
          <input type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={t('Day')} />
          <Problem text={data.error} />
          {(data.value?.forgotten.length ?? 0) > 0 && (
            <section>
              <h2>{t('Forgot to clock out')}</h2>
              <p className="hint">{t('Tap one to enter when they left.')}</p>
              <div className="list">{data.value?.forgotten.map((record) => row(record, true))}</div>
            </section>
          )}
          <section>
            <h2>{dayLabel(day)}</h2>
            <div className="list">
              {(data.value?.records ?? []).map((record) => row(record, false))}
              {data.value && data.value.records.length === 0 && <p className="hint center">{t('Nobody clocked in on this day.')}</p>}
            </div>
          </section>
        </>
      )}
      {fix && data.value && <FixSheet session={session} record={fix.record} day={day} people={data.value.people} onClose={() => setFix(null)} />}
    </Screen>
  )
}

function FixSheet({ session, record, day, people, onClose }: { session: Session; record: AttendanceRecord | null; day: string; people: Employee[]; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [employeeId, setEmployeeId] = useState(record?.employeeId ?? people[0]?.id ?? '')
  const [onDay, setOnDay] = useState(record?.day ?? day)
  const [inTime, setInTime] = useState(clockField(record?.clockIn ?? null))
  const [outTime, setOutTime] = useState(clockField(record?.clockOut ?? null))
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const clockIn = momentOf(onDay, inTime)
      let clockOut = momentOf(onDay, outTime)
      // Out before in on the clock: they left after midnight.
      if (clockOut && clockIn && clockOut <= clockIn) clockOut = momentOf(addDays(onDay, 1), outTime)
      await saveAttendance(shop.ctx, actor, { id: record?.id, employeeId, clockIn, clockOut: clockOut || null, note })
      onClose()
    })
  }
  function remove() {
    if (!record) return
    void run(async () => {
      await removeAttendance(shop.ctx, actor, record.id, note)
      onClose()
    })
  }

  return (
    <Sheet title={record ? t('Fix a time') : t('Add attendance')} onClose={onClose}>
      <form onSubmit={submit}>
        {record
          ? <p><strong>{record.employeeName}</strong> · {dayLabel(record.day)}</p>
          : (
            <>
              <label>{t('Person')}
                <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select>
              </label>
              <label>{t('Day')}<input type="date" value={onDay} max={localDay(shop.ctx.now())} onChange={(e) => setOnDay(e.target.value)} required /></label>
            </>
          )}
        <div className="pair">
          <label>{t('Came at')}<input type="time" value={inTime} onChange={(e) => setInTime(e.target.value)} required /></label>
          <label>{t('Left at')}<input type="time" value={outTime} onChange={(e) => setOutTime(e.target.value)} /></label>
        </div>
        <label>{t('Why is it changed?')}<input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('forgot to clock out')} required /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
        {record && <button type="button" className="danger" disabled={busy} onClick={remove}>{t('Remove this entry')}</button>}
      </form>
    </Sheet>
  )
}

function Register({ session }: { session: Session }) {
  const { t } = useLang()
  const { shop } = session
  const thisMonth = localDay(shop.ctx.now()).slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const [open, setOpen] = useState<string | null>(null)
  const register = useLoad(() => attendanceRegister(shop.ctx, month), [shop, month])
  const { busy, error, run } = useAction()
  const value = register.value

  const share = () => void run(async () => {
    if (value) await shop.platform.files.shareText(t('Attendance in {month}', { month: monthLabel(month) }), registerText(value, (await sheetShop(shop.ctx)).name))
  })
  const print = () => void run(async () => {
    if (value) await shop.platform.files.printHtml(registerHtml(value, await sheetShop(shop.ctx)), t('Attendance in {month}', { month: monthLabel(month) }))
  })

  return (
    <>
      <input type="month" value={month} max={thisMonth} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t('Month')} />
      <Problem text={register.error || error} />
      <div className="pair">
        <button type="button" disabled={busy || !value} onClick={share}>{t('Share')}</button>
        <button type="button" disabled={busy || !value} onClick={print}>{t('Print or save as PDF')}</button>
      </div>
      <div className="list">
        {(value?.rows ?? []).map((person) => (
          <div key={person.employeeId}>
            <button type="button" className={`row ${open === person.employeeId ? 'on' : ''}`} aria-expanded={open === person.employeeId} onClick={() => setOpen(open === person.employeeId ? null : person.employeeId)}>
              <span><strong>{person.name}</strong><small>{t('Present {present} · late {late} · absent {absent} · leave {leave}', { present: person.present, late: person.late, absent: person.absent, leave: person.leave })}</small></span>
              <span>{t('{hours} h', { hours: person.hours })}</span>
            </button>
            {open === person.employeeId && (
              <div className="choice small" role="list">
                {value?.days.map((date, index) => (
                  <span key={date} role="listitem" className="chip" title={person.marks[index] ? t(MARK_NAMES[person.marks[index]]) : ''}>{Number(date.slice(8))} <strong>{person.marks[index] || '·'}</strong></span>
                ))}
              </div>
            )}
          </div>
        ))}
        {value && value.rows.length === 0 && <p className="hint center">{t('Nobody worked here in this month.')}</p>}
      </div>
      <p className="hint">{t('P present · L late · A absent (on the roster, did not come) · PL paid leave · SL sick leave · UL unpaid leave · H holiday · O day off')}</p>
    </>
  )
}
