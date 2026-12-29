import { t } from './i18n'

/*
 * The health check: what the main computer knows about itself and the things
 * connected to it, turned into a short list a shop owner can read. The facts
 * are gathered in the main process; the wording is here so it can be tested.
 */

export type HealthStatus = 'ok' | 'warn' | 'bad' | 'info'

export interface HealthLink { name: string; lastSeenAt: string | null; connected: boolean; active: boolean }

export interface HealthFacts {
  /** When the facts were gathered, ISO. */
  at: string
  appVersion: string
  database: { ok: boolean; problem: string; sizeBytes: number; schemaVersion: number; expectedSchema: number }
  /** Free space on the disk the data is on; null when it could not be read. */
  freeBytes: number | null
  backup: {
    lastLocalAt: string | null
    lastAutomaticError: string | null
    lastOffsiteAt: string | null
    reminderDays: number
    secondFolder: string | null
    secondReachable: boolean | null
    secondLastOk: boolean | null
  }
  printer: {
    setting: string
    /** 'none' = not set; 'installed' / 'missing' = looked up among this computer's printers; 'unchecked' = a network or device printer that is not probed. */
    state: 'none' | 'installed' | 'missing' | 'unchecked' | 'unknown'
    installed: string[]
  }
  scale: { barcodes: boolean; serialPorts: number }
  /** 'main' = this is the main computer; 'counter' = a billing counter that works through the main one. */
  mode: 'main' | 'counter'
  counters: { enabled: boolean; running: boolean; port: number; error: string | null; list: HealthLink[] }
  phones: { enabled: boolean; running: boolean; port: number; error: string | null; list: HealthLink[]; appFile: string | null }
  cashDay: { open: boolean; openedAt: string | null }
  shop: { name: string; gstin: string; gstinProblem: string | null }
}

export interface HealthItem {
  id: string
  status: HealthStatus
  title: string
  detail: string
  /** What to do about it, when something should be done. */
  fix?: string
}

const DAY_MS = 86_400_000
const GB = 1024 ** 3

/** "3.2 GB", "540 MB". */
export function sizeText(bytes: number): string {
  if (!(bytes >= 0)) return ''
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.max(Math.round(bytes / 1024), 1)} KB`
}

/** "today", "yesterday", "5 days ago", or "never". */
export function agoText(iso: string | null, now: Date): string {
  if (!iso) return t('never')
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return t('never')
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()) / DAY_MS)
  if (days <= 0) return t('today')
  if (days === 1) return t('yesterday')
  return t('{days} days ago', { days })
}

const daysSince = (iso: string | null, now: Date): number | null => {
  if (!iso) return null
  const then = Date.parse(iso)
  return Number.isNaN(then) ? null : (now.getTime() - then) / DAY_MS
}

function linkItem(id: string, facts: HealthFacts['counters'], offTitle: string, offDetail: string, title: string, noneDetail: string, now: Date): HealthItem {
  if (!facts.enabled) return { id, status: 'info', title: offTitle, detail: offDetail }
  if (!facts.running) {
    return { id, status: 'bad', title, detail: facts.error ? t('The link is switched on but not working: {error}', { error: facts.error }) : t('The link is switched on but not running.'), fix: t('Switch it off and on again in Settings, or restart the app. Another program may be using port {port}.', { port: facts.port }) }
  }
  const active = facts.list.filter((link) => link.active)
  if (!active.length) return { id, status: 'info', title, detail: noneDetail }
  const names = active.map((link) => (link.connected ? t('{name}: connected now', { name: link.name }) : t('{name}: last seen {when}', { name: link.name, when: agoText(link.lastSeenAt, now) }))).join(' · ')
  const stale = active.filter((link) => !link.connected && ((daysSince(link.lastSeenAt, now) ?? Infinity) > 7))
  return {
    id,
    status: stale.length ? 'warn' : 'ok',
    title,
    detail: t('Listening on port {port}. {names}', { port: facts.port, names }),
    ...(stale.length ? { fix: t('Not seen for over a week: {names}. Remove the ones no longer used, so their codes stop working.', { names: stale.map((link) => link.name).join(', ') }) } : {}),
  }
}

/** The list shown on the health check screen, most serious kinds first within their place. */
export function healthItems(facts: HealthFacts, now: Date = new Date()): HealthItem[] {
  const items: HealthItem[] = []

  // ---- data ----
  const db = facts.database
  if (!db.ok) items.push({ id: 'database', status: 'bad', title: t('Shop data'), detail: t('The data file did not pass its check: {problem}', { problem: db.problem || t('unknown problem') }), fix: t('Stop billing, make a backup copy of the data folder, and restore the newest good backup from the Backup page.') })
  else if (db.schemaVersion !== db.expectedSchema) items.push({ id: 'database', status: 'bad', title: t('Shop data'), detail: t('The data is at version {have} but this app expects version {want}.', { have: db.schemaVersion, want: db.expectedSchema }), fix: t('Restart the app. If this stays, the app and the data are from different versions: install the newest app.') })
  else items.push({ id: 'database', status: 'ok', title: t('Shop data'), detail: t('The data file passed its check. Size {size}.', { size: sizeText(db.sizeBytes) }) })

  if (facts.freeBytes === null) items.push({ id: 'disk', status: 'info', title: t('Disk space'), detail: t('The free space could not be read.') })
  else if (facts.freeBytes < 1 * GB) items.push({ id: 'disk', status: 'bad', title: t('Disk space'), detail: t('Only {size} is free on this computer.', { size: sizeText(facts.freeBytes) }), fix: t('Free some space soon: backups and bills cannot be saved on a full disk.') })
  else if (facts.freeBytes < 5 * GB) items.push({ id: 'disk', status: 'warn', title: t('Disk space'), detail: t('{size} is free on this computer.', { size: sizeText(facts.freeBytes) }), fix: t('Free some space when you can.') })
  else items.push({ id: 'disk', status: 'ok', title: t('Disk space'), detail: t('{size} is free on this computer.', { size: sizeText(facts.freeBytes) }) })

  // ---- backups ----
  const backup = facts.backup
  const localAge = daysSince(backup.lastLocalAt, now)
  if (backup.lastAutomaticError) items.push({ id: 'backup', status: 'bad', title: t('Backup on this computer'), detail: t('The last automatic backup failed: {error}', { error: backup.lastAutomaticError }), fix: t('Open the Backup page and choose Back up now.') })
  else if (localAge === null) items.push({ id: 'backup', status: 'bad', title: t('Backup on this computer'), detail: t('No backup has been made yet.'), fix: t('Open the Backup page and choose Back up now.') })
  else if (localAge > 3) items.push({ id: 'backup', status: 'warn', title: t('Backup on this computer'), detail: t('The newest backup was made {when}.', { when: agoText(backup.lastLocalAt, now) }), fix: t('Open the Backup page and choose Back up now.') })
  else items.push({ id: 'backup', status: 'ok', title: t('Backup on this computer'), detail: t('The newest backup was made {when}.', { when: agoText(backup.lastLocalAt, now) }) })

  const offAge = daysSince(backup.lastOffsiteAt, now)
  const limit = backup.reminderDays > 0 ? backup.reminderDays : 7
  if (backup.secondFolder && backup.secondReachable === false) items.push({ id: 'offsite', status: 'warn', title: t('Backup copy outside this computer'), detail: t('The second backup folder cannot be reached now: {folder}', { folder: backup.secondFolder }), fix: t('Plug in the USB drive or check the shared folder, then choose Copy now on the Backup page.') })
  else if (backup.secondFolder && backup.secondLastOk === false) items.push({ id: 'offsite', status: 'warn', title: t('Backup copy outside this computer'), detail: t('The last copy to the second folder failed.'), fix: t('Open the Backup page and choose Copy now.') })
  else if (offAge === null) items.push({ id: 'offsite', status: 'bad', title: t('Backup copy outside this computer'), detail: t('No backup has ever been copied off this computer. If this computer breaks or is stolen, the shop data is lost.'), fix: t('On the Backup page, export a backup to a USB drive or set a second folder.') })
  else if (offAge > limit) items.push({ id: 'offsite', status: 'warn', title: t('Backup copy outside this computer'), detail: t('The last copy off this computer was made {when}.', { when: agoText(backup.lastOffsiteAt, now) }), fix: t('On the Backup page, export a backup to a USB drive or set a second folder.') })
  else items.push({ id: 'offsite', status: 'ok', title: t('Backup copy outside this computer'), detail: t('The last copy off this computer was made {when}.', { when: agoText(backup.lastOffsiteAt, now) }) })

  // ---- devices ----
  const printer = facts.printer
  if (printer.state === 'none') items.push({ id: 'printer', status: 'warn', title: t('Receipt printer'), detail: t('No printer is chosen.'), fix: t('Choose one in Settings › Receipt & printer.') })
  else if (printer.state === 'missing') items.push({ id: 'printer', status: 'bad', title: t('Receipt printer'), detail: t('"{name}" is not among this computer\'s printers.', { name: printer.setting }), fix: printer.installed.length ? t('Installed printers: {names}. Choose the right one in Settings › Receipt & printer.', { names: printer.installed.join(', ') }) : t('No printer is installed on this computer. Install the printer, then choose it in Settings › Receipt & printer.') })
  else if (printer.state === 'installed') items.push({ id: 'printer', status: 'ok', title: t('Receipt printer'), detail: t('"{name}" is installed on this computer. Use Test print in Settings to see that it has paper and is switched on.', { name: printer.setting }) })
  else items.push({ id: 'printer', status: 'info', title: t('Receipt printer'), detail: t('"{name}" is set. This kind of printer is not checked here: use Test print in Settings.', { name: printer.setting }) })

  items.push({
    id: 'scale',
    status: 'info',
    title: t('Weighing scale'),
    detail: [
      facts.scale.barcodes ? t('Scale label barcodes are switched on.') : t('Scale label barcodes are switched off.'),
      facts.scale.serialPorts === 1 ? t('1 serial port was seen when the scale was last looked for.') : t('{count} serial ports were seen when the scale was last looked for.', { count: facts.scale.serialPorts }),
      t('A scale on a cable is read by the Sales page: use Read scale there to see that it answers.'),
    ].join(' '),
  })

  // ---- other computers and phones ----
  if (facts.mode === 'counter') {
    items.push({ id: 'counters', status: 'info', title: t('Other counters'), detail: t('This computer is a billing counter. Run the health check on the main computer for the links and backups.') })
  } else {
    items.push(linkItem('counters', facts.counters, t('Other counters'), t('Other billing counters are switched off.'), t('Other counters'), t('The link is running. No counter has joined yet.'), now))
    const phones = linkItem('phones', facts.phones, t('Phones'), t('The phone app link is switched off.'), t('Phones'), t('The link is running. No phone has joined yet.'), now)
    items.push(facts.phones.enabled && facts.phones.appFile ? { ...phones, detail: `${phones.detail}${/[.!]$/.test(phones.detail) ? '' : '.'} ${t('App update kept for the phones: {file}.', { file: facts.phones.appFile })}` } : phones)
  }

  // ---- the day and the shop ----
  const openAge = daysSince(facts.cashDay.openedAt, now)
  if (!facts.cashDay.open) items.push({ id: 'cashDay', status: 'info', title: t('Cash drawer day'), detail: t('No day is open at this counter.') })
  else if (openAge !== null && agoText(facts.cashDay.openedAt, now) !== t('today')) items.push({ id: 'cashDay', status: 'warn', title: t('Cash drawer day'), detail: t('The open day was started {when} and was not closed.', { when: agoText(facts.cashDay.openedAt, now) }), fix: t('Count the cash and close that day on the Cash Register page, then open today.') })
  else items.push({ id: 'cashDay', status: 'ok', title: t('Cash drawer day'), detail: t('Today is open.') })

  const shop = facts.shop
  if (shop.gstinProblem) items.push({ id: 'shop', status: 'warn', title: t('Shop details'), detail: t('The shop GST number looks wrong: {problem}', { problem: shop.gstinProblem }), fix: t('Correct it in Settings › Store. It is printed on every bill.') })
  else if (!shop.name.trim()) items.push({ id: 'shop', status: 'warn', title: t('Shop details'), detail: t('The shop name is not filled in.'), fix: t('Fill it in under Settings › Store. It is printed on every bill.') })
  else items.push({ id: 'shop', status: 'ok', title: t('Shop details'), detail: shop.gstin ? t('The shop name and GST number are filled in.') : t('The shop name is filled in. No GST number is set, so bills are printed without one.') })

  return items
}

/** The worst status in the list, for the line at the top. */
export function worstStatus(items: HealthItem[]): HealthStatus {
  if (items.some((item) => item.status === 'bad')) return 'bad'
  if (items.some((item) => item.status === 'warn')) return 'warn'
  return 'ok'
}
