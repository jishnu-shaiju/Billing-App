import { useEffect, useState, type FormEvent } from 'react'
import type { SignedInUser, UserRole } from '@shop/data'
import { useLang } from '../lang'
import type { Shop } from '../platform/boot'
import { Problem, useAction } from '../ui'

const FINGER_KEY = 'quick.fingerprint'

/** Whether this person chose to unlock with a fingerprint on this phone. */
export function fingerprintOn(userId: string): boolean {
  try {
    return (JSON.parse(localStorage.getItem(FINGER_KEY) ?? '[]') as string[]).includes(userId)
  } catch {
    return false
  }
}

export function setFingerprint(userId: string, on: boolean): void {
  let ids: string[] = []
  try {
    ids = JSON.parse(localStorage.getItem(FINGER_KEY) ?? '[]') as string[]
  } catch { /* start again */ }
  ids = ids.filter((id) => id !== userId)
  if (on) ids.push(userId)
  localStorage.setItem(FINGER_KEY, JSON.stringify(ids))
}

/**
 * The locked screen: the person who was signed in comes back with their PIN,
 * fingerprint or password; someone else with a PIN can take over (fast user
 * switch). Nothing behind it can be touched.
 */
export function Lock({ shop, user, onUnlock, onSignOut }: { shop: Shop; user: SignedInUser; onUnlock: (user: SignedInUser) => void; onSignOut: () => void }) {
  const { t } = useLang()
  const [who, setWho] = useState<{ id: string; fullName: string; role: UserRole; hasPin: boolean }>({ id: user.id, fullName: user.fullName, role: user.role, hasPin: user.hasPin })
  const [others, setOthers] = useState<Array<{ id: string; fullName: string; role: UserRole }>>([])
  const [choosing, setChoosing] = useState(false)
  const [pin, setPin] = useState('')
  const [password, setPassword] = useState('')
  const [canFinger, setCanFinger] = useState(false)
  const { busy, error, setError, run } = useAction()
  const isSelf = who.id === user.id

  useEffect(() => {
    void shop.users.switchList().then(setOthers, () => setOthers([]))
    if (fingerprintOn(user.id)) void shop.platform.biometric.available().then(setCanFinger, () => setCanFinger(false))
  }, [shop, user.id])

  function tryPin(value: string) {
    void run(async () => {
      try {
        onUnlock(await shop.users.signInWithPin(who.id, value))
      } finally {
        setPin('')
      }
    })
  }

  function press(digit: string) {
    if (busy) return
    setError('')
    const next = (pin + digit).slice(0, 6)
    setPin(next)
  }

  function withPassword(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      try {
        const signedIn = await shop.users.signIn(user.username, password)
        onUnlock(signedIn)
      } finally {
        setPassword('')
      }
    })
  }

  function withFinger() {
    void run(async () => {
      if (await shop.platform.biometric.confirm(t('Unlock'), user.fullName, t('Cancel'))) onUnlock(user)
    })
  }

  if (choosing) {
    return (
      <main className="page narrow">
        <h1>{t('Who is using the phone?')}</h1>
        <div className="list">
          {others.map((person) => (
            <button key={person.id} type="button" className="row" onClick={() => { setWho({ ...person, hasPin: true }); setChoosing(false); setPin(''); setError('') }}>
              <span>{person.fullName}</span><span className="hint">{t(person.role)}</span>
            </button>
          ))}
        </div>
        {others.length === 0 && <p className="hint">{t('Nobody has a PIN yet. A PIN is set in More › My PIN.')}</p>}
        <button type="button" onClick={() => setChoosing(false)}>{t('Back')}</button>
        <button type="button" className="quiet" onClick={onSignOut}>{t('Sign in with a password instead')}</button>
      </main>
    )
  }

  return (
    <main className="page narrow center lock">
      <p className="hint">{t('Locked')}</p>
      <h1>{who.fullName}</h1>
      {who.hasPin ? (
        <>
          <p className="pin-dots" aria-label={t('PIN')}>{'●'.repeat(pin.length)}{'○'.repeat(Math.max(4 - pin.length, 0))}</p>
          <div className="pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} type="button" onClick={() => press(d)}>{d}</button>)}
            <button type="button" className="quiet" onClick={() => setPin(pin.slice(0, -1))} aria-label={t('Remove last digit')}>⌫</button>
            <button type="button" onClick={() => press('0')}>0</button>
            <button type="button" className="primary" disabled={busy || pin.length < 4} onClick={() => tryPin(pin)}>{t('OK')}</button>
          </div>
        </>
      ) : (
        <form onSubmit={withPassword}>
          <label>{t('Password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
          <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Unlock')}</button>
        </form>
      )}
      <Problem text={error} />
      {isSelf && canFinger && <button type="button" onClick={withFinger}>{t('Use fingerprint')}</button>}
      <button type="button" className="quiet" onClick={() => setChoosing(true)}>{t('Switch user')}</button>
      {!isSelf && <button type="button" className="quiet" onClick={() => { setWho({ id: user.id, fullName: user.fullName, role: user.role, hasPin: user.hasPin }); setPin('') }}>{t('Back to {name}', { name: user.fullName })}</button>}
    </main>
  )
}
