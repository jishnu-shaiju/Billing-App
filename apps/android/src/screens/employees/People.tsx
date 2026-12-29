import { useState, type FormEvent } from 'react'
import {
  getEmployee, leaveJob, leavingCheck, linkLogin, listEmployees, localDay, rejoinEmployee, saveEmployee, setClockPin, staffLogins,
  type Employee, type EmployeeJob, type PayType, type UserRole,
} from '@shop/data'
import { isAdmin } from '../../can'
import { useLang } from '../../lang'
import { Group, NumberInput, Problem, rupees, Screen, Sheet, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { clockLabel, ID_NAMES, JOB_NAMES, monthLabel } from './shared'

const JOBS: EmployeeJob[] = ['cashier', 'manager', 'helper', 'packer', 'delivery', 'other']

/** Everyone who works at the shop. */
export function People({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [search, setSearch] = useState('')
  const [former, setFormer] = useState(false)
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const list = useLoad(() => listEmployees(shop.ctx, { includeFormer: former }), [shop, former, open])

  if (open === 'new') return <PersonEdit session={session} person={null} onClose={() => setOpen(null)} />
  if (open) return <PersonView session={session} id={open} onClose={() => setOpen(null)} />

  const typed = search.trim().toLowerCase()
  const digits = typed.replace(/\D/g, '')
  const shown = (list.value ?? []).filter((person) => (former ? !person.active : true))
    .filter((person) => !typed || person.name.toLowerCase().includes(typed) || (digits.length >= 3 && person.phone.replace(/\D/g, '').includes(digits)))

  return (
    <Screen title={t('People')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setOpen('new')}>{t('Add')}</button>}>
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or phone')} aria-label={t('Find a person')} />
        <label className="check"><input type="checkbox" checked={former} onChange={(e) => setFormer(e.target.checked)} /><span>{t('Left the shop')}</span></label>
      </div>
      <Problem text={list.error} />
      <div className="list">
        {shown.map((person) => (
          <button key={person.id} type="button" className={`row ${person.active ? '' : 'off'}`} onClick={() => setOpen(person.id)}>
            <span><strong>{person.name}</strong><small>{[t(JOB_NAMES[person.job]), person.phone].filter(Boolean).join(' · ')}</small></span>
            <span className="right">
              {person.clockedInAt && <span className="paid">{t('In since {time}', { time: clockLabel(person.clockedInAt) })}</span>}
              {person.advanceDue > 0 && <small>{t('advance {amount}', { amount: rupees(person.advanceDue) })}</small>}
              {person.active && !person.hasPin && <small>{t('No PIN')}</small>}
            </span>
          </button>
        ))}
        {list.value && shown.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
      </div>
    </Screen>
  )
}

function PersonView({ session, id, onClose }: { session: Session; id: string; onClose: () => void }) {
  const { t } = useLang()
  const { shop, user, actor } = session
  const mayPay = user.role !== 'Cashier'
  const [sheet, setSheet] = useState<'none' | 'pin' | 'login' | 'leaving'>('none')
  const [editing, setEditing] = useState(false)
  const data = useLoad(() => getEmployee(shop.ctx, id), [shop, id, sheet, editing])
  const { busy, error, run } = useAction()
  const person = data.value

  if (editing && person) return <PersonEdit session={session} person={person} onClose={() => setEditing(false)} />
  if (!person) return <Screen title={t('Employee')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : t('This employee no longer exists.')}</p></Screen>

  const facts: Array<[string, string]> = [
    [t('Job'), [person.job, ...person.otherJobs].map((job) => t(JOB_NAMES[job])).join(', ')],
    [t('Phone'), person.phone || '—'],
    [t('Joined on'), person.joinedOn ?? '—'],
    [t('Usual day'), person.dayStart && person.dayEnd ? `${person.dayStart} – ${person.dayEnd}` : '—'],
    [t('Leave days in a year'), String(person.leavePerYear)],
    [t('ID proof'), person.idNumber ? `${t(ID_NAMES[person.idType] ?? 'Other')} ${person.idNumber}` : '—'],
    [t('Emergency contact'), person.emergencyContact || '—'],
  ]
  if (mayPay) {
    facts.push([person.payType === 'daily' ? t('Wage a day') : t('Salary a month'), rupees(person.payRate)])
    if (person.overtimeRate > 0) facts.push([t('Overtime an hour'), rupees(person.overtimeRate)])
    if (person.targetGoal > 0) facts.push([t('Sales target a month'), `${rupees(person.targetGoal)} → ${rupees(person.targetIncentive)}`])
  }
  if (person.advanceDue > 0) facts.push([t('Advance not paid back'), rupees(person.advanceDue, true)])
  if (!person.active) facts.push([t('Left on'), [person.leftOn, person.leaveReason].filter(Boolean).join(' · ')])

  return (
    <Screen title={person.name} onBack={onClose} action={<button type="button" className="chip" onClick={() => setEditing(true)}>{t('Change')}</button>}>
      {!person.active && <p className="warn">{t('{name} no longer works here.', { name: person.name })}</p>}
      <dl className="sums">
        {facts.map(([label, value]) => <div key={label} className="sum-row"><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {person.notes && <p className="hint">{person.notes}</p>}
      <p className="hint">{t('A photo and scans of papers are not kept in this app yet.')}</p>
      <Problem text={error} />
      {person.active && (
        <section>
          <h2>{t('Clock-in PIN')}</h2>
          <p className="hint">{person.hasPin ? t('A PIN is set. {name} types it on this phone to clock in and out.', { name: person.name }) : t('No PIN yet: {name} cannot clock in.', { name: person.name })}</p>
          <button type="button" onClick={() => setSheet('pin')}>{person.hasPin ? t('Change the PIN') : t('Set a PIN')}</button>
        </section>
      )}
      {mayPay && (
        <section>
          <h2>{t('Login')}</h2>
          <p className="hint">{person.username ? t('Signs in as {username} ({role}). Bills made with this login count as their sales.', { username: person.username, role: t(person.role ?? '') }) : t('No login: this person does not sign in to the app.')}</p>
          {person.active && <button type="button" onClick={() => setSheet('login')}>{person.username ? t('Change the login') : t('Give a login')}</button>}
        </section>
      )}
      {mayPay && person.active && <button type="button" className="danger" onClick={() => setSheet('leaving')}>{t('Left the shop…')}</button>}
      {mayPay && !person.active && <button type="button" disabled={busy} onClick={() => void run(async () => { await rejoinEmployee(shop.ctx, actor, person.id); data.reload() })}>{t('Back at work')}</button>}
      {sheet === 'pin' && <PinSheet session={session} person={person} onClose={() => setSheet('none')} />}
      {sheet === 'login' && <LoginSheet session={session} person={person} onClose={() => setSheet('none')} />}
      {sheet === 'leaving' && <LeavingSheet session={session} person={person} onClose={() => setSheet('none')} />}
    </Screen>
  )
}

function PinSheet({ session, person, onClose }: { session: Session; person: Employee; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [pin, setPin] = useState('')
  const { busy, error, run } = useAction()
  const save = (value: string | null) => void run(async () => {
    await setClockPin(shop.ctx, actor, person.id, value)
    onClose()
  })
  return (
    <Sheet title={t('Clock-in PIN')} onClose={onClose}>
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); save(pin) }}>
        <p>{person.name}</p>
        <label>{t('New PIN (4 to 6 digits)')}
          <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} autoFocus onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        </label>
        <p className="hint">{t('Tell the PIN only to {name}. It is not shown again.', { name: person.name })}</p>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || pin.length < 4}>{busy ? t('Please wait…') : t('Save')}</button>
        {person.hasPin && <button type="button" className="danger" disabled={busy} onClick={() => save(null)}>{t('Take the PIN away')}</button>}
      </form>
    </Sheet>
  )
}

function LoginSheet({ session, person, onClose }: { session: Session; person: Employee; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const logins = useLoad(() => staffLogins(shop.ctx), [shop])
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<UserRole>(person.job === 'manager' && isAdmin(user) ? 'Manager' : 'Cashier')
  const { busy, error, run } = useAction()
  const link = (userId: string | null) => void run(async () => {
    await linkLogin(shop.ctx, actor, person.id, userId)
    onClose()
  })
  function create(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const id = await shop.users.createUser(actor, { username, fullName: person.name, password, role })
      await linkLogin(shop.ctx, actor, person.id, id)
      onClose()
    })
  }
  const free = (logins.value ?? []).filter((login) => !login.employeeId)
  return (
    <Sheet title={t('Login')} onClose={onClose}>
      <p>{person.name}{person.username ? ` · ${person.username}` : ''}</p>
      <Problem text={logins.error || error} />
      {person.userId && <button type="button" disabled={busy} onClick={() => link(null)}>{t('This login is not theirs')}</button>}
      {free.length > 0 && (
        <section>
          <h2>{t('Use a login that is already there')}</h2>
          <div className="list">
            {free.map((login) => (
              <button key={login.id} type="button" className="row" disabled={busy} onClick={() => link(login.id)}>
                <span><strong>{login.username}</strong><small>{login.fullName} · {t(login.role)}</small></span>
              </button>
            ))}
          </div>
        </section>
      )}
      {!person.userId && (
        <form onSubmit={create}>
          <h2>{t('Make a new login')}</h2>
          <label>{t('Username')}<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
          <label>{t('Password for the first sign-in')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required /></label>
          <p className="hint">{t('At least 8 characters, with a letter and a number.')} {t('They choose their own password the first time they sign in.')}</p>
          {isAdmin(user) && (
            <div className="choice" role="group" aria-label={t('Role')}>
              {(['Cashier', 'Manager'] as const).map((one) => <button key={one} type="button" className={role === one ? 'on' : ''} aria-pressed={role === one} onClick={() => setRole(one)}>{t(one)}</button>)}
            </div>
          )}
          <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Make the login')}</button>
        </form>
      )}
    </Sheet>
  )
}

function LeavingSheet({ session, person, onClose }: { session: Session; person: Employee; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const today = localDay(shop.ctx.now())
  const check = useLoad(() => leavingCheck(shop.ctx, person.id), [shop, person.id])
  const [leftOn, setLeftOn] = useState(today)
  const [reason, setReason] = useState('')
  const { busy, error, run } = useAction()
  const open = check.value
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await leaveJob(shop.ctx, actor, { employeeId: person.id, leftOn, reason })
      onClose()
    })
  }
  return (
    <Sheet title={t('Left the shop')} onClose={onClose}>
      <p><strong>{person.name}</strong></p>
      <Problem text={check.error} />
      {open && (
        <ul className="facts">
          {open.advanceDue > 0 && <li className="owes">{t('Owes {amount} in advances. Take it off the last salary or collect it.', { amount: rupees(open.advanceDue, true) })}</li>}
          {open.unpaidSalary.map((month) => <li key={month.month}>{t('Salary for {month} not paid yet (about {amount}): pay it on the Salary tab.', { month: monthLabel(month.month), amount: rupees(month.pay) })}</li>)}
          {open.leaveLeft > 0 && <li>{t('{days} days of leave not taken this year.', { days: open.leaveLeft })}</li>}
          {open.login && <li>{t('The login {username} will be switched off.', { username: open.login.username })}</li>}
          {open.rosterDaysAfter > 0 && <li>{t('{count} days on the roster after today will be cleared.', { count: open.rosterDaysAfter })}</li>}
          <li>{t('The clock-in PIN is removed. Their attendance and pay history stay.')}</li>
        </ul>
      )}
      <form onSubmit={submit}>
        <label>{t('Last working day')}<input type="date" value={leftOn} max={today} onChange={(e) => setLeftOn(e.target.value)} required /></label>
        <label>{t('Reason (optional)')}<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <Problem text={error} />
        <button className="danger" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Mark as left')}</button>
      </form>
    </Sheet>
  )
}

function PersonEdit({ session, person, onClose }: { session: Session; person: Employee | null; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const mayPay = user.role !== 'Cashier'
  const [name, setName] = useState(person?.name ?? '')
  const [phone, setPhone] = useState(person?.phone ?? '')
  const [job, setJob] = useState<EmployeeJob>(person?.job ?? 'cashier')
  const [otherJobs, setOtherJobs] = useState<EmployeeJob[]>(person?.otherJobs ?? [])
  const [joinedOn, setJoinedOn] = useState(person?.joinedOn ?? (person ? '' : localDay(shop.ctx.now())))
  const [dayStart, setDayStart] = useState(person?.dayStart ?? '')
  const [dayEnd, setDayEnd] = useState(person?.dayEnd ?? '')
  const [leavePerYear, setLeavePerYear] = useState(String(person?.leavePerYear ?? 12))
  const [emergency, setEmergency] = useState(person?.emergencyContact ?? '')
  const [idType, setIdType] = useState<string>(person?.idType ?? '')
  const [idNumber, setIdNumber] = useState(person?.idNumber ?? '')
  const [notes, setNotes] = useState(person?.notes ?? '')
  const [payType, setPayType] = useState<PayType>(person?.payType ?? 'monthly')
  const [payRate, setPayRate] = useState(person?.payRate ? String(person.payRate) : '')
  const [overtime, setOvertime] = useState(person?.overtimeRate ? String(person.overtimeRate) : '')
  const [goal, setGoal] = useState(person?.targetGoal ? String(person.targetGoal) : '')
  const [incentive, setIncentive] = useState(person?.targetIncentive ? String(person.targetIncentive) : '')
  const { busy, error, run } = useAction()
  const sells = job === 'cashier' || job === 'manager'

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveEmployee(shop.ctx, actor, {
        name, phone, job, otherJobs: otherJobs.filter((other) => other !== job), joinedOn: joinedOn || null, dayStart, dayEnd, leavePerYear: toNumber(leavePerYear), emergencyContact: emergency,
        idType, idNumber, notes,
        ...(mayPay ? { payType, payRate: toNumber(payRate), overtimeRate: toNumber(overtime), targetGoal: sells ? toNumber(goal) : 0, targetIncentive: sells ? toNumber(incentive) : 0 } : {}),
      }, person?.id)
      onClose()
    })
  }
  const toggle = (other: EmployeeJob) => setOtherJobs((now) => (now.includes(other) ? now.filter((one) => one !== other) : [...now, other]))

  return (
    <Screen title={person ? t('Change employee') : t('New employee')} onBack={onClose}>
      <form onSubmit={submit}>
        <Group title={t('Name and phone')}>
          <label>{t('Name')}<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <label>{t('Phone')}<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
        </Group>
        <Group title={t('Job and hours')}>
          <label>{t('Job')}
            <select value={job} onChange={(e) => setJob(e.target.value as EmployeeJob)}>{JOBS.map((one) => <option key={one} value={one}>{t(JOB_NAMES[one])}</option>)}</select>
          </label>
          <div className="choice small" role="group" aria-label={t('Also works as')}>
            {JOBS.filter((one) => one !== job && one !== 'other').map((one) => <button key={one} type="button" className={otherJobs.includes(one) ? 'on' : ''} aria-pressed={otherJobs.includes(one)} onClick={() => toggle(one)}>{t(JOB_NAMES[one])}</button>)}
          </div>
          <label>{t('Joined on')}<input type="date" value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} /></label>
          <div className="pair">
            <label>{t('Day starts')}<input type="time" value={dayStart} onChange={(e) => setDayStart(e.target.value)} /></label>
            <label>{t('Day ends')}<input type="time" value={dayEnd} onChange={(e) => setDayEnd(e.target.value)} /></label>
          </div>
          <p className="hint">{t('Coming more than 10 minutes after the start counts as late. Leave both empty for no late mark.')}</p>
          <NumberInput label={t('Leave days in a year')} value={leavePerYear} onChange={setLeavePerYear} step="1" />
        </Group>
        {mayPay && (
          <>
            <Group title={t('Salary')}>
              <div className="choice" role="group" aria-label={t('How are they paid?')}>
                <button type="button" className={payType === 'monthly' ? 'on' : ''} aria-pressed={payType === 'monthly'} onClick={() => setPayType('monthly')}>{t('Salary a month')}</button>
                <button type="button" className={payType === 'daily' ? 'on' : ''} aria-pressed={payType === 'daily'} onClick={() => setPayType('daily')}>{t('Wage a day')}</button>
              </div>
              <NumberInput label={payType === 'daily' ? t('Wage a day (₹)') : t('Salary a month (₹)')} value={payRate} onChange={setPayRate} placeholder="0" />
              <NumberInput label={t('Overtime an hour (₹, 0 = none)')} value={overtime} onChange={setOvertime} placeholder="0" />
              {sells && (
                <div className="pair">
                  <NumberInput label={t('Sales target a month (₹)')} value={goal} onChange={setGoal} placeholder="0" />
                  <NumberInput label={t('Incentive when reached (₹)')} value={incentive} onChange={setIncentive} placeholder="0" />
                </div>
              )}
            </Group>
          </>
        )}
        <Group title={t('ID proof and notes')}>
          <label>{t('ID proof')}
            <select value={idType} onChange={(e) => setIdType(e.target.value)}>
              <option value="">{t('None')}</option>
              {Object.keys(ID_NAMES).map((one) => <option key={one} value={one}>{t(ID_NAMES[one])}</option>)}
            </select>
          </label>
          {idType && <label>{t('ID number')}<input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>}
          {idType === 'aadhaar' && <p className="hint">{t('Only the last four digits of an Aadhaar number are kept.')}</p>}
          <label>{t('Emergency contact')}<input value={emergency} onChange={(e) => setEmergency(e.target.value)} /></label>
          <label>{t('Notes')}<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </Group>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Screen>
  )
}
