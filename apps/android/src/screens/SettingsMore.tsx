import { useState, type FormEvent, type ReactNode } from 'react'
import { parseScaleBarcode } from '@shop/core/scaleBarcode'
import { getSettings, saveCheckedSettings, setupList, type SetupItemId, type ShopSettings } from '@shop/data'
import { isAdmin } from '../can'
import { useLang } from '../lang'
import { NumberInput, Problem, Screen, toNumber, useAction, useLoad } from '../ui'
import type { Session, Tab } from './Main'
import { Manual } from './Manual'
import { HealthCheck } from './settings/Health'
import { SettingsHistory } from './settings/History'
import { SettingsFilePage } from './settings/SettingsFile'
import { StartAgain } from './settings/StartAgain'
import { findSettings, SETTING_LABELS, type SettingsPage } from './settings/words'

type Page = 'menu' | SettingsPage

/**
 * The rest of the settings: the ones the first Settings form has no room
 * for, their history, the settings file, the health check, the set-up list
 * for a new shop, and starting again.
 */
export function SettingsMore({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const [page, setPage] = useState<Page>('menu')
  const [query, setQuery] = useState('')
  const back = () => setPage('menu')

  if (!isAdmin(session.user)) return <Screen title={t('More settings')} onBack={onBack}><p className="warn">{t('Only the Admin can change settings.')}</p></Screen>

  if (page === 'setup') return <SetupList session={session} onBack={back} />
  if (page === 'limits') return <Limits session={session} onBack={back} />
  if (page === 'loyalty') return <Loyalty session={session} onBack={back} />
  if (page === 'receipt') return <ReceiptExtras session={session} onBack={back} />
  if (page === 'scale') return <Scale session={session} onBack={back} />
  if (page === 'history') return <SettingsHistory session={session} onBack={back} />
  if (page === 'file') return <SettingsFilePage session={session} onBack={back} />
  if (page === 'health') return <HealthCheck session={session} onBack={back} />
  if (page === 'again') return <StartAgain session={session} onBack={back} />
  if (page === 'guide') return <Manual onBack={back} />

  const found = findSettings(query)
  const row = (to: SettingsPage, title: string, about: string) => (
    <button type="button" className="row" onClick={() => setPage(to)}><span><strong>{title}</strong><small>{about}</small></span><span>›</span></button>
  )

  return (
    <Screen title={t('More settings')} onBack={onBack}>
      <label className="find">{t('Find a setting')}
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Type a word, e.g. printer')} autoCorrect="off" />
      </label>
      {query.trim() !== '' && (
        <div className="list" aria-label={t('Settings found')}>
          {found.map((entry) => (entry.page ? (
            <button key={entry.label} type="button" className="row" onClick={() => { setQuery(''); setPage(entry.page as SettingsPage) }}><span><strong>{t(entry.label)}</strong></span><span>›</span></button>
          ) : (
            <div key={entry.label} className="row plain"><span><strong>{t(entry.label)}</strong><small>{t('It is in {place}.', { place: t(entry.where ?? '') })}</small></span></div>
          )))}
          {found.length === 0 && <p className="hint">{t('Nothing found.')}</p>}
        </div>
      )}
      {query.trim() === '' && (
        <div className="list menu">
          {row('setup', t('Set-up list'), t('What a new shop still has to do'))}
          {row('health', t('Health check'), t('Data, backups, printers, the register day'))}
          {row('limits', t('Limits and the register'), t('Approval amounts, drawer limit, close-day reminder'))}
          {row('loyalty', t('Loyalty and expiry'), t('Points, and how early to warn about expiry'))}
          {row('receipt', t('Receipt extras'), t('Coming offers on the receipt'))}
          {row('scale', t('Scale barcodes'), t('Labels printed by the weighing scale'))}
          {row('history', t('Settings history'), t('Who changed what, and put it back'))}
          {row('file', t('Settings file'), t('Send the settings, or load them from another phone'))}
          {row('guide', t('User guide'), t('How to do each job in the app'))}
          {row('again', t('Starting again'), t('Clear the trial data, or reset the app'))}
        </div>
      )}
    </Screen>
  )
}

/** One page of settings: loads them, keeps what is typed, and saves only this page's settings after checking them. */
function useSettingsPage(session: Session, keys: Array<keyof ShopSettings>) {
  const { shop, actor } = session
  const [form, setForm] = useState<ShopSettings | null>(null)
  const [saved, setSaved] = useState(false)
  const action = useAction()
  const loaded = useLoad(async () => { setForm(await getSettings(shop.ctx)); return true }, [shop])
  const set = <K extends keyof ShopSettings>(key: K, value: ShopSettings[K]) => { setSaved(false); setForm((now) => (now ? { ...now, [key]: value } : now)) }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!form) return
    void action.run(async () => {
      await saveCheckedSettings(shop.ctx, actor, Object.fromEntries(keys.map((key) => [key, form[key]])) as Partial<ShopSettings>)
      setSaved(true)
    })
  }
  return { form, set, submit, saved, busy: action.busy, error: action.error || loaded.error }
}

function SettingsPageFrame({ title, onBack, page, children }: { title: string; onBack: () => void; page: ReturnType<typeof useSettingsPage>; children: ReactNode }) {
  const { t } = useLang()
  if (!page.form) return <Screen title={title} onBack={onBack}><Problem text={page.error} /></Screen>
  return (
    <Screen title={title} onBack={onBack}>
      <form onSubmit={page.submit}>
        {children}
        <Problem text={page.error} />
        {page.saved && <p role="status" className="paid">{t('Saved.')}</p>}
        <button className="primary" type="submit" disabled={page.busy}>{page.busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Screen>
  )
}

function Limits({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const page = useSettingsPage(session, ['voidApprovalAmount', 'cashDifferenceLimit', 'drawerCashLimit', 'closeReminderTime'])
  const { form, set } = page
  return (
    <SettingsPageFrame title={t('Limits and the register')} onBack={onBack} page={page}>
      {form && (
        <>
          <NumberInput label={t(SETTING_LABELS.voidApprovalAmount)} value={String(form.voidApprovalAmount)} onChange={(v) => set('voidApprovalAmount', toNumber(v))} />
          <NumberInput label={t(SETTING_LABELS.cashDifferenceLimit)} value={String(form.cashDifferenceLimit)} onChange={(v) => set('cashDifferenceLimit', toNumber(v))} />
          <NumberInput label={t(SETTING_LABELS.drawerCashLimit)} value={String(form.drawerCashLimit)} onChange={(v) => set('drawerCashLimit', toNumber(v))} />
          <label>{t(SETTING_LABELS.closeReminderTime)}<input type="time" value={form.closeReminderTime} onChange={(e) => set('closeReminderTime', e.target.value)} /></label>
          <p className="hint">{t('Leave the time empty for no reminder. A day left open from an earlier date is always reminded.')}</p>
        </>
      )}
    </SettingsPageFrame>
  )
}

function Loyalty({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const page = useSettingsPage(session, ['loyaltyEnabled', 'loyaltyEarnPer100', 'loyaltyPointValue', 'loyaltyMinRedeem', 'expiryAlertDays'])
  const { form, set } = page
  return (
    <SettingsPageFrame title={t('Loyalty and expiry')} onBack={onBack} page={page}>
      {form && (
        <>
          <h2>{t('Loyalty points')}</h2>
          <label className="check"><input type="checkbox" checked={form.loyaltyEnabled} onChange={(e) => set('loyaltyEnabled', e.target.checked)} /><span>{t(SETTING_LABELS.loyaltyEnabled)}</span></label>
          <NumberInput label={t(SETTING_LABELS.loyaltyEarnPer100)} value={String(form.loyaltyEarnPer100)} onChange={(v) => set('loyaltyEarnPer100', toNumber(v))} />
          <NumberInput label={t(SETTING_LABELS.loyaltyPointValue)} value={String(form.loyaltyPointValue)} onChange={(v) => set('loyaltyPointValue', toNumber(v))} />
          <NumberInput label={t(SETTING_LABELS.loyaltyMinRedeem)} value={String(form.loyaltyMinRedeem)} onChange={(v) => set('loyaltyMinRedeem', toNumber(v))} />
          <h2>{t('Expiry')}</h2>
          <NumberInput label={t(SETTING_LABELS.expiryAlertDays)} value={String(form.expiryAlertDays)} onChange={(v) => set('expiryAlertDays', toNumber(v))} />
        </>
      )}
    </SettingsPageFrame>
  )
}

function ReceiptExtras({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const page = useSettingsPage(session, ['receiptComingOffers'])
  const { form, set } = page
  return (
    <SettingsPageFrame title={t('Receipt extras')} onBack={onBack} page={page}>
      {form && (
        <>
          <label className="check"><input type="checkbox" checked={form.receiptComingOffers} onChange={(e) => set('receiptComingOffers', e.target.checked)} /><span>{t(SETTING_LABELS.receiptComingOffers)}</span></label>
          <p className="hint">{t('Paper width, language, copies, the bottom line and the UPI QR code are in More › Settings. The printer is chosen in More › Printer.')}</p>
        </>
      )}
    </SettingsPageFrame>
  )
}

function Scale({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const page = useSettingsPage(session, ['scaleBarcode', 'scalePrefix', 'scaleCodeLength', 'scaleValueKind'])
  const { form, set } = page
  const [label, setLabel] = useState('')
  const [tried, setTried] = useState<{ text: string; bad: boolean } | null>(null)

  function tryLabel() {
    if (!form) return
    try {
      // Tried with what is on the screen now, saved or not, and as if scale barcodes were on.
      const read = parseScaleBarcode(label, { enabled: true, prefix: form.scalePrefix, codeLength: form.scaleCodeLength, valueKind: form.scaleValueKind })
      if (!read) setTried({ text: t('This is not a scale label for this set-up: it must have 13 digits and start with {prefix}.', { prefix: form.scalePrefix }), bad: true })
      else if (read.weightKg !== undefined) setTried({ text: t('Item code {code}, weight {weight} Kg.', { code: read.itemCode, weight: read.weightKg.toFixed(3) }), bad: false })
      else setTried({ text: t('Item code {code}, price ₹{price}.', { code: read.itemCode, price: (read.price ?? 0).toFixed(2) }), bad: false })
    } catch (problem) {
      setTried({ text: t(problem instanceof Error ? problem.message : String(problem)), bad: true })
    }
  }

  return (
    <SettingsPageFrame title={t('Scale barcodes')} onBack={onBack} page={page}>
      {form && (
        <>
          <p className="hint">{t('A label scale prints a 13-digit barcode: first digits, the item code, then the weight or the price. The item code must be the product’s code in Products.')}</p>
          <label className="check"><input type="checkbox" checked={form.scaleBarcode} onChange={(e) => set('scaleBarcode', e.target.checked)} /><span>{t(SETTING_LABELS.scaleBarcode)}</span></label>
          <label>{t(SETTING_LABELS.scalePrefix)}<input inputMode="numeric" maxLength={2} value={form.scalePrefix} onChange={(e) => set('scalePrefix', e.target.value.replace(/\D/g, ''))} /></label>
          <label>{t(SETTING_LABELS.scaleCodeLength)}<select value={form.scaleCodeLength} onChange={(e) => set('scaleCodeLength', Number(e.target.value))}>{[4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
          <label>{t(SETTING_LABELS.scaleValueKind)}<select value={form.scaleValueKind} onChange={(e) => set('scaleValueKind', e.target.value as 'weight' | 'price')}><option value="weight">{t('Weight')}</option><option value="price">{t('Price')}</option></select></label>
          <h2>{t('Try a label')}</h2>
          <label>{t('The 13 digits under the barcode')}<input inputMode="numeric" maxLength={13} value={label} onChange={(e) => { setLabel(e.target.value.replace(/\D/g, '')); setTried(null) }} /></label>
          <button type="button" disabled={label.length === 0} onClick={tryLabel}>{t('Try a label')}</button>
          {tried && <p role="status" className={tried.bad ? 'warn' : 'paid'}>{tried.text}</p>}
        </>
      )}
    </SettingsPageFrame>
  )
}

const SETUP_WORDS: Record<SetupItemId, { title: string; where: string; tab?: Tab }> = {
  shopName: { title: 'Shop name', where: 'More › Settings' },
  gstNumber: { title: 'GST number', where: 'More › Settings' },
  upiId: { title: 'UPI ID for the pay QR code', where: 'More › Settings' },
  printer: { title: 'Choose the receipt printer', where: 'More › Printer' },
  firstProduct: { title: 'Add the first product', where: 'Products', tab: 'products' },
  backupPassword: { title: 'Set the backup password', where: 'More › Backup' },
  backupSent: { title: 'Send the first backup off the phone', where: 'More › Backup' },
  secondLogin: { title: 'Make a login for someone else', where: 'More › Staff' },
}

/** What a new shop still has to do before it is ready. */
function SetupList({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const list = useLoad(() => setupList(session.shop.ctx), [session.shop])
  return (
    <Screen title={t('Set-up list')} onBack={onBack}>
      <Problem text={list.error} />
      {list.value && (
        <p role="status" className={list.value.complete ? 'paid' : 'hint'}>
          {list.value.complete ? t('The shop is set up.') : t('{done} of {total} done.', { done: list.value.done, total: list.value.total })}
        </p>
      )}
      <div className="list">
        {(list.value?.items ?? []).map((item) => {
          const words = SETUP_WORDS[item.id]
          const tab = words.tab
          const text = (
            <span>
              <strong>{item.done ? '✓' : '○'} {t(words.title)}{item.optional ? ` (${t('if the shop needs it')})` : ''}</strong>
              <small>{item.done ? t('Done') : t('It is in {place}.', { place: t(words.where) })}</small>
            </span>
          )
          return !item.done && tab
            ? <button key={item.id} type="button" className="row" onClick={() => session.go(tab)}>{text}<span>›</span></button>
            : <div key={item.id} className="row plain">{text}</div>
        })}
      </div>
    </Screen>
  )
}
