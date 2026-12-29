import type { Ctx } from '../context'
import type { SqlDriver } from '../driver'
import { newId } from '../ids'

/*
 * The backup history of this phone (`backup_log`): every backup made, sent
 * off the phone, restored, thinned out or failed. It is local: it is not in
 * a backup and a restore does not bring it back, so a newly restored phone
 * starts with "no backup has left this phone yet".
 */

export type BackupAction = 'made' | 'sent' | 'restored' | 'deleted' | 'failed'
export type BackupKind = 'daily' | 'day_close' | 'manual' | 'before_restore'

export interface BackupLogInput {
  action: BackupAction
  kind?: BackupKind | null
  fileName?: string | null
  bytes?: number | null
  error?: string | null
  userName?: string | null
}

export interface BackupLogEntry {
  id: string
  /** UTC, ISO 8601. */
  at: string
  action: BackupAction
  kind: BackupKind | null
  fileName: string | null
  bytes: number | null
  error: string | null
  userName: string | null
}

const COLUMNS = 'id, at, action, kind, file_name AS fileName, bytes, error, user_name AS userName'

export async function writeBackupLog(db: SqlDriver, at: Date, entry: BackupLogInput): Promise<string> {
  const id = newId(at.getTime())
  await db.run('INSERT INTO backup_log (id, at, action, kind, file_name, bytes, error, user_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    id, at.toISOString(), entry.action, entry.kind ?? null, entry.fileName ?? null, entry.bytes ?? null, entry.error ?? null, entry.userName ?? null,
  ])
  return id
}

/** Adds a line to the backup history. Returns its id. */
export function logBackup(ctx: Ctx, entry: BackupLogInput): Promise<string> {
  return writeBackupLog(ctx.db, ctx.now(), entry)
}

/** The newest backup made on this phone (of the kinds given, or of any kind), or null. */
export async function lastBackup(ctx: Ctx, kinds?: readonly BackupKind[]): Promise<BackupLogEntry | null> {
  const only = kinds && kinds.length > 0 ? ` AND kind IN (${kinds.map(() => '?').join(', ')})` : ''
  return (await ctx.db.get<BackupLogEntry>(`SELECT ${COLUMNS} FROM backup_log WHERE action = 'made'${only} ORDER BY at DESC, id DESC LIMIT 1`, kinds ? [...kinds] : [])) ?? null
}

/** The last time a backup left this phone (the owner sent it somewhere), or null. */
export async function lastSentOffPhone(ctx: Ctx): Promise<BackupLogEntry | null> {
  return (await ctx.db.get<BackupLogEntry>(`SELECT ${COLUMNS} FROM backup_log WHERE action = 'sent' ORDER BY at DESC, id DESC LIMIT 1`)) ?? null
}

/** The history, newest first. `before` (an `at` value) gives the next page. */
export async function listBackupLog(ctx: Ctx, options: { limit?: number; before?: string; action?: BackupAction } = {}): Promise<BackupLogEntry[]> {
  const where: string[] = []
  const params: Array<string | number> = []
  if (options.before) {
    where.push('at < ?')
    params.push(options.before)
  }
  if (options.action) {
    where.push('action = ?')
    params.push(options.action)
  }
  params.push(Math.max(1, Math.min(500, Math.floor(options.limit ?? 100))))
  return ctx.db.all<BackupLogEntry>(`SELECT ${COLUMNS} FROM backup_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, id DESC LIMIT ?`, params)
}

/**
 * File names of the automatic backups (daily and day-close). Only these are
 * thinned out; a backup made by hand or before a restore stays until someone
 * removes it.
 */
export async function automaticBackupNames(ctx: Ctx): Promise<Set<string>> {
  const rows = await ctx.db.all<{ name: string }>("SELECT DISTINCT file_name AS name FROM backup_log WHERE action = 'made' AND kind IN ('daily', 'day_close') AND file_name IS NOT NULL")
  return new Set(rows.map((r) => r.name))
}
