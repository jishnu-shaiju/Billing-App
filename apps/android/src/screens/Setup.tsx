import { useState, type FormEvent } from 'react'
import type { SignedInUser } from '@shop/data'
import { LanguageSwitch, useLang } from '../lang'
import type { Shop } from '../platform/boot'

/** First run: the owner's login, then the recovery code shown once. */
export function Setup({ shop, onDone }: { shop: Shop; onDone: (user: SignedInUser) => void }) {
  const { t } = useLang()
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<{ user: SignedInUser; recoveryCode: string } | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (password !== again) return setError(t('The two passwords are not the same.'))
    setBusy(true)
    setError('')
    try {
      setMade(await shop.users.createFirstAdmin({ username, fullName, password }))
    } catch (problem) {
      setError(t(problem instanceof Error ? problem.message : String(problem)))
    } finally {
      setBusy(false)
    }
  }

  if (made) {
    return (
      <main className="page narrow">
        <h1>{t('Write this code down')}</h1>
        <p className="code">{made.recoveryCode}</p>
        <p>{t('If you forget the owner’s password, this code is the only way to set a new one. It is shown only now. Keep it away from the phone.')}</p>
        <button className="primary" type="button" onClick={() => onDone(made.user)}>{t('I have written it down')}</button>
      </main>
    )
  }

  return (
    <main className="page narrow">
      <LanguageSwitch />
      <h1>{t('Set up this phone')}</h1>
      <p>{t('Make the owner’s login. It can do everything in the app.')}</p>
      <form onSubmit={submit}>
        <label>{t('Your name')}<input value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" required /></label>
        <label>{t('Username')}<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
        <label>{t('Password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required /></label>
        <label>{t('Type the password again')}<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></label>
        <p className="hint">{t('At least 8 characters, with a letter and a number.')}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Continue')}</button>
      </form>
    </main>
  )
}
