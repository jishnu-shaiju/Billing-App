import { useState, type FormEvent } from 'react'
import { STAFF_PERMISSIONS } from '@shop/core/staffPermissions'
import { isValidUpiId } from '@shop/core/upi'
import {
  backupPasswordError, devicePrefixError, dropPrintJob, getSettings, listBackupLog, pendingPrintJobs, previewBillNumber, saveSettings, searchActivity, setBackupPassword, SHOP_LOGO, USER_ROLES,
  type ShopSettings, type SignedInUser, type UserRole, type UserSummary,
} from '@shop/data'
import { can, isAdmin } from '../can'
import { backupState, makeBackup, sendBackup, shareExisting, thinBackups } from '../flows/backup'
import { printRegisterReport, printTest, retryPrintJob } from '../flows/print'
import { LanguageSwitch, useLang } from '../lang'
import { PhotoField } from '../photo'
import { setIncomingBill, type IncomingBill } from '../flows/incoming'
import { Alterations } from './Alterations'
import { Estimates } from './Estimates'
import { refreshReminders, remindersOn, setRemindersOn } from '../flows/reminders'
import { savedTextSize, savedTheme, setTextSize, setTheme, type TextSize, type Theme } from '../theme'
import type { PairedPrinter, PrinterStatus } from '../platform/types'
import { Group, NumberInput, Problem, Screen, shortTime, toNumber, useAction, useLoad } from '../ui'
import { fingerprintOn, setFingerprint } from './Lock'
import type { Session } from './Main'
import { AccountantFiles } from './AccountantFiles'
import { CashRegister } from './CashRegister'
import { Dues } from './Dues'
import { Employees } from './Employees'
import { Expenses } from './Expenses'
import { Labels } from './Labels'
import { Offers } from './Offers'
import { Purchases } from './Purchases'
import { Stock } from './Stock'
import { Suppliers } from './Suppliers'
import { Manual } from './Manual'
import { Reports } from './Reports'
import { SettingsMore } from './SettingsMore'
import { Returns } from './Returns'
import { RestoreStep } from './Setup'

type Page = 'menu' | 'alterations' | 'estimates' | 'offers' | 'settingsMore' | 'manual' | 'accountant' | 'employees' | 'stock' | 'dues' | 'cash' | 'expenses' | 'suppliers' | 'purchases' | 'reports' | 'returns' | 'labels' | 'settings' | 'backup' | 'printer' | 'staff' | 'me' | 'activity' | 'about' | 'restore'

export function More({ session, onSignOut, onLock, onUser }: { session: Session; onSignOut: () => void; onLock: () => void; onUser: (user: SignedInUser) => void }) {
  const { t, lang } = useLang()
  const { user, shop } = session
  const [page, setPage] = useState<Page>('menu')
  const back = () => setPage('menu')
  const [theme, setThemeNow] = useState<Theme>(savedTheme())
  const [textSize, setTextSizeNow] = useState<TextSize>(savedTextSize())
  const [reminders, setReminders] = useState(remindersOn())
  const [remindersNote, setRemindersNote] = useState('')
  async function toggleReminders(wanted: boolean) {
    const on = await setRemindersOn(shop, wanted)
    setReminders(on)
    setRemindersNote(wanted && !on ? t('Notifications are blocked for this app. Allow them in the phone’s settings, then switch this on again.') : '')
    if (on) await refreshReminders(shop, t, lang)
  }

  if (page === 'dues') return <Dues session={session} onBack={back} />
  if (page === 'stock') return <Stock session={session} onBack={back} />
  if (page === 'employees') return <Employees session={session} onBack={back} />
  if (page === 'accountant') return <AccountantFiles session={session} onBack={back} />
  if (page === 'settingsMore') return <SettingsMore session={session} onBack={back} />
  if (page === 'manual') return <Manual onBack={back} />
  if (page === 'offers') return <Offers session={session} onBack={back} />
  if (page === 'cash') return <CashDay session={session} onBack={back} />
  if (page === 'expenses') return <Expenses session={session} onBack={back} />
  if (page === 'suppliers') return <Suppliers session={session} onBack={back} />
  if (page === 'purchases') return <Purchases session={session} onBack={back} />
  if (page === 'reports') return <Reports session={session} onBack={back} />
  if (page === 'returns') return <Returns session={session} onBack={back} />
  if (page === 'labels') return <Labels session={session} onBack={back} />
  if (page === 'alterations') {
    return <Alterations session={session} onBack={back} onBill={(order) => {
      void getSettings(shop.ctx).then((settings) => {
        setIncomingBill({
          lines: [{ productId: null, name: `${t('Alteration')} ${order.number}: ${order.work}`.slice(0, 100), unit: null, listPrice: 0, unitPrice: order.charge, quantity: 1, discount: 0, gstRate: settings.defaultGstRate, stock: null }],
          customerId: order.customerId, customerName: order.customerId ? order.customerName : null, discount: 0, alterationId: order.id,
          from: t('Alteration order {number} is on the bill. Take the money as usual.', { number: order.number }),
        })
        setPage('menu')
        session.go('sale')
      })
    }} />
  }
  if (page === 'estimates') {
    return <Estimates session={session} onBack={back} onUse={(estimate) => {
      const cart = (estimate.payload ?? {}) as Partial<IncomingBill>
      setIncomingBill({
        lines: Array.isArray(cart.lines) ? cart.lines : [], customerId: cart.customerId ?? estimate.customerId ?? null, customerName: cart.customerName ?? estimate.customerName ?? null, discount: Number(cart.discount) || 0, estimateId: estimate.id,
        from: t('Estimate {number} is on the bill. Check the prices, then take the money.', { number: estimate.number }),
      })
      setPage('menu')
      session.go('sale')
    }} />
  }
  if (page === 'settings') return <Settings session={session} onBack={back} />
  if (page === 'backup') return <Backup session={session} onBack={back} onRestore={() => setPage('restore')} />
  if (page === 'restore') return <RestoreStep shop={shop} onBack={() => setPage('backup')} />
  if (page === 'printer') return <Printer session={session} onBack={back} />
  if (page === 'staff') return <Staff session={session} onBack={back} />
  if (page === 'me') return <Me session={session} onBack={back} onUser={onUser} />
  if (page === 'activity') return <Activity session={session} onBack={back} />
  if (page === 'about') {
    return (
      <Screen title={t('About')} onBack={back}>
        <p>{t('Shop Billing')} 0.1.0</p>
        <p className="hint">SQLite {shop.sqliteVersion} · {t('This phone')}: {shop.ctx.device.name} · {t('Bill letter')} {shop.ctx.device.billLetter}</p>
        <p className="hint">{t('Everything is kept on this phone. The app works without the internet.')}</p>
      </Screen>
    )
  }

  return (
    <Screen title={t('More')} action={<LanguageSwitch />}>
      <div className="card who">
        <i aria-hidden="true">{user.fullName.trim().charAt(0).toUpperCase()}</i>
        <div><strong>{user.fullName}</strong><small className="hint">{t(user.role)}</small></div>
        <button type="button" className="icon-btn" aria-label={t('Lock')} onClick={onLock}>🔒</button>
      </div>
      <h2>{t('Selling')}</h2>
      <div className="grid">
        <Item icon="🧾" name={t('Bills')} onClick={() => session.go('bills')} />
        <Item icon="↩️" name={t('Returns')} onClick={() => setPage('returns')} />
        <Item icon="🎁" name={t('Offers and gift vouchers')} onClick={() => setPage('offers')} />
        <Item icon="📝" name={t('Estimates')} onClick={() => setPage('estimates')} />
        <Item icon="🧵" name={t('Alteration orders')} onClick={() => setPage('alterations')} />
      </div>
      <h2>{t('Money')}</h2>
      <div className="grid money">
        <Item icon="💵" name={t('Cash register')} onClick={() => setPage('cash')} />
        <Item icon="🧮" name={t('Expenses')} onClick={() => setPage('expenses')} />
        {can(user, 'customers') && <Item icon="📒" name={t('Money to collect')} onClick={() => setPage('dues')} />}
        {can(user, 'reports') && <Item icon="📊" name={t('Reports')} onClick={() => setPage('reports')} />}
        {can(user, 'reports') && <Item icon="🗂️" name={t('Files for the accountant')} onClick={() => setPage('accountant')} />}
      </div>
      <h2>{t('Stock and buying')}</h2>
      <div className="grid stock">
        <Item icon="📦" name={t('Stock')} onClick={() => setPage('stock')} />
        {can(user, 'suppliers') && <Item icon="🛒" name={t('Purchases')} onClick={() => setPage('purchases')} />}
        {can(user, 'suppliers') && <Item icon="🚚" name={t('Suppliers')} onClick={() => setPage('suppliers')} />}
        {can(user, 'products') && <Item icon="🏷️" name={t('Labels')} onClick={() => setPage('labels')} />}
      </div>
      <h2>{t('People')}</h2>
      <div className="grid people">
        <Item icon="🧑‍🤝‍🧑" name={t('Employees')} onClick={() => setPage('employees')} />
        {isAdmin(user) && <Item icon="🔑" name={t('Staff')} onClick={() => setPage('staff')} />}
        <Item icon="🔢" name={t('My PIN and password')} onClick={() => setPage('me')} />
        {user.role !== 'Cashier' && <Item icon="📜" name={t('Activity log')} onClick={() => setPage('activity')} />}
      </div>
      <h2>{t('The shop')}</h2>
      <div className="grid shop">
        <Item icon="🖨️" name={t('Printer')} onClick={() => setPage('printer')} />
        {isAdmin(user) && <Item icon="💾" name={t('Backup')} onClick={() => setPage('backup')} />}
        {isAdmin(user) && <Item icon="⚙️" name={t('Settings')} onClick={() => setPage('settings')} />}
        {isAdmin(user) && <Item icon="🛠️" name={t('More settings')} onClick={() => setPage('settingsMore')} />}
        <Item icon="📖" name={t('User guide')} onClick={() => setPage('manual')} />
        <Item icon="ℹ️" name={t('About')} onClick={() => setPage('about')} />
      </div>
      <h2>{t('Display')}</h2>
      <div className="seg" role="group" aria-label={t('Display')}>
        {(['system', 'light', 'dark'] as const).map((choice) => (
          <button key={choice} type="button" className={theme === choice ? 'on' : ''} aria-pressed={theme === choice} onClick={() => { setTheme(choice); setThemeNow(choice) }}>{t(THEME_NAMES[choice])}</button>
        ))}
      </div>
      <div className="seg" role="group" aria-label={t('Size of the words')}>
        {(['normal', 'large', 'larger'] as const).map((choice) => (
          <button key={choice} type="button" className={textSize === choice ? 'on' : ''} aria-pressed={textSize === choice} onClick={() => { setTextSize(choice); setTextSizeNow(choice) }}>{t(SIZE_NAMES[choice])}</button>
        ))}
      </div>
      <h2>{t('Reminders')}</h2>
      <label className="check"><input type="checkbox" checked={reminders} onChange={(e) => void toggleReminders(e.target.checked)} /><span>{t('Remind me on this phone: backup, closing the day, follow-ups, stock that ran out')}</span></label>
      {remindersNote && <p className="warn">{remindersNote}</p>}
      <button type="button" className="quiet" onClick={onSignOut}>{t('Sign out')}</button>
    </Screen>
  )
}

const SIZE_NAMES: Record<TextSize, string> = { normal: 'Normal words', large: 'Big words', larger: 'Bigger words' }
const THEME_NAMES: Record<Theme, string> = { system: 'Phone setting', light: 'Light', dark: 'Dark' }

function Item({ icon, name, onClick }: { icon: string; name: string; onClick: () => void }) {
  return <button type="button" onClick={onClick}><i aria-hidden="true">{icon}</i>{name}</button>
}

function Settings({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [form, setForm] = useState<ShopSettings | null>(null)
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  const loaded = useLoad(async () => {
    const settings = await getSettings(shop.ctx)
    setForm(settings)
    return { next: await previewBillNumber(shop.ctx, 'invoice', settings.invoicePrefix) }
  }, [shop])
  const set = <K extends keyof ShopSettings>(key: K, value: ShopSettings[K]) => { setSaved(false); setForm((now) => (now ? { ...now, [key]: value } : now)) }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!form) return
    void run(async () => {
      if (!form.storeName.trim()) throw new Error('Enter the shop name.')
      const prefix = devicePrefixError(form.invoicePrefix)
      if (prefix) throw new Error(prefix)
      if (form.upiId.trim() && !isValidUpiId(form.upiId.trim())) throw new Error('This is not a UPI ID. It looks like name@bank.')
      await saveSettings(shop.ctx, actor, { ...form, storeName: form.storeName.trim(), upiId: form.upiId.trim(), gstNumber: form.gstNumber.trim().toUpperCase(), invoicePrefix: form.invoicePrefix.trim().toUpperCase() })
      setSaved(true)
    })
  }

  if (!form) return <Screen title={t('Settings')} onBack={onBack}><Problem text={loaded.error} /></Screen>
  const num = (key: keyof ShopSettings, label: string) => <NumberInput label={label} value={String(form[key])} onChange={(v) => set(key, toNumber(v) as never)} />

  return (
    <Screen title={t('Settings')} onBack={onBack}>
      <form onSubmit={submit}>
        <Group title={t('About the shop')}>
          <label>{t('Shop name')}<input value={form.storeName} onChange={(e) => set('storeName', e.target.value)} required /></label>
          <label>{t('Address')}<textarea value={form.address} onChange={(e) => set('address', e.target.value)} rows={2} /></label>
          <label>{t('Phone')}<input value={form.phone} onChange={(e) => set('phone', e.target.value)} inputMode="tel" /></label>
          <label>{t('GST number (leave empty if the shop has none)')}<input value={form.gstNumber} onChange={(e) => set('gstNumber', e.target.value)} autoCapitalize="characters" autoCorrect="off" /></label>
          <label>{t('UPI ID for the pay QR code')}<input value={form.upiId} onChange={(e) => set('upiId', e.target.value)} autoCapitalize="none" autoCorrect="off" placeholder="name@bank" /></label>
          <label>{t('Name shown in the UPI app')}<input value={form.upiName} onChange={(e) => set('upiName', e.target.value)} /></label>
          <PhotoField session={session} ownerKind="shop" ownerId={SHOP_LOGO} label={t('Shop logo')} longSide={384} mime="image/png" />
          <p className="hint">{t('The logo is printed at the top of receipts and shown on bills you send as a picture. A plain dark logo on a white background prints best. It is kept as soon as you choose it.')}</p>
        </Group>

        <Group title={t('Billing')}>
          <label>{t('Bill number prefix')}<input value={form.invoicePrefix} onChange={(e) => set('invoicePrefix', e.target.value)} maxLength={3} autoCapitalize="characters" autoCorrect="off" /></label>
          <p className="hint">{t('The next bill will be {number}.', { number: loaded.value?.next ?? '' })}</p>
          <label className="check"><input type="checkbox" checked={form.roundOff} onChange={(e) => set('roundOff', e.target.checked)} /><span>{t('Round every bill to the nearest rupee')}</span></label>
          <label className="check"><input type="checkbox" checked={form.sellWhenShort} onChange={(e) => set('sellWhenShort', e.target.checked)} /><span>{t('Allow a sale when the stock on record is not enough')}</span></label>
          <label className="check"><input type="checkbox" checked={form.sizeAndColour} onChange={(e) => set('sizeAndColour', e.target.checked)} /><span>{t('Products have a size and a colour (clothes, footwear)')}</span></label>
          <label>{t('GST % for a new product')}<select value={form.defaultGstRate} onChange={(e) => set('defaultGstRate', Number(e.target.value))}>{[0, 3, 5, 12, 18, 28].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></label>
          {num('lowStockDefault', t('Warn about low stock at or below'))}
          {num('discountApprovalPercent', t('A discount above this % needs a Manager (0 = never ask)'))}
        </Group>

        <Group title={t('Receipt')}>
          <label>{t('Paper width')}<select value={form.paperWidth} onChange={(e) => set('paperWidth', Number(e.target.value) as 58 | 80)}><option value={80}>80 mm</option><option value={58}>58 mm</option></select></label>
          <label>{t('Receipt language')}<select value={form.receiptLanguage} onChange={(e) => set('receiptLanguage', e.target.value as 'en' | 'both')}><option value="en">{t('English only')}</option><option value="both">{t('English and Malayalam')}</option></select></label>
          <label>{t('Product names on the receipt')}<select value={form.receiptProductNameMode} onChange={(e) => set('receiptProductNameMode', e.target.value as 'name' | 'name_ml')}><option value="name">{t('English name')}</option><option value="name_ml">{t('Malayalam name when there is one')}</option></select></label>
          {num('receiptCopies', t('Copies of each receipt'))}
          <label>{t('Line at the bottom of the receipt')}<input value={form.receiptFooter} onChange={(e) => set('receiptFooter', e.target.value)} /></label>
          <label className="check"><input type="checkbox" checked={form.receiptUpiQr} onChange={(e) => set('receiptUpiQr', e.target.checked)} /><span>{t('Print the UPI QR code on receipts with money still to pay')}</span></label>
          <label className="check"><input type="checkbox" checked={form.cashDrawer} onChange={(e) => set('cashDrawer', e.target.checked)} /><span>{t('Open the cash drawer after a cash sale (drawer plugged into the printer)')}</span></label>
        </Group>

        <Group title={t('This phone')}>
          {num('autoLockMinutes', t('Lock after this many minutes without a touch (0 = never)'))}
          {num('backupReminderDays', t('Remind when no backup has left the phone for this many days (0 = never)'))}
          <label>{t('Where new versions are looked for (GitHub owner/name; empty = never look)')}<input value={form.updateRepository} onChange={(e) => set('updateRepository', e.target.value)} autoCapitalize="none" autoCorrect="off" /></label>
        </Group>

        <Problem text={error} />
        {saved && <p role="status" className="paid">{t('Saved.')}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Screen>
  )
}

function Backup({ session, onBack, onRestore }: { session: Session; onBack: () => void; onRestore: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [turn, setTurn] = useState(0)
  const [progress, setProgress] = useState('')
  const [said, setSaid] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const { busy, error, setError, run } = useAction()
  const data = useLoad(async () => {
    const [state, files, log] = await Promise.all([backupState(shop), shop.platform.files.listBackups().then((all) => all.filter((file) => file.name.endsWith('.posbackup')), () => []), listBackupLog(shop.ctx, { limit: 15 })])
    return { state, files: [...files].sort((a, b) => b.modified - a.modified), log }
  }, [shop, turn])
  const showRows = (fraction: number) => setProgress(t('Writing the backup… {percent}%', { percent: Math.round(fraction * 100) }))
  const after = (text: string) => { setProgress(''); setSaid(text); setTurn((n) => n + 1) }

  function savePassword(event: FormEvent) {
    event.preventDefault()
    const wrong = backupPasswordError(password)
    if (wrong) return setError(t(wrong))
    if (password !== again) return setError(t('The two passwords are not the same.'))
    void run(async () => {
      await setBackupPassword(shop.ctx, password)
      setPassword('')
      setAgain('')
      after(t('The backup password is set. Write it down.'))
    })
  }

  const state = data.value?.state
  return (
    <Screen title={t('Backup')} onBack={onBack}>
      <Problem text={data.error} />
      {state && !state.hasPassword && (
        <form onSubmit={savePassword}>
          <p className="warn">{t('No backup password is set, so no backups are being made.')}</p>
          <label>{t('Backup password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required /></label>
          <label>{t('Type the password again')}<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></label>
          <p className="hint">{t('Write it down and keep it with the recovery code. Without it a backup cannot be opened by anyone.')}</p>
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Set the backup password')}</button>
        </form>
      )}
      {state && state.hasPassword && (
        <>
          <div className={`tile ${state.remind ? 'warn-tile' : ''}`}>
            <span>{t('Last backup made')}: {state.lastMadeAt ? shortTime(state.lastMadeAt) : t('never')}</span>
            <span>{t('Last backup sent off the phone')}: {state.lastSentAt ? shortTime(state.lastSentAt) : t('never')}</span>
          </div>
          <p className="hint">{t('A backup is made by itself once a day into Documents/ShopBackups. A backup that stays on the phone is lost with the phone: send one to Google Drive, WhatsApp or email every few days.')}</p>
          {busy && <p role="status">{progress || t('Please wait…')}</p>}
          {said && !busy && <p role="status" className="paid">{said}</p>}
          <Problem text={error} />
          <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => { const made = await sendBackup(shop, user.fullName, t('Shop backup'), showRows); after(t('{name} was handed to the share screen.', { name: made.name })) })}>{t('Send backup')}</button>
          <button type="button" disabled={busy} onClick={() => void run(async () => { const made = await makeBackup(shop, 'manual', user.fullName, showRows); await thinBackups(shop); after(t('{name} is saved in Documents/ShopBackups.', { name: made.name })) })}>{t('Make a backup now')}</button>
          <h2>{t('Backups on this phone')}</h2>
          <div className="list">
            {(data.value?.files ?? []).slice(0, 20).map((file) => (
              <div key={file.uri} className="row plain">
                <span><strong>{shortTime(new Date(file.modified).toISOString())}</strong><small>{file.name} · {(file.bytes / 1024).toFixed(0)} KB</small></span>
                <button type="button" disabled={busy} onClick={() => void run(async () => { await shareExisting(shop, file, user.fullName, t('Shop backup')); after(t('{name} was handed to the share screen.', { name: file.name })) })}>{t('Send')}</button>
              </div>
            ))}
            {data.value && data.value.files.length === 0 && <p className="hint">{t('None yet.')}</p>}
          </div>
        </>
      )}
      <h2>{t('Restore')}</h2>
      <p className="hint">{t('Restoring replaces everything on this phone with what is in the backup file. The data now on the phone is kept aside, not deleted.')}</p>
      <button type="button" disabled={busy} onClick={onRestore}>{t('Restore a backup')}</button>
      {(data.value?.log.length ?? 0) > 0 && (
        <>
          <h2>{t('History')}</h2>
          <div className="list">{data.value?.log.map((entry) => <div key={entry.id} className="row plain"><span><strong>{t(BACKUP_ACTIONS[entry.action] ?? entry.action)}</strong><small>{shortTime(entry.at)} · {entry.fileName ?? ''}{entry.error ? ` · ${t(entry.error)}` : ''}</small></span></div>)}</div>
        </>
      )}
    </Screen>
  )
}

const BACKUP_ACTIONS: Record<string, string> = { made: 'Backup made', sent: 'Handed to the share screen', restored: 'Restored', deleted: 'Old backup removed', failed: 'Backup failed' }

function Printer({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [turn, setTurn] = useState(0)
  const [said, setSaid] = useState('')
  const { busy, error, run } = useAction()
  const data = useLoad(async () => {
    const settings = await getSettings(shop.ctx)
    const status: PrinterStatus = await shop.platform.printer.status().catch(() => ({ supported: false, enabled: false, permission: 'denied' as const }))
    const paired: PairedPrinter[] = status.supported && status.enabled && status.permission === 'granted' ? await shop.platform.printer.paired().catch(() => []) : []
    return { settings, status, paired, jobs: await pendingPrintJobs(shop.ctx) }
  }, [shop, turn])
  const again = () => setTurn((n) => n + 1)
  const chosen = data.value?.settings.receiptPrinter ?? ''
  const mayChoose = user.role !== 'Cashier'

  return (
    <Screen title={t('Printer')} onBack={onBack}>
      <Problem text={data.error} />
      {data.value && !data.value.status.supported && <p className="warn">{t('This phone has no Bluetooth.')}</p>}
      {data.value && data.value.status.supported && !data.value.status.enabled && <p className="warn">{t('Bluetooth is switched off.')}</p>}
      {data.value && data.value.status.supported && data.value.status.permission !== 'granted' && (
        <>
          <p>{t('To print, the app must be allowed to use Bluetooth ("Nearby devices").')}</p>
          <button type="button" className="primary" onClick={() => void run(async () => { await shop.platform.printer.askPermission(); again() })}>{t('Allow Bluetooth')}</button>
        </>
      )}
      <h2>{t('Receipt printer')}</h2>
      <div className="list">
        {(data.value?.paired ?? []).map((printer) => (
          <button key={printer.address} type="button" disabled={!mayChoose} className={`row${printer.address === chosen ? ' on' : ''}`} onClick={() => void run(async () => { await saveSettings(shop.ctx, actor, { receiptPrinter: printer.address }); again() })}>
            <span><strong>{printer.name || printer.address}</strong><small>{printer.address}</small></span>
            <span>{printer.address === chosen ? '✓' : ''}</span>
          </button>
        ))}
        {data.value && data.value.paired.length === 0 && <p className="hint">{t('No paired printers. Switch the printer on, pair it in Android’s Bluetooth settings, then come back.')}</p>}
      </div>
      <button type="button" onClick={() => void shop.platform.printer.openSettings().catch(() => undefined)}>{t('Open Bluetooth settings')}</button>
      <button type="button" onClick={again}>{t('Look again')}</button>
      <button type="button" className="primary" disabled={busy || !chosen} onClick={() => void run(async () => { setSaid(''); await printTest(shop); setSaid(t('The test receipt was sent to the printer.')) })}>{busy ? t('Printing…') : t('Print a test receipt')}</button>
      {said && <p role="status" className="paid">{said}</p>}
      <Problem text={error} />
      {(data.value?.jobs.length ?? 0) > 0 && (
        <>
          <h2>{t('Waiting to print')}</h2>
          <div className="list">
            {data.value?.jobs.map((job) => (
              <div key={job.id} className="row plain">
                <span><strong>{job.title ?? t(job.kind)}</strong><small>{shortTime(job.createdAt)}{job.lastError ? ` · ${t(job.lastError)}` : ''}</small></span>
                <span className="pair">
                  <button type="button" disabled={busy} onClick={() => void run(async () => { try { await retryPrintJob(shop, job.id) } finally { again() } })}>{t('Print')}</button>
                  <button type="button" className="quiet" disabled={busy} onClick={() => void run(async () => { await dropPrintJob(shop.ctx, job.id); again() })}>{t('Drop')}</button>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </Screen>
  )
}

function Me({ session, onBack, onUser }: { session: Session; onBack: () => void; onUser: (user: SignedInUser) => void }) {
  const { t } = useLang()
  const { shop, user, actor } = session
  const [pin, setPin] = useState('')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [finger, setFinger] = useState(() => fingerprintOn(user.id))
  const [said, setSaid] = useState('')
  const { busy, error, setError, run } = useAction()
  const canFinger = useLoad(() => shop.platform.biometric.available().catch(() => false), [shop])

  function savePin(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await shop.users.setPin(actor, user.id, pin)
      setPin('')
      setSaid(t('Your PIN is set.'))
      onUser({ ...user, hasPin: true })
    })
  }

  function removePin() {
    void run(async () => {
      await shop.users.setPin(actor, user.id, null)
      setFingerprint(user.id, false)
      setFinger(false)
      setSaid(t('Your PIN is removed.'))
      onUser({ ...user, hasPin: false })
    })
  }

  function toggleFinger(on: boolean) {
    void run(async () => {
      // Turning it on is itself confirmed with the finger, so only its owner can.
      if (on && !(await shop.platform.biometric.confirm(t('Use fingerprint'), user.fullName, t('Cancel')))) return
      setFingerprint(user.id, on)
      setFinger(on)
    })
  }

  function changePassword(event: FormEvent) {
    event.preventDefault()
    if (next !== again) return setError(t('The two passwords are not the same.'))
    void run(async () => {
      await shop.users.changePassword(user.id, current, next)
      setCurrent(''); setNext(''); setAgain('')
      setSaid(t('Your password is changed.'))
      onUser({ ...user, mustChangePassword: false })
    })
  }

  return (
    <Screen title={t('My PIN and password')} onBack={onBack}>
      <p className="hint">{user.fullName} · {user.username} · {t(user.role)}</p>
      {said && <p role="status" className="paid">{said}</p>}
      <Problem text={error} />
      <h2>{t('PIN')}</h2>
      <p className="hint">{t('A PIN of 4 to 6 digits unlocks the phone quickly and lets you take over from someone else without signing in again.')}</p>
      <form onSubmit={savePin}>
        <label>{user.hasPin ? t('New PIN') : t('PIN')}<input type="password" inputMode="numeric" pattern="[0-9]{4,6}" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} required /></label>
        <button className="primary" type="submit" disabled={busy}>{t('Set the PIN')}</button>
        {user.hasPin && <button type="button" disabled={busy} onClick={removePin}>{t('Remove my PIN')}</button>}
      </form>
      {canFinger.value && (
        <label className="check"><input type="checkbox" checked={finger} disabled={busy} onChange={(e) => toggleFinger(e.target.checked)} /><span>{t('Unlock with my fingerprint on this phone')}</span></label>
      )}
      <h2>{t('Password')}</h2>
      <form onSubmit={changePassword}>
        <label>{t('Password now')}<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></label>
        <label>{t('New password')}<input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required /></label>
        <label>{t('Type the password again')}<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></label>
        <button type="submit" disabled={busy}>{t('Change password')}</button>
      </form>
    </Screen>
  )
}

function Staff({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [turn, setTurn] = useState(0)
  const [open, setOpen] = useState<UserSummary | 'new' | null>(null)
  const list = useLoad(() => shop.users.listUsers(), [shop, turn, open])

  if (open) return <StaffEdit session={session} person={open === 'new' ? null : open} onClose={() => { setOpen(null); setTurn((n) => n + 1) }} />

  return (
    <Screen title={t('Staff')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setOpen('new')}>{t('Add')}</button>}>
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((person) => (
          <button key={person.id} type="button" className={`row${person.active ? '' : ' off'}`} onClick={() => setOpen(person)}>
            <span><strong>{person.fullName}{person.id === user.id ? ` (${t('you')})` : ''}</strong><small>{person.username} · {t(person.role)}{person.active ? '' : ` · ${t('cannot sign in')}`}</small></span><span>›</span>
          </button>
        ))}
      </div>
      <p className="hint">{t('Signed in as {name}', { name: actor.name })}</p>
    </Screen>
  )
}

function StaffEdit({ session, person, onClose }: { session: Session; person: UserSummary | null; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<UserRole>(person?.role ?? 'Cashier')
  const [permissions, setPermissions] = useState<string[]>(person?.permissions ?? [])
  const [said, setSaid] = useState('')
  const { busy, error, run } = useAction()
  const extras = STAFF_PERMISSIONS.filter((p) => p.key !== 'delivery')

  function create(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const id = await shop.users.createUser(actor, { username, fullName, password, role })
      if (role === 'Cashier' && permissions.length > 0) await shop.users.setPermissions(actor, id, permissions)
      onClose()
    })
  }

  function save(event: FormEvent) {
    event.preventDefault()
    if (!person) return
    void run(async () => {
      if (role !== person.role) await shop.users.setRole(actor, person.id, role)
      await shop.users.setPermissions(actor, person.id, role === 'Cashier' ? permissions : [])
      if (password) await shop.users.resetPassword(actor, person.id, password)
      setPassword('')
      setSaid(t('Saved.'))
    })
  }

  const permissionBoxes = role === 'Cashier' && (
    <fieldset>
      <legend>{t('Also allowed')}</legend>
      {extras.map((p) => (
        <label key={p.key} className="check"><input type="checkbox" checked={permissions.includes(p.key)} onChange={(e) => setPermissions(e.target.checked ? [...permissions, p.key] : permissions.filter((k) => k !== p.key))} /><span>{t(p.label)}</span></label>
      ))}
    </fieldset>
  )
  const roleSelect = <label>{t('Role')}<select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>{USER_ROLES.map((r) => <option key={r} value={r}>{t(r)}</option>)}</select></label>

  if (!person) {
    return (
      <Screen title={t('New staff member')} onBack={onClose}>
        <form onSubmit={create}>
          <Group title={t('Name and login')}>
            <label>{t('Name')}<input value={fullName} onChange={(e) => setFullName(e.target.value)} required /></label>
            <label>{t('Username')}<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
            <label>{t('First password')}<input value={password} onChange={(e) => setPassword(e.target.value)} autoCapitalize="none" autoCorrect="off" required /></label>
            <p className="hint">{t('They will be asked to choose their own password when they first sign in.')}</p>
          </Group>
          <Group title={t('What they may do')}>
            {roleSelect}
            {permissionBoxes}
          </Group>
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
        </form>
      </Screen>
    )
  }
  return (
    <Screen title={person.fullName} onBack={onClose}>
      <p className="hint">{person.username}{person.lastLoginAt ? ` · ${t('last signed in {when}', { when: shortTime(person.lastLoginAt) })}` : ''}</p>
      <form onSubmit={save}>
        {roleSelect}
        {permissionBoxes}
        <label>{t('Set a new password for them (leave empty to keep it)')}<input value={password} onChange={(e) => setPassword(e.target.value)} autoCapitalize="none" autoCorrect="off" /></label>
        <Problem text={error} />
        {said && <p role="status" className="paid">{said}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
        {person.id !== user.id && (
          <button type="button" className={person.active ? 'danger' : ''} disabled={busy} onClick={() => void run(async () => { await shop.users.setActive(actor, person.id, !person.active); onClose() })}>
            {person.active ? t('Stop this person signing in') : t('Let this person sign in again')}
          </button>
        )}
      </form>
    </Screen>
  )
}

function Activity({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const [importantOnly, setImportantOnly] = useState(true)
  const list = useLoad(() => searchActivity(session.shop.ctx, { importantOnly, limit: 200 }), [session.shop, importantOnly])
  return (
    <Screen title={t('Activity log')} onBack={onBack}>
      <label className="check"><input type="checkbox" checked={importantOnly} onChange={(e) => setImportantOnly(e.target.checked)} /><span>{t('Important only')}</span></label>
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((entry) => (
          <div key={entry.id} className="row plain"><span><strong>{entry.action}</strong><small>{shortTime(entry.at)} · {entry.userName ?? ''}</small><small className="details">{entry.details ? JSON.stringify(entry.details).slice(0, 240) : ''}</small></span></div>
        ))}
      </div>
    </Screen>
  )
}

/** The cash register with its day report sent to the receipt printer. */
function CashDay({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null)
  return (
    <>
      {said && <p role="status" className={said.bad ? 'error' : 'hint'}>{said.text}</p>}
      <CashRegister
        session={session}
        onBack={onBack}
        onPrint={(summary) => {
          setSaid({ text: t('Printing…'), bad: false })
          void printRegisterReport(session.shop, summary, session.user.role === 'Cashier').then(
            () => setSaid({ text: t('The day report was sent to the printer.'), bad: false }),
            (problem) => setSaid({ text: t(problem instanceof Error ? problem.message : String(problem)), bad: true }),
          )
        }}
      />
    </>
  )
}
