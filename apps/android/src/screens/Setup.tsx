import { useState, type FormEvent } from 'react'
import { backupPasswordError, saveSettings, setBackupPassword, type Actor, type BackupHeader, type SignedInUser } from '@shop/data'
import { backupHeader, restoreFromFile, rewindable, type Rewindable } from '../flows/backup'
import { importVyaparFile, type VyaparFileReport } from '../flows/vyapar'
import { LanguageSwitch, useLang } from '../lang'
import type { Shop } from '../platform/boot'
import { Problem, rupees, shortTime, useAction } from '../ui'

const PENDING_KEY = 'setup.pending'

/** True when the owner's login exists but the rest of the first set-up was not finished. */
export function setupPending(): boolean {
  try {
    return localStorage.getItem(PENDING_KEY) === '1'
  } catch {
    return false
  }
}

function markPending(on: boolean): void {
  try {
    if (on) localStorage.setItem(PENDING_KEY, '1')
    else localStorage.removeItem(PENDING_KEY)
  } catch { /* the wizard then cannot be resumed; the same things are in More › Settings */ }
}

type Step = 'welcome' | 'owner' | 'code' | 'shop' | 'vyapar' | 'backup' | 'restore'

/**
 * First run. A new shop: the owner's login, the recovery code (shown once),
 * the shop's details, data from Vyapar if the shop has it, and the backup
 * password. Or: a backup from the shop's old phone is restored.
 */
export function Setup({ shop, resumeAs, onDone }: { shop: Shop; resumeAs: SignedInUser | null; onDone: (user: SignedInUser) => void }) {
  const { t } = useLang()
  const [step, setStep] = useState<Step>(resumeAs ? 'shop' : 'welcome')
  const [user, setUser] = useState<SignedInUser | null>(resumeAs)
  const [recoveryCode, setRecoveryCode] = useState('')
  const actor: Actor | null = user ? { id: user.id, name: user.fullName } : null

  function finish() {
    markPending(false)
    if (user) onDone(user)
  }

  if (step === 'welcome') {
    return (
      <main className="page narrow">
        <LanguageSwitch />
        <h1>{t('Shop Billing')}</h1>
        <p>{t('Everything is kept on this phone. The app works without the internet.')}</p>
        <button className="primary" type="button" onClick={() => setStep('owner')}>{t('Set up a new shop')}</button>
        <button type="button" onClick={() => setStep('restore')}>{t('Restore a backup from another phone')}</button>
      </main>
    )
  }
  if (step === 'restore') return <RestoreStep shop={shop} onBack={() => setStep('welcome')} />
  if (step === 'owner') {
    return <OwnerStep shop={shop} onBack={() => setStep('welcome')} onMade={(made) => { markPending(true); setUser(made.user); setRecoveryCode(made.recoveryCode); setStep('code') }} />
  }
  if (step === 'code') {
    return (
      <main className="page narrow">
        <h1>{t('Write this code down')}</h1>
        <p className="code">{recoveryCode}</p>
        <p>{t('If you forget the owner’s password, this code is the only way to set a new one. It is shown only now. Keep it away from the phone.')}</p>
        <button className="primary" type="button" onClick={() => setStep('shop')}>{t('I have written it down')}</button>
      </main>
    )
  }
  if (!actor) return null
  if (step === 'shop') return <ShopStep shop={shop} actor={actor} onNext={() => setStep('vyapar')} />
  if (step === 'vyapar') return <VyaparStep shop={shop} actor={actor} onNext={() => setStep('backup')} />
  return <BackupStep shop={shop} onNext={finish} />
}

function OwnerStep({ shop, onBack, onMade }: { shop: Shop; onBack: () => void; onMade: (made: { user: SignedInUser; recoveryCode: string }) => void }) {
  const { t } = useLang()
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const { busy, error, setError, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (password !== again) return setError(t('The two passwords are not the same.'))
    void run(async () => onMade(await shop.users.createFirstAdmin({ username, fullName, password })))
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
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Continue')}</button>
        <button type="button" onClick={onBack}>{t('Back')}</button>
      </form>
    </main>
  )
}

function ShopStep({ shop, actor, onNext }: { shop: Shop; actor: Actor; onNext: () => void }) {
  const { t } = useLang()
  const [storeName, setStoreName] = useState('')
  const [address, setAddress] = useState('')
  const [phone, setPhone] = useState('')
  const [gstNumber, setGstNumber] = useState('')
  const [sizeAndColour, setSizeAndColour] = useState(false)
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveSettings(shop.ctx, actor, { storeName: storeName.trim(), address: address.trim(), phone: phone.trim(), gstNumber: gstNumber.trim().toUpperCase(), sizeAndColour })
      onNext()
    })
  }

  return (
    <main className="page narrow">
      <h1>{t('About the shop')}</h1>
      <p className="hint">{t('This is printed at the top of every bill. It can be changed later in Settings.')}</p>
      <form onSubmit={submit}>
        <label>{t('Shop name')}<input value={storeName} onChange={(e) => setStoreName(e.target.value)} required /></label>
        <label>{t('Address')}<textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} /></label>
        <label>{t('Phone')}<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
        <label>{t('GST number (leave empty if the shop has none)')}<input value={gstNumber} onChange={(e) => setGstNumber(e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>
        <label className="check"><input type="checkbox" checked={sizeAndColour} onChange={(e) => setSizeAndColour(e.target.checked)} /><span>{t('Products have a size and a colour (clothes, footwear)')}</span></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Continue')}</button>
      </form>
    </main>
  )
}

function VyaparStep({ shop, actor, onNext }: { shop: Shop; actor: Actor; onNext: () => void }) {
  const { t } = useLang()
  const [report, setReport] = useState<VyaparFileReport | null>(null)
  const { busy, error, run } = useAction()

  function choose() {
    void run(async () => {
      const file = await shop.platform.files.pickFile()
      if (!file) return
      try {
        setReport(await importVyaparFile(shop, actor, file))
      } finally {
        await file.release().catch(() => undefined)
      }
    })
  }

  if (report) {
    return (
      <main className="page narrow">
        <h1>{t('Brought from Vyapar')}</h1>
        <ul className="facts">
          <li>{t('{count} products', { count: report.products })} · {t('{count} with stock', { count: report.productsWithStock })}</li>
          <li>{t('{count} categories', { count: report.categories })}</li>
          <li>{t('{count} customers', { count: report.customers })} · {t('{count} owe {amount}', { count: report.customersWhoOwe, amount: rupees(report.totalOwed) })}</li>
          {report.expenses > 0 && <li>{t('{count} expenses, {amount} in all', { count: report.expenses, amount: rupees(report.expensesTotal) })}</li>}
        </ul>
        {report.changed.length > 0 && (<><h2>{t('Changed on the way')}</h2><ul className="notes">{report.changed.map((line) => <li key={line}>{line}</li>)}</ul></>)}
        {report.notCarried.length > 0 && (<><h2>{t('Left in Vyapar')}</h2><ul className="notes">{report.notCarried.map((line) => <li key={line}>{line}</li>)}</ul></>)}
        <p className="hint">{t('Check a few products and customers against Vyapar before the first sale.')}</p>
        <button className="primary" type="button" onClick={onNext}>{t('Continue')}</button>
      </main>
    )
  }
  return (
    <main className="page narrow">
      <h1>{t('Bring data from Vyapar')}</h1>
      <p>{t('If the shop uses Vyapar, its products, stock, categories and customers with what they owe can be brought in now. Past sales stay in Vyapar.')}</p>
      <ol className="steps">
        <li>{t('In Vyapar: Menu › Backup/Restore › Backup to phone. It makes a file ending in .vyb.')}</li>
        <li>{t('Come back here and choose that file.')}</li>
      </ol>
      <p className="hint">{t('This can only be done now, while the shop is empty.')}</p>
      <Problem text={error} />
      <button className="primary" type="button" disabled={busy} onClick={choose}>{busy ? t('Reading the file…') : t('Choose the Vyapar file')}</button>
      <button type="button" disabled={busy} onClick={onNext}>{t('Skip: start with an empty shop')}</button>
    </main>
  )
}

function BackupStep({ shop, onNext }: { shop: Shop; onNext: () => void }) {
  const { t } = useLang()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const { busy, error, setError, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    const wrong = backupPasswordError(password)
    if (wrong) return setError(t(wrong))
    if (password !== again) return setError(t('The two passwords are not the same.'))
    void run(async () => {
      await setBackupPassword(shop.ctx, password)
      onNext()
    })
  }

  return (
    <main className="page narrow">
      <h1>{t('Backup password')}</h1>
      <p>{t('Every day the app saves a locked copy of the shop’s data in Documents/ShopBackups on this phone. This password opens it on a new phone.')}</p>
      <p className="warn">{t('Write it down and keep it with the recovery code. Without it a backup cannot be opened by anyone.')}</p>
      <form onSubmit={submit}>
        <label>{t('Backup password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required /></label>
        <label>{t('Type the password again')}<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></label>
        <p className="hint">{t('At least 8 characters.')}</p>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Finish')}</button>
      </form>
    </main>
  )
}

/** A backup from the shop's old phone, onto this new one. */
export function RestoreStep({ shop, onBack }: { shop: Shop; onBack: () => void }) {
  const { t } = useLang()
  const [file, setFile] = useState<{ picked: Rewindable; header: BackupHeader } | null>(null)
  const [password, setPassword] = useState('')
  const [progress, setProgress] = useState('')
  const [done, setDone] = useState<{ rows: number; shopName: string | null } | null>(null)
  const { busy, error, run } = useAction()

  function choose() {
    void run(async () => {
      const chosen = await shop.platform.files.pickFile()
      if (!chosen) return
      const picked = rewindable(chosen)
      try {
        setFile({ picked, header: await backupHeader(picked) })
      } catch (problem) {
        await chosen.release().catch(() => undefined)
        throw problem
      }
    })
  }

  function restore(event: FormEvent) {
    event.preventDefault()
    if (!file) return
    void run(async () => {
      try {
        const report = await restoreFromFile(shop, file.picked, password, null, (fraction, what) => setProgress(t(what === 'key' ? 'Checking the password… {percent}%' : 'Restoring… {percent}%', { percent: Math.round(fraction * 100) })))
        setDone({ rows: report.rows, shopName: report.header.shopName })
      } catch (problem) {
        // The file was used up by the try; it has to be chosen again.
        setProgress('')
        setPassword('')
        setFile(null)
        throw problem
      }
    })
  }

  if (done) {
    return (
      <main className="page narrow">
        <h1>{t('The backup is restored')}</h1>
        <p>{done.shopName ?? ''}</p>
        <p>{t('{count} records were brought back and checked.', { count: done.rows })}</p>
        <p>{t('Sign in with the same usernames and passwords as on the old phone.')}</p>
        <p className="warn">{t('Do not use the old phone for billing any more: both phones would make the same bill numbers.')}</p>
        <button className="primary" type="button" onClick={() => shop.platform.reload()}>{t('Continue')}</button>
      </main>
    )
  }
  if (file) {
    return (
      <main className="page narrow">
        <h1>{t('Restore this backup?')}</h1>
        <ul className="facts">
          <li>{file.header.shopName ?? file.picked.file.name}</li>
          <li>{t('Made on {when}', { when: shortTime(file.header.createdAt) })}</li>
          <li>{t('From the phone "{name}"', { name: file.header.device.name })}</li>
          <li>{t('{count} records', { count: file.header.totalRows })}</li>
        </ul>
        <form onSubmit={restore}>
          <label>{t('Backup password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {busy && <p role="status">{progress || t('Please wait…')}</p>}
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy}>{t('Restore')}</button>
          <button type="button" disabled={busy} onClick={() => { void file.picked.file.release().catch(() => undefined); setFile(null) }}>{t('Choose another file')}</button>
        </form>
      </main>
    )
  }
  return (
    <main className="page narrow">
      <h1>{t('Restore a backup')}</h1>
      <p>{t('Copy the newest backup file (it ends in .posbackup) onto this phone, from Google Drive, WhatsApp or a cable. Then choose it here.')}</p>
      <Problem text={error} />
      <button className="primary" type="button" disabled={busy} onClick={choose}>{busy ? t('Reading the file…') : t('Choose the backup file')}</button>
      <button type="button" onClick={onBack}>{t('Back')}</button>
    </main>
  )
}
