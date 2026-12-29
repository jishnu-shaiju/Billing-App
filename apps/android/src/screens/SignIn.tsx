import { useState, type FormEvent } from 'react'
import type { SignedInUser } from '@shop/data'
import { LanguageSwitch, useLang } from '../lang'
import type { Shop } from '../platform/boot'

export function SignIn({ shop, onDone }: { shop: Shop; onDone: (user: SignedInUser) => void }) {
  const { t } = useLang()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      onDone(await shop.users.signIn(username, password))
    } catch (problem) {
      setError(t(problem instanceof Error ? problem.message : String(problem)))
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="page narrow">
      <LanguageSwitch />
      <h1>{t('Shop Billing')}</h1>
      <form onSubmit={submit}>
        <label>{t('Username')}<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
        <label>{t('Password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Sign in')}</button>
      </form>
    </main>
  )
}
