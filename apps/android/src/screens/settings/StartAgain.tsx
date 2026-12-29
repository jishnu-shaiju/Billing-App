import { useState, type FormEvent } from 'react'
import { shopCounts, ShopError } from '@shop/data'
import { isAdmin } from '../../can'
import { useLang } from '../../lang'
import { Problem, Screen, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { clearTrialData, resetToNew, type StartedAgain } from './startAgain'

type Kind = 'clear' | 'reset'
/** The word to type. It is the same in both languages, so it cannot be typed by habit. */
export const WORD: Record<Kind, string> = { clear: 'CLEAR', reset: 'RESET' }

/** Clear the trial data, or reset to a new application. Both make a backup first, ask for the Admin's password and a typed word, and delete nothing. */
export function StartAgain({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, user, actor } = session
  const [kind, setKind] = useState<Kind | null>(null)
  const [keepProducts, setKeepProducts] = useState(true)
  const [keepStock, setKeepStock] = useState(false)
  const [keepPeople, setKeepPeople] = useState(false)
  const [password, setPassword] = useState('')
  const [word, setWord] = useState('')
  const [progress, setProgress] = useState('')
  const [done, setDone] = useState<StartedAgain | null>(null)
  const { busy, error, setError, run } = useAction()
  const counts = useLoad(() => shopCounts(shop.ctx), [shop])

  if (!isAdmin(user)) return <Screen title={t('Starting again')} onBack={onBack}><p className="warn">{t('Only the Admin can do this.')}</p></Screen>

  // After the switch the old data file is closed: the only thing left to do is start the app again.
  if (done) {
    return (
      <Screen title={t('Starting again')}>
        <p role="status" className="paid">{kind === 'reset' ? t('The app is now empty, as on a new phone.') : t('The trial data is cleared.')}</p>
        <p>{t('The data from before is kept in the backup {file}, in Documents/ShopBackups. It can be brought back with More › Backup › Restore a backup.', { file: done.backup.name })}</p>
        <p className="hint">{t('Nothing was deleted: the old data file also stays inside the app on this phone.')}</p>
        <button type="button" className="primary" onClick={() => shop.platform.reload()}>{t('Start the app again')}</button>
      </Screen>
    )
  }

  if (!kind) {
    return (
      <Screen title={t('Starting again')} onBack={onBack}>
        <p className="hint">{t('For the end of a trial, or before the phone goes to another shop. Both ask for your password and make a backup first.')}</p>
        <div className="list menu">
          <button type="button" className="row" onClick={() => setKind('clear')}>
            <span><strong>{t('Clear the trial data')}</strong><small>{t('Bills, purchases, cash days, expenses and attendance go. Logins and settings stay; you choose whether products and customers stay.')}</small></span><span>›</span>
          </button>
          <button type="button" className="row" onClick={() => setKind('reset')}>
            <span><strong>{t('Reset to a new application')}</strong><small>{t('Everything goes: products, customers, logins and settings. The app starts as on a new phone.')}</small></span><span>›</span>
          </button>
        </div>
      </Screen>
    )
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!kind) return
    if (!password) return setError(t('Enter your password.'))
    if (word.trim() !== WORD[kind]) return setError(t('Type {word} in capital letters.', { word: WORD[kind] }))
    void run(async () => {
      // The Admin who is signed in, with their own password: nobody else's will do.
      const who = await shop.users.approve(user.username, password, kind === 'clear' ? 'clear the trial data' : 'reset to a new application')
      if (who.id !== user.id) throw new ShopError('Only the Admin can do this.')
      const show = (fraction: number) => setProgress(t('Writing the backup… {percent}%', { percent: Math.round(fraction * 100) }))
      const result = kind === 'clear'
        ? await clearTrialData(shop, actor, { products: keepProducts, stock: keepProducts && keepStock, people: keepPeople }, show)
        : await resetToNew(shop, actor, t('Shop backup'), show)
      setDone(result)
    })
  }

  const c = counts.value
  return (
    <Screen title={kind === 'clear' ? t('Clear the trial data') : t('Reset to a new application')} onBack={busy ? undefined : () => { setKind(null); setPassword(''); setWord(''); setError('') }}>
      <form onSubmit={submit}>
        {c && <p className="hint">{t('In the app now: {bills} bills, {products} products, {customers} customers, {suppliers} suppliers, {users} logins.', { bills: c.bills, products: c.products, customers: c.customers, suppliers: c.suppliers, users: c.users })}</p>}
        {kind === 'clear' ? (
          <>
            <p>{t('The app starts again with no bills, no purchases, no cash days and no expenses. Bill numbers start again from 1. Logins, PINs and settings stay.')}</p>
            <label className="check"><input type="checkbox" checked={keepProducts} onChange={(e) => setKeepProducts(e.target.checked)} /><span>{t('Keep the products and categories')}</span></label>
            {keepProducts && <label className="check"><input type="checkbox" checked={keepStock} onChange={(e) => setKeepStock(e.target.checked)} /><span>{t('Keep the stock each product has now (otherwise every product starts at zero)')}</span></label>}
            <label className="check"><input type="checkbox" checked={keepPeople} onChange={(e) => setKeepPeople(e.target.checked)} /><span>{t('Keep the customers and suppliers (nobody owes anything)')}</span></label>
            <p className="hint">{t('A backup is made first, into Documents/ShopBackups.')}</p>
          </>
        ) : (
          <>
            <p className="warn">{t('The app is emptied and starts as on a new phone. The backup made now is the only way back: keep it, and remember the backup password.')}</p>
            <p className="hint">{t('A backup is made first and the share screen opens: send it to Google Drive, WhatsApp or email before going on.')}</p>
          </>
        )}
        <label>{t('Your password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        <label>{t('Type {word} to go on', { word: WORD[kind] })}<input value={word} onChange={(e) => setWord(e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>
        {busy && <p role="status">{progress || t('Please wait…')}</p>}
        <Problem text={error} />
        <button className="danger" type="submit" disabled={busy}>{kind === 'clear' ? t('Back up, then clear the trial data') : t('Send the backup, then reset')}</button>
      </form>
    </Screen>
  )
}
