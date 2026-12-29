import { useState, type FormEvent } from 'react'
import type { SignedInUser } from '@shop/data'
import { LanguageSwitch, useLang } from '../lang'
import type { Shop } from '../platform/boot'
import { Problem, useAction } from '../ui'

export function SignIn({ shop, onDone }: { shop: Shop; onDone: (user: SignedInUser) => void }) {
  const { t } = useLang()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [forgot, setForgot] = useState(false)
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      try {
        onDone(await shop.users.signIn(username, password))
      } finally {
        setPassword('')
      }
    })
  }

  if (forgot) return <Recover shop={shop} onBack={() => setForgot(false)} />

  return (
    <main className="page narrow">
      <LanguageSwitch />
      <h1>{t('Shop Billing')}</h1>
      <form onSubmit={submit}>
        <label>{t('Username')}<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
        <label>{t('Password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Sign in')}</button>
      </form>
      <button type="button" className="quiet" onClick={() => setForgot(true)}>{t('Owner forgot the password')}</button>
    </main>
  )
}

/** The owner sets a new password with the recovery code written down at set-up. */
function Recover({ shop, onBack }: { shop: Shop; onBack: () => void }) {
  const { t } = useLang()
  const [username, setUsername] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [newCode, setNewCode] = useState('')
  const { busy, error, setError, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (password !== again) return setError(t('The two passwords are not the same.'))
    void run(async () => {
      setNewCode((await shop.users.recoverAdmin(code, username, password)).recoveryCode)
    })
  }

  if (newCode) {
    return (
      <main className="page narrow">
        <h1>{t('Write this code down')}</h1>
        <p className="code">{newCode}</p>
        <p>{t('The password is changed. The old recovery code no longer works; this is the new one. It is shown only now.')}</p>
        <button className="primary" type="button" onClick={onBack}>{t('I have written it down')}</button>
      </main>
    )
  }
  return (
    <main className="page narrow">
      <h1>{t('Set a new owner password')}</h1>
      <p>{t('Type the recovery code that was shown when the app was set up.')}</p>
      <form onSubmit={submit}>
        <label>{t('Owner’s username')}<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
        <label>{t('Recovery code')}<input value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" required /></label>
        <label>{t('New password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required /></label>
        <label>{t('Type the password again')}<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Change password')}</button>
        <button type="button" onClick={onBack}>{t('Back')}</button>
      </form>
    </main>
  )
}
