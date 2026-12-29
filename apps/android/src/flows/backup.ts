import {
  automaticBackupNames, backupDue, backupFileName, backupReminder, backupsToThin, getSettings, hasBackupPassword, lastBackup, lastSentOffPhone, logBackup, readBackupHeader, restoreBackup, writeBackup,
  type BackupHeader, type BackupKind, type RestoreReport,
} from '@shop/data'
import { useDatabase, type Shop } from '../platform/boot'
import type { BackupFile, ByteSource, PickedFile, Platform } from '../platform/types'

/*
 * Backups on the phone. A backup is written into Documents/ShopBackups; the
 * daily one is made by itself and old daily ones are thinned out. A backup on
 * the phone is lost with the phone, so "Send backup" hands the newest file to
 * the Android share sheet (Drive, WhatsApp, email) and the home screen
 * reminds when none has been sent for some days.
 */

export type Progress = (fraction: number, what: 'key' | 'rows') => void

export interface MadeBackup {
  name: string
  bytes: number
  uri: string
  rows: number
}

/** Writes a backup now. The problem, if any, goes into the backup history before it is thrown on. */
export async function makeBackup(shop: Shop, kind: BackupKind, userName: string | null, onProgress?: Progress): Promise<MadeBackup> {
  const wanted = backupFileName(shop.ctx.now(), shop.ctx.device.billLetter)
  let sink
  try {
    sink = await shop.platform.files.backupSink(wanted)
  } catch (problem) {
    await logBackup(shop.ctx, { action: 'failed', kind, fileName: wanted, error: problem instanceof Error ? problem.message : String(problem), userName })
    throw problem
  }
  try {
    const summary = await writeBackup(shop.ctx, 'stored', sink, { onProgress: (p) => onProgress?.(p.rowsTotal > 0 ? p.rowsDone / p.rowsTotal : 1, 'rows') })
    const file = await sink.finish()
    await logBackup(shop.ctx, { action: 'made', kind, fileName: file.name, bytes: file.bytes, userName })
    return { ...file, rows: summary.rows }
  } catch (problem) {
    await sink.abort().catch(() => undefined)
    await logBackup(shop.ctx, { action: 'failed', kind, fileName: wanted, error: problem instanceof Error ? problem.message : String(problem), userName })
    throw problem
  }
}

/** Removes old automatic backups, keeping the recent days, weeks and months. Backups made by hand are never removed. */
export async function thinBackups(shop: Shop): Promise<number> {
  const automatic = await automaticBackupNames(shop.ctx)
  const files = (await shop.platform.files.listBackups()).filter((file) => automatic.has(file.name))
  const drop = new Set(backupsToThin(files.map((file) => ({ name: file.name }))))
  let removed = 0
  for (const file of files) {
    if (!drop.has(file.name)) continue
    try {
      await shop.platform.files.deleteBackup(file.uri)
      await logBackup(shop.ctx, { action: 'deleted', kind: 'daily', fileName: file.name, bytes: file.bytes })
      removed += 1
    } catch { /* it stays for another day */ }
  }
  return removed
}

/** The once-a-day backup: made when someone signs in for the first time that day. Never throws; a sale must not wait for it. */
export async function dailyBackupIfDue(shop: Shop, userName: string | null): Promise<'made' | 'not-due' | 'no-password' | 'failed'> {
  try {
    if (!shop.platform.native) return 'not-due'
    if (!(await hasBackupPassword(shop.ctx))) return 'no-password'
    const last = await lastBackup(shop.ctx)
    if (!backupDue(last?.at ?? null, shop.ctx.now())) return 'not-due'
    await makeBackup(shop, 'daily', userName)
    await thinBackups(shop)
    return 'made'
  } catch {
    return 'failed'
  }
}

export interface BackupState {
  hasPassword: boolean
  lastMadeAt: string | null
  lastSentAt: string | null
  remind: boolean
  daysSinceSent: number | null
}

export async function backupState(shop: Shop): Promise<BackupState> {
  const [settings, hasPassword, made, sent] = await Promise.all([getSettings(shop.ctx), hasBackupPassword(shop.ctx), lastBackup(shop.ctx), lastSentOffPhone(shop.ctx)])
  const reminder = backupReminder(sent?.at ?? null, shop.ctx.now(), settings.backupReminderDays)
  return { hasPassword, lastMadeAt: made?.at ?? null, lastSentAt: sent?.at ?? null, remind: reminder.remind, daysSinceSent: reminder.daysSince }
}

/**
 * Makes a fresh backup and opens the share sheet with it. Android does not
 * say whether the file was really sent, so "sent" in the history means the
 * share sheet was opened.
 */
export async function sendBackup(shop: Shop, userName: string | null, title: string, onProgress?: Progress): Promise<MadeBackup> {
  const made = await makeBackup(shop, 'manual', userName, onProgress)
  await shop.platform.files.shareFile({ uri: made.uri, mimeType: 'application/octet-stream', title })
  await logBackup(shop.ctx, { action: 'sent', kind: 'manual', fileName: made.name, bytes: made.bytes, userName })
  return made
}

export async function shareExisting(shop: Shop, file: BackupFile, userName: string | null, title: string): Promise<void> {
  await shop.platform.files.shareFile({ uri: file.uri, mimeType: 'application/octet-stream', title })
  await logBackup(shop.ctx, { action: 'sent', kind: 'manual', fileName: file.name, bytes: file.bytes, userName })
}

/** A picked file that can be read again from its beginning: what was read is kept until `rewind`. */
export interface Rewindable {
  file: PickedFile
  source: ByteSource
  /** Start again from the first byte. Only once, and only before reading on past what was kept. */
  rewind(): void
}

export function rewindable(file: PickedFile): Rewindable {
  let kept: Uint8Array[] | null = []
  let replay: Uint8Array | null = null
  const source: ByteSource = {
    async read(length) {
      if (replay) {
        if (replay.length > 0) {
          const part = replay.subarray(0, length)
          replay = replay.subarray(part.length)
          if (part.length === length) return part
          const rest = await file.source.read(length - part.length)
          const joined = new Uint8Array(part.length + rest.length)
          joined.set(part)
          joined.set(rest, part.length)
          return joined
        }
        return file.source.read(length)
      }
      const part = await file.source.read(length)
      kept?.push(part)
      return part
    },
  }
  return {
    file,
    source,
    rewind() {
      const parts = kept ?? []
      const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
      let at = 0
      for (const part of parts) { all.set(part, at); at += part.length }
      replay = all
      kept = null
    },
  }
}

/** What a backup file says about itself, without the password. Reads only its first bytes. */
export function backupHeader(file: Rewindable): Promise<BackupHeader> {
  return readBackupHeader(file.source)
}

/**
 * Restores a backup. It is written into a new database file; only when all of
 * it is in and checked does the app switch to that file. If anything fails
 * the new file is removed and the shop's own database is opened again, as it
 * was. The caller then reloads the app (after success) to use the new file.
 */
export async function restoreFromFile(shop: Shop, picked: Rewindable, password: string, userName: string | null, onProgress?: Progress): Promise<RestoreReport> {
  const platform: Platform = shop.platform
  const target = `shop-${shop.ctx.now().getTime()}.db`
  picked.rewind()
  // The phone keeps one database open at a time.
  await shop.ctx.db.close()
  let restored: RestoreReport | null = null
  try {
    const opened = await platform.openDatabase(target)
    try {
      restored = await restoreBackup(opened.db, picked.source, password, {
        fileName: picked.file.name, userName,
        onKeyProgress: (fraction) => onProgress?.(fraction, 'key'),
        onProgress: (p) => onProgress?.(p.rowsTotal > 0 ? p.rowsDone / p.rowsTotal : 1, 'rows'),
      })
    } finally {
      await opened.db.close()
    }
    useDatabase(target)
    return restored
  } finally {
    await picked.file.release().catch(() => undefined)
    if (!restored) {
      await platform.deleteDatabase(target).catch(() => undefined)
      await platform.openDatabase(shop.databaseName).catch(() => undefined)
    }
  }
}
