import { useState } from 'react'
import { shopHealth, type ShopHealth } from '@shop/data'
import { printTest } from '../../flows/print'
import { useLang } from '../../lang'
import type { PairedPrinter, PrinterStatus } from '../../platform/types'
import { Problem, Screen, shortTime, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'

export type HealthStatus = 'ok' | 'warn' | 'bad' | 'info'
export interface HealthLine { id: string; status: HealthStatus; title: string; detail: string; vars?: Record<string, string | number>; fix?: string }

export interface PrinterFacts { status: PrinterStatus; paired: PairedPrinter[] }

const SIGN: Record<HealthStatus, string> = { ok: '✓', warn: '!', bad: '✕', info: '·' }

function printerLine(id: string, title: string, address: string, facts: PrinterFacts, place: string): HealthLine {
  if (!address) return { id, status: 'warn', title, detail: 'No printer is chosen.', fix: place }
  if (!facts.status.supported) return { id, status: 'bad', title, detail: 'This phone has no Bluetooth.' }
  if (!facts.status.enabled) return { id, status: 'warn', title, detail: 'Bluetooth is switched off.', fix: 'Switch Bluetooth on to print.' }
  if (facts.status.permission !== 'granted') return { id, status: 'warn', title, detail: 'The app is not allowed to use Bluetooth.', fix: place }
  const printer = facts.paired.find((p) => p.address === address)
  if (!printer) return { id, status: 'bad', title, detail: 'The chosen printer is no longer paired with this phone.', fix: place }
  return { id, status: 'ok', title, detail: '{name} is paired with this phone. A test print shows whether it is switched on and has paper.', vars: { name: printer.name || printer.address } }
}

/** The health check as lines a shopkeeper can read. The sentences are English keys; the screen translates them. */
export function healthLines(health: ShopHealth, printers: PrinterFacts): HealthLine[] {
  const lines: HealthLine[] = []
  const help = 'Stop billing, send a backup off the phone and ask for help.'
  if (health.fileOk === false) lines.push({ id: 'data', status: 'bad', title: 'Shop data', detail: 'The data file did not pass its check.', fix: help })
  else if (health.totalsWrong > 0) lines.push({ id: 'data', status: 'bad', title: 'Shop data', detail: '{count} stock or balance totals do not match their entries.', vars: { count: health.totalsWrong }, fix: help })
  else lines.push({ id: 'data', status: 'ok', title: 'Shop data', detail: health.fileOk === null ? 'Stock and balances match their entries. The file itself could not be checked on this phone.' : 'The data file passed its check. Stock and balances match their entries.' })

  const when = (stamp: string | null) => (stamp ? shortTime(stamp) : '')
  if (!health.backupPasswordSet) lines.push({ id: 'backup', status: 'bad', title: 'Backup on this phone', detail: 'No backup password is set, so no backups are being made.', fix: 'Set it in More › Backup.' })
  else if (health.lastBackupError !== null) lines.push({ id: 'backup', status: 'bad', title: 'Backup on this phone', detail: 'The last backup failed: {error}', vars: { error: health.lastBackupError }, fix: 'Open More › Backup and choose "Make a backup now".' })
  else if (!health.lastBackupAt) lines.push({ id: 'backup', status: 'warn', title: 'Backup on this phone', detail: 'No backup has been made yet.', fix: 'Open More › Backup and choose "Make a backup now".' })
  else lines.push({ id: 'backup', status: 'ok', title: 'Backup on this phone', detail: 'The newest backup was made on {when}.', vars: { when: when(health.lastBackupAt) } })

  if (!health.lastSentOffPhoneAt) lines.push({ id: 'sent', status: 'bad', title: 'Backup that left the phone', detail: 'No backup has ever left this phone. If the phone is lost, the shop’s data is lost.', fix: 'Open More › Backup and choose "Send backup".' })
  else if (health.backupOverdue) lines.push({ id: 'sent', status: 'warn', title: 'Backup that left the phone', detail: 'The last backup left this phone {days} days ago.', vars: { days: health.daysSinceSent ?? 0 }, fix: 'Open More › Backup and choose "Send backup".' })
  else lines.push({ id: 'sent', status: 'ok', title: 'Backup that left the phone', detail: 'The last backup left this phone on {when}.', vars: { when: when(health.lastSentOffPhoneAt) } })

  lines.push(printerLine('printer', 'Receipt printer', health.receiptPrinter, printers, 'Choose it in More › Printer.'))
  if (health.printsWaiting > 0) lines.push({ id: 'prints', status: 'warn', title: 'Waiting to print', detail: '{count} receipts are waiting to print. Open More › Printer.', vars: { count: health.printsWaiting } })
  // A shop that prints no labels has no label printer, and that is fine.
  if (health.labelPrinter) lines.push(printerLine('labelPrinter', 'Label printer', health.labelPrinter, printers, 'Choose it in More › Labels.'))

  if (!health.registerOpenedAt) lines.push({ id: 'register', status: 'info', title: 'Cash register day', detail: 'No day is open.' })
  else if (health.registerTooLong) lines.push({ id: 'register', status: 'warn', title: 'Cash register day', detail: 'The day opened on {when} is still open.', vars: { when: when(health.registerOpenedAt) }, fix: 'Close it in More › Cash register.' })
  else lines.push({ id: 'register', status: 'ok', title: 'Cash register day', detail: 'The day is open since {when}.', vars: { when: when(health.registerOpenedAt) } })

  if (health.missingDetails.includes('storeName')) lines.push({ id: 'shop', status: 'warn', title: 'Shop details', detail: 'The shop name is not filled in. It is printed on every bill.', fix: 'Fill it in under More › Settings.' })
  else if (health.gstNumberWrong) lines.push({ id: 'shop', status: 'warn', title: 'Shop details', detail: 'The shop’s GST number looks wrong.', fix: 'Check it against the GST certificate and correct it in More › Settings.' })
  else if (health.missingDetails.length > 0) lines.push({ id: 'shop', status: 'warn', title: 'Shop details', detail: 'The address or the phone number is not filled in. They are printed on every bill.', fix: 'Fill it in under More › Settings.' })
  else lines.push({ id: 'shop', status: 'ok', title: 'Shop details', detail: health.gstNumber ? 'The shop name, address, phone and GST number are filled in.' : 'The shop name, address and phone are filled in. No GST number is set, so bills are printed without one.' })
  return lines
}

export function HealthCheck({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [said, setSaid] = useState('')
  const { busy, error, run } = useAction()
  const data = useLoad(async () => {
    const health = await shopHealth(shop.ctx)
    const status: PrinterStatus = await shop.platform.printer.status().catch(() => ({ supported: false, enabled: false, permission: 'denied' as const }))
    const paired: PairedPrinter[] = status.supported && status.enabled && status.permission === 'granted' ? await shop.platform.printer.paired().catch(() => []) : []
    return { health, lines: healthLines(health, { status, paired }) }
  }, [shop])
  const lines = data.value?.lines ?? []
  const worst = lines.some((l) => l.status === 'bad') ? 'bad' : lines.some((l) => l.status === 'warn') ? 'warn' : 'ok'

  return (
    <Screen title={t('Health check')} onBack={onBack}>
      <Problem text={data.error} />
      {data.value && (
        <p role="status" className={worst === 'ok' ? 'paid' : 'warn'}>
          {worst === 'ok' ? t('Everything looks fine.') : worst === 'warn' ? t('Some things need a look.') : t('Something needs to be put right now.')}
        </p>
      )}
      <div className="list">
        {lines.map((line) => (
          <div key={line.id} className="row plain" data-status={line.status}>
            <span>
              <strong>{SIGN[line.status]} {t(line.title)}</strong>
              <small>{t(line.detail, line.vars)}</small>
              {line.fix && <small className={line.status === 'bad' ? 'owes' : ''}>{t(line.fix)}</small>}
            </span>
          </div>
        ))}
      </div>
      {data.value && <p className="hint">{t('Checked at {when}.', { when: shortTime(data.value.health.at, false) })}</p>}
      <button type="button" onClick={() => { setSaid(''); data.reload() }}>{t('Check again')}</button>
      <button type="button" disabled={busy || !data.value?.health.receiptPrinter} onClick={() => void run(async () => { setSaid(''); await printTest(shop); setSaid(t('The test receipt was sent to the printer.')) })}>{busy ? t('Printing…') : t('Print a test receipt')}</button>
      {said && <p role="status" className="paid">{said}</p>}
      <Problem text={error} />
    </Screen>
  )
}
