import { useState, type FormEvent } from 'react'
import { addDays } from '@shop/core/employeeView'
import {
  copyRosterWeek, localDay, mondayOf, rosterHtml, rosterText, rosterWeek, saveStaffShift, setRoster,
  type RosterCell, type RosterRow, type RosterWeek, type StaffShift,
} from '@shop/data'
import { useLang } from '../../lang'
import { Problem, Screen, Sheet, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { dayLabel, JOB_NAMES, sheetShop } from './shared'

/** The week's roster: one day at a time on the phone, with the whole week to share or print. */
export function Roster({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const today = localDay(shop.ctx.now())
  const [monday, setMonday] = useState(mondayOf(today))
  const [day, setDay] = useState(today)
  const [pick, setPick] = useState<RosterRow | null>(null)
  const [shifts, setShifts] = useState(false)
  const [turn, setTurn] = useState(0)
  const week = useLoad(() => rosterWeek(shop.ctx, monday), [shop, monday, pick, shifts, turn])
  const { busy, error, run } = useAction()
  const value = week.value
  const index = value ? Math.max(value.days.indexOf(day), 0) : 0
  const date = value?.days[index] ?? day
  const activeShifts = (value?.shifts ?? []).filter((shift) => shift.active)

  const move = (by: number) => {
    const next = addDays(monday, by * 7)
    setMonday(next)
    setDay(next)
  }
  const cellName = (cell: RosterCell): string => {
    if (cell.state === 'leave') return t('Leave')
    if (cell.state === 'off') return t('Day off')
    if (cell.state === 'none') return t('Not planned')
    const shift = value?.shifts.find((one) => one.id === cell.shiftId)
    return shift ? `${shift.name} ${shift.start}–${shift.end}` : t('Not planned')
  }
  const copyLast = () => {
    if (!window.confirm(t('Copy last week’s roster to this week? What is planned in this week is replaced.'))) return
    void run(async () => {
      await copyRosterWeek(shop.ctx, actor, addDays(monday, -7), monday)
      setTurn((n) => n + 1)
    })
  }
  const share = (employeeId?: string) => void run(async () => {
    if (!value) return
    const text = rosterText(value, (await sheetShop(shop.ctx)).name, employeeId)
    if (text) await shop.platform.files.shareText(t('Roster'), text)
  })
  const print = () => void run(async () => {
    if (value) await shop.platform.files.printHtml(rosterHtml(value, await sheetShop(shop.ctx)), t('Roster'))
  })
  const give = (employeeId: string, shiftId: string) => void run(async () => {
    await setRoster(shop.ctx, actor, employeeId, date, shiftId)
    setTurn((n) => n + 1)
  })

  return (
    <Screen title={t('Roster')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setShifts(true)}>{t('Shifts')}</button>}>
      <div className="pair">
        <button type="button" onClick={() => move(-1)} aria-label={t('Week before')}>‹</button>
        <strong className="center">{t('Week from {day}', { day: dayLabel(monday) })}</strong>
        <button type="button" onClick={() => move(1)} aria-label={t('Week after')}>›</button>
      </div>
      <div className="choice small" role="group" aria-label={t('Day')}>
        {(value?.days ?? []).map((one) => <button key={one} type="button" className={one === date ? 'on' : ''} aria-pressed={one === date} onClick={() => setDay(one)}>{dayLabel(one).split(',')[0].slice(0, 3)} {Number(one.slice(8))}</button>)}
      </div>
      <Problem text={week.error || error} />
      {value && activeShifts.length === 0 && <p className="warn">{t('Add a shift first: tap Shifts.')}</p>}
      {value?.holidays[date] && <p className="tile warn-tile">{t('Shop holiday: {name}', { name: value.holidays[date] })}</p>}
      <section>
        <h2>{dayLabel(date)}</h2>
        <div className="list">
          {(value?.rows ?? []).map((row) => (
            <button key={row.employeeId} type="button" className="row" disabled={row.cells[index].state === 'leave'} onClick={() => setPick(row)}>
              <span><strong>{row.name}</strong><small>{t(JOB_NAMES[row.job])}</small></span>
              <span className={row.cells[index].state === 'shift' ? 'paid' : 'hint'}>{cellName(row.cells[index])}</span>
            </button>
          ))}
          {value && value.rows.length === 0 && <p className="hint center">{t('Add people first, in Employees, People.')}</p>}
        </div>
      </section>
      {(value?.cover ?? []).filter((cover) => cover.day === date).map((cover) => (
        <section key={cover.employeeId}>
          <h2>{t('{name} is on leave', { name: cover.name })}</h2>
          <p className="hint">{cover.working > 0 ? t('{count} others of the same job are working.', { count: cover.working }) : t('Nobody else of the same job is working this day.')}</p>
          <div className="list">
            {cover.shiftId && cover.candidates.map((free) => (
              <button key={free.employeeId} type="button" className="row" disabled={busy} onClick={() => give(free.employeeId, cover.shiftId as string)}>
                <span><strong>{t('Give the shift to {name}', { name: free.name })}</strong></span>
              </button>
            ))}
            {cover.candidates.length === 0 && <p className="hint">{t('Nobody of the same job is free.')}</p>}
          </div>
        </section>
      ))}
      {(value?.warnings.length ?? 0) > 0 && (
        <section>
          <h2>{t('To look at this week')}</h2>
          <ul className="notes">
            {value?.warnings.map((warning) => (
              <li key={`${warning.kind}-${warning.day}-${warning.kind === 'no-till' ? warning.shiftName : warning.name}`}>
                {warning.kind === 'no-till'
                  ? t('{day}, {shift}: nobody on the till', { day: dayLabel(warning.day), shift: warning.shiftName })
                  : t('{day}: {name} is on leave but on the roster', { day: dayLabel(warning.day), name: warning.name })}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="pair">
        <button type="button" disabled={busy || !value} onClick={() => share()}>{t('Share the week')}</button>
        <button type="button" disabled={busy || !value} onClick={print}>{t('Print or save as PDF')}</button>
      </div>
      <button type="button" disabled={busy} onClick={copyLast}>{t('Copy last week')}</button>
      {pick && value && <CellSheet session={session} week={value} row={pick} date={date} shifts={activeShifts} onShare={() => share(pick.employeeId)} onClose={() => setPick(null)} />}
      {shifts && value && <ShiftsSheet session={session} shifts={value.shifts} onClose={() => setShifts(false)} />}
    </Screen>
  )
}

function CellSheet({ session, week, row, date, shifts, onShare, onClose }: { session: Session; week: RosterWeek; row: RosterRow; date: string; shifts: StaffShift[]; onShare: () => void; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const { busy, error, run } = useAction()
  const cell = row.cells[week.days.indexOf(date)]
  const set = (value: string | null) => void run(async () => {
    await setRoster(shop.ctx, actor, row.employeeId, date, value)
    onClose()
  })
  return (
    <Sheet title={`${row.name} · ${dayLabel(date)}`} onClose={onClose}>
      <Problem text={error} />
      <div className="list">
        {shifts.map((shift) => (
          <button key={shift.id} type="button" className={`row ${cell.state === 'shift' && cell.shiftId === shift.id ? 'on' : ''}`} disabled={busy} onClick={() => set(shift.id)}>
            <span><strong>{shift.name}</strong><small>{shift.start}–{shift.end}</small></span>
          </button>
        ))}
        <button type="button" className={`row ${cell.state === 'off' ? 'on' : ''}`} disabled={busy} onClick={() => set('off')}><span><strong>{t('Day off')}</strong></span></button>
        <button type="button" className={`row ${cell.state === 'none' ? 'on' : ''}`} disabled={busy} onClick={() => set(null)}><span><strong>{t('Not planned')}</strong></span></button>
      </div>
      <button type="button" className="quiet" onClick={onShare}>{t('Share {name}’s week', { name: row.name })}</button>
    </Sheet>
  )
}

function ShiftsSheet({ session, shifts, onClose }: { session: Session; shifts: StaffShift[]; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [list, setList] = useState(shifts)
  const [name, setName] = useState('')
  const [start, setStart] = useState('09:00')
  const [end, setEnd] = useState('18:00')
  const { busy, error, run } = useAction()
  const put = (saved: StaffShift) => setList((now) => (now.some((one) => one.id === saved.id) ? now.map((one) => (one.id === saved.id ? saved : one)) : [...now, saved]))

  function add(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      put(await saveStaffShift(shop.ctx, actor, { name, start, end }))
      setName('')
    })
  }
  const flip = (shift: StaffShift) => void run(async () => put(await saveStaffShift(shop.ctx, actor, { ...shift, active: !shift.active })))

  return (
    <Sheet title={t('Shifts')} onClose={onClose}>
      <div className="list">
        {list.map((shift) => (
          <div key={shift.id} className={`row plain ${shift.active ? '' : 'off'}`}>
            <span><strong>{shift.name}</strong><small>{shift.start}–{shift.end}</small></span>
            <button type="button" className="quiet" disabled={busy} onClick={() => flip(shift)}>{shift.active ? t('Stop using') : t('Use again')}</button>
          </div>
        ))}
        {list.length === 0 && <p className="hint">{t('No shifts yet. Add the first one below, for example Morning 09:00 to 14:00.')}</p>}
      </div>
      <form onSubmit={add}>
        <h2>{t('New shift')}</h2>
        <label>{t('Name of the shift')}<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <div className="pair">
          <label>{t('Starts')}<input type="time" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
          <label>{t('Ends')}<input type="time" value={end} onChange={(e) => setEnd(e.target.value)} required /></label>
        </div>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Add the shift')}</button>
      </form>
    </Sheet>
  )
}
