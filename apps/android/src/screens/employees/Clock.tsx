import { useState, type FormEvent } from 'react'
import { clockPeople, clockWithPin, type ClockPerson, type ClockResult } from '@shop/data'
import { useLang } from '../../lang'
import { Problem, Sheet, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { clockLabel, hoursLabel, JOB_NAMES } from './shared'

/**
 * Clock in or out on the shared phone. The person picks their name and types
 * their own PIN. Whoever is signed in stays signed in, and their bill is not touched.
 */
export function ClockSheet({ session, onClose }: { session: Session; onClose: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [person, setPerson] = useState<ClockPerson | null>(null)
  const [pin, setPin] = useState('')
  const [done, setDone] = useState<ClockResult | null>(null)
  const people = useLoad(() => clockPeople(shop.ctx), [shop, done])
  const { busy, error, setError, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!person) return
    void run(async () => {
      try {
        setDone(await clockWithPin(shop.ctx, person.id, pin))
        setPerson(null)
      } finally {
        setPin('')
      }
    })
  }

  return (
    <Sheet title={t('Clock in or out')} onClose={onClose}>
      {done && (
        <p className="toast ok" role="status">
          {done.action === 'in' ? t('{name} clocked in at {time}.', { name: done.name, time: clockLabel(done.at) }) : t('{name} clocked out at {time}. Worked {hours}.', { name: done.name, time: clockLabel(done.at), hours: hoursLabel(done.minutes ?? 0) })}
        </p>
      )}
      <Problem text={people.error} />
      {!person && (
        <div className="list">
          {(people.value ?? []).map((one) => (
            <button key={one.id} type="button" className="row" onClick={() => { setPerson(one); setDone(null); setError('') }}>
              <span><strong>{one.name}</strong><small>{t(JOB_NAMES[one.job])}</small></span>
              <span className={one.clockedInAt ? 'paid' : 'hint'}>{one.clockedInAt ? t('In since {time}', { time: clockLabel(one.clockedInAt) }) : t('Not in')}</span>
            </button>
          ))}
          {people.value && people.value.length === 0 && <p className="hint">{t('Nobody has a clock-in PIN yet. A manager sets it in Employees, People.')}</p>}
        </div>
      )}
      {person && (
        <form onSubmit={submit}>
          <p><strong>{person.name}</strong> · {person.clockedInAt ? t('In since {time}', { time: clockLabel(person.clockedInAt) }) : t('Not in')}</p>
          <label>{t('Your clock-in PIN')}
            <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} autoFocus onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
          </label>
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy || pin.length < 4}>{busy ? t('Please wait…') : person.clockedInAt ? t('Clock out') : t('Clock in')}</button>
          <button type="button" className="quiet" onClick={() => { setPerson(null); setPin(''); setError('') }}>{t('Someone else')}</button>
        </form>
      )}
    </Sheet>
  )
}
