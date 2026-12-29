import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { alterationCounts, getSettings, type Actor, type SignedInUser } from '@shop/data'
import { BACK_LEVEL, useBack } from '../back'
import { dailyBackupIfDue } from '../flows/backup'
import { refreshReminders } from '../flows/reminders'
import { useLang } from '../lang'
import type { Shop } from '../platform/boot'
import { Bills } from './Bills'
import { Customers } from './Customers'
import { Home } from './Home'
import { Labels } from './Labels'
import { Lock } from './Lock'
import { More } from './More'
import { Products } from './Products'
import { Sale } from './Sale'
import { Problem, useAction } from '../ui'

export type Tab = 'home' | 'sale' | 'products' | 'customers' | 'bills' | 'more'

export interface Session {
  shop: Shop
  user: SignedInUser
  actor: Actor
  go: (tab: Tab) => void
}

/** The app after sign-in: the tabs, the lock that comes down when the phone is left alone, and the daily backup. */
export function Main({ shop, user, onSignOut, onUser }: { shop: Shop; user: SignedInUser; onSignOut: () => void; onUser: (user: SignedInUser) => void }) {
  const { t, lang } = useLang()
  const [tab, setTab] = useState<Tab>('home')
  /** Products whose labels were asked for from a design page. */
  const [labelsFor, setLabelsFor] = useState<string[] | null>(null)
  const [locked, setLocked] = useState(false)
  const lastTouch = useRef(Date.now())
  const lockAfter = useRef(0)

  // Lock when nobody has touched the screen for the time set in Settings, or when the app goes to the background.
  useEffect(() => {
    void getSettings(shop.ctx).then((settings) => { lockAfter.current = Math.max(settings.autoLockMinutes, 0) * 60_000 })
    const touched = () => { lastTouch.current = Date.now() }
    const check = () => { if (lockAfter.current > 0 && Date.now() - lastTouch.current > lockAfter.current) setLocked(true) }
    const hidden = () => { if (document.visibilityState === 'hidden' && lockAfter.current > 0) lastTouch.current = Date.now() - lockAfter.current / 2 }
    window.addEventListener('pointerdown', touched, true)
    window.addEventListener('keydown', touched, true)
    document.addEventListener('visibilitychange', hidden)
    const timer = setInterval(check, 5000)
    return () => {
      window.removeEventListener('pointerdown', touched, true)
      window.removeEventListener('keydown', touched, true)
      document.removeEventListener('visibilitychange', hidden)
      clearInterval(timer)
    }
  }, [shop])

  // The daily backup, the first time someone is signed in that day. It never holds up the screen.
  useEffect(() => {
    void dailyBackupIfDue(shop, user.fullName)
  }, [shop, user.fullName])

  // Reminders on the phone (when switched on in More): worked out again at start, on coming back to the app
  // and on coming back to Home, so one that no longer applies (the day was closed, a backup was sent) is taken away.
  useEffect(() => {
    const refresh = () => { void alterationCounts(shop.ctx).catch(() => undefined).then((alterations) => refreshReminders(shop, t, lang, alterations ? { alterations } : undefined)) }
    if (tab === 'home') refresh()
    const shown = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', shown)
    return () => document.removeEventListener('visibilitychange', shown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop, tab, lang])

  const go = useCallback((next: Tab) => setTab(next), [])
  // The phone's back from any other tab comes home; from Home it leaves the app.
  useBack(!locked && tab !== 'home' ? () => setTab('home') : undefined, BACK_LEVEL.tabs)
  const session: Session = { shop, user, actor: { id: user.id, name: user.fullName }, go }

  if (locked) {
    return <Lock shop={shop} user={user} onSignOut={onSignOut} onUnlock={(next) => { lastTouch.current = Date.now(); setLocked(false); if (next.id !== user.id) onUser(next) }} />
  }

  if (user.mustChangePassword) return <FirstPassword shop={shop} user={user} onDone={() => onUser({ ...user, mustChangePassword: false })} onSignOut={onSignOut} />

  const tabs: Array<{ id: Tab; label: string; icon: string }> = [
    { id: 'home', label: t('Home'), icon: '⌂' },
    { id: 'sale', label: t('Bill'), icon: '🧾' },
    { id: 'products', label: t('Products'), icon: '▦' },
    { id: 'customers', label: t('Customers'), icon: '☺' },
    { id: 'more', label: t('More'), icon: '⋯' },
  ]

  return (
    <div className="app">
      <div className="app-body">
        {tab === 'home' && <Home session={session} onLock={() => setLocked(true)} />}
        {/* The bill stays alive behind the other tabs, so looking up a product does not lose it. */}
        <div hidden={tab !== 'sale'} className="keep"><Sale session={session} active={tab === 'sale'} /></div>
        {tab === 'products' && !labelsFor && <Products session={session} onLabels={setLabelsFor} />}
        {tab === 'products' && labelsFor && <Labels session={session} productIds={labelsFor} onBack={() => setLabelsFor(null)} />}
        {tab === 'customers' && <Customers session={session} />}
        {tab === 'bills' && <Bills session={session} onBack={() => setTab('home')} />}
        {tab === 'more' && <More session={session} onSignOut={onSignOut} onLock={() => setLocked(true)} onUser={onUser} />}
      </div>
      <nav className="tabs" aria-label={t('Main menu')}>
        {tabs.map((each) => (
          <button key={each.id} type="button" className={tab === each.id ? 'on' : ''} aria-current={tab === each.id ? 'page' : undefined} onClick={() => setTab(each.id)}>
            <span aria-hidden="true">{each.icon}</span>{each.label}
          </button>
        ))}
      </nav>
    </div>
  )
}

/** Someone signing in with a password another person chose for them picks their own before anything else. */
function FirstPassword({ shop, user, onDone, onSignOut }: { shop: Shop; user: SignedInUser; onDone: () => void; onSignOut: () => void }) {
  const { t } = useLang()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const { busy, error, setError, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (next !== again) return setError(t('The two passwords are not the same.'))
    void run(async () => {
      await shop.users.changePassword(user.id, current, next)
      onDone()
    })
  }

  return (
    <main className="page narrow">
      <h1>{t('Choose your own password')}</h1>
      <p>{t('The password you signed in with was chosen by someone else. Choose one only you know.')}</p>
      <form onSubmit={submit}>
        <label>{t('Password now')}<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></label>
        <label>{t('New password')}<input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required /></label>
        <label>{t('Type the password again')}<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></label>
        <p className="hint">{t('At least 8 characters, with a letter and a number.')}</p>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Change password')}</button>
        <button type="button" className="quiet" onClick={onSignOut}>{t('Sign out')}</button>
      </form>
    </main>
  )
}
