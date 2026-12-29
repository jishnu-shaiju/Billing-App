/**
 * Backup rules shared by the main process and the Backup page: what kind a
 * backup file is, when the automatic backup is due, and which automatic
 * backups are kept.
 *
 * Backup settings, history and the last restore live in small files next to
 * the database, not in it, so restoring an old backup cannot change them.
 */

export type BackupKind = 'automatic' | 'manual' | 'pre-restore' | 'other'

export const BACKUP_KIND_LABEL: Record<BackupKind, string> = {
  automatic: 'Automatic',
  manual: 'Manual',
  'pre-restore': 'Before restore',
  other: 'Copied in',
}

export const SCHEDULED_BACKUP_PREFIX = 'scheduled-backup-'
export const MANUAL_BACKUP_PREFIX = 'manual-backup-'
export const PRE_RESTORE_PREFIX = 'pre-restore-'

/** Automatic backups kept: the newest of each of these many days, weeks and months. */
export const KEEP_DAILY = 7
export const KEEP_WEEKLY = 4
export const KEEP_MONTHLY = 3

export function backupKind(fileName: string): BackupKind {
  if (fileName.startsWith(SCHEDULED_BACKUP_PREFIX)) return 'automatic'
  if (fileName.startsWith(MANUAL_BACKUP_PREFIX)) return 'manual'
  if (fileName.startsWith(PRE_RESTORE_PREFIX)) return 'pre-restore'
  return 'other'
}

/** Automatic backups are removed by the keep rule only; the rest may be deleted by hand. */
export function canDeleteBackup(fileName: string): boolean {
  return backupKind(fileName) !== 'automatic'
}

/** What a backup holds, read from the file itself. */
export interface BackupSummary {
  bills: number
  /** Newest bill's date as stored (ISO or "YYYY-MM-DD HH:MM:SS"); null if no bills. */
  lastBillAt: string | null
  products: number
  customers: number
  users: number
  /** Data version (newest migration in the file). */
  schemaVersion: number
}

export interface BackupItem {
  fileName: string
  filePath: string
  size: number
  createdAt: string
  kind: BackupKind
  /** 'ok' = checked and can be restored, 'damaged' = failed the check, 'newer' = made by a newer app version. */
  check: 'ok' | 'damaged' | 'newer'
  /** Why it failed the check. */
  problem?: string
  summary?: BackupSummary
}

export interface BackupSettings {
  /** 'open' = once a day when the app is opened; 'time' = each day at `time`. */
  schedule: 'open' | 'time'
  /** "HH:MM", 24-hour, used when schedule is 'time'. */
  time: string
  /** Also back up when the day is closed in Cash Register. */
  onDayClose: boolean
  /** Folder (USB drive, another disk, a shared folder) each automatic backup is copied to; null = off. */
  secondFolder: string | null
  /** Copies in the second folder are locked with a password (kept by the operating system's key store). */
  secondFolderLocked: boolean
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  schedule: 'open',
  time: '22:00',
  onDayClose: false,
  secondFolder: null,
  secondFolderLocked: false,
}

export type BackupHistoryAction =
  | 'automatic'
  | 'manual'
  | 'export'
  | 'second-copy'
  | 'restore'
  | 'undo-restore'
  | 'delete'
  | 'settings'

export interface BackupHistoryEntry {
  at: string
  action: BackupHistoryAction
  ok: boolean
  /** Who did it; null for the automatic backup. */
  user: string | null
  detail: string
}

export const BACKUP_ACTION_LABEL: Record<BackupHistoryAction, string> = {
  automatic: 'Automatic backup',
  manual: 'Backup made',
  export: 'Copied off this computer',
  'second-copy': 'Copied to second folder',
  restore: 'Restored',
  'undo-restore': 'Restore undone',
  delete: 'Backup deleted',
  settings: 'Backup settings changed',
}

/** Settings read from disk or sent by the page; anything wrong falls back to the default. */
export function normalizeBackupSettings(input: unknown): BackupSettings {
  const value = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof BackupSettings, unknown>>
  const folder = typeof value.secondFolder === 'string' && value.secondFolder.trim() ? value.secondFolder.trim() : null
  return {
    schedule: value.schedule === 'time' ? 'time' : 'open',
    time: typeof value.time === 'string' && parseTime(value.time) ? value.time : DEFAULT_BACKUP_SETTINGS.time,
    onDayClose: value.onDayClose === true,
    secondFolder: folder,
    secondFolderLocked: Boolean(folder) && value.secondFolderLocked === true,
  }
}

/** "22:00" → { hours: 22, minutes: 0 }; null if not a time. */
export function parseTime(text: string): { hours: number; minutes: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim())
  return match ? { hours: Number(match[1]), minutes: Number(match[2]) } : null
}

/**
 * The newest moment an automatic backup should have been made by: the start
 * of today when backing up on opening, or the last time the clock passed the
 * chosen time (yesterday's, before that time of day).
 */
export function lastSlot(settings: Pick<BackupSettings, 'schedule' | 'time'>, now: Date = new Date()): Date {
  const slot = new Date(now)
  const time = settings.schedule === 'time' ? parseTime(settings.time) : null
  slot.setHours(time?.hours ?? 0, time?.minutes ?? 0, 0, 0)
  if (slot.getTime() > now.getTime()) slot.setDate(slot.getDate() - 1)
  return slot
}

/**
 * At most one automatic backup per slot, so opening the app many times in a
 * day makes one backup, and a missed time (app closed) is made up on opening.
 */
export function automaticBackupDue(lastAutomaticAt: string | null, settings: Pick<BackupSettings, 'schedule' | 'time'>, now: Date = new Date()): boolean {
  if (!lastAutomaticAt) return true
  const last = new Date(lastAutomaticAt)
  if (Number.isNaN(last.getTime())) return true
  return last.getTime() < lastSlot(settings, now).getTime()
}

/** "Each day at 10:00 pm" / "Once a day, when the app is opened". */
export function scheduleText(settings: BackupSettings): string {
  const base = settings.schedule === 'time' ? `Each day at ${displayTime(settings.time)} (or when the app is next opened)` : 'Once a day, when the app is opened'
  return settings.onDayClose ? `${base}, and when the day is closed` : base
}

export function displayTime(text: string): string {
  const time = parseTime(text)
  if (!time) return text
  const suffix = time.hours >= 12 ? 'pm' : 'am'
  const hours = time.hours % 12 || 12
  return `${hours}:${String(time.minutes).padStart(2, '0')} ${suffix}`
}

/** "scheduled-backup-20261130-101500.sqlite" → that local time; null if the name has none. */
export function timeFromBackupName(fileName: string): Date | null {
  const match = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(fileName)
  if (!match) return null
  const [, y, mo, d, h, mi, s] = match.map(Number)
  const date = new Date(y, mo - 1, d, h, mi, s)
  return Number.isNaN(date.getTime()) ? null : date
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

/** Monday of the date's week, as a key. */
function weekKey(date: Date): string {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  return dayKey(monday)
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}`
}

/**
 * Which automatic backups to delete: kept are the newest backup of each of the
 * last `daily` days that have one, of the last `weekly` weeks and of the last
 * `monthly` months. Everything else goes.
 */
export function backupsToPrune(
  files: Array<{ name: string; time: Date }>,
  keep: { daily: number; weekly: number; monthly: number } = { daily: KEEP_DAILY, weekly: KEEP_WEEKLY, monthly: KEEP_MONTHLY },
): string[] {
  const newestFirst = [...files].sort((a, b) => b.time.getTime() - a.time.getTime() || b.name.localeCompare(a.name))
  const kept = new Set<string>()
  const pick = (key: (date: Date) => string, count: number) => {
    const seen = new Set<string>()
    for (const file of newestFirst) {
      const k = key(file.time)
      if (seen.has(k)) continue
      if (seen.size >= count) break
      seen.add(k)
      kept.add(file.name)
    }
  }
  pick(dayKey, keep.daily)
  pick(weekKey, keep.weekly)
  pick(monthKey, keep.monthly)
  return newestFirst.filter((file) => !kept.has(file.name)).map((file) => file.name)
}

/** Folder made inside a cloud drive (Google Drive, OneDrive, Dropbox) for the copies. */
export const CLOUD_SUBFOLDER = 'Supermarket POS backups'

/** A cloud drive's synced folder found on this computer. */
export interface CloudFolder {
  /** "Google Drive", "OneDrive", "Dropbox". */
  label: string
  /** The folder the copies would go to (inside the drive). */
  path: string
}

/** "scheduled-backup-20261130-101500.posbak" → "scheduled-backup-20261130-101500". */
function baseName(fileName: string): string {
  return fileName.replace(/\.(sqlite|db|posbak)$/i, '')
}

/**
 * Automatic backups on this computer that the second folder does not hold yet,
 * oldest first: what to copy when a USB drive is plugged back in. A backup the
 * keep rule would delete from the second folder straight away is left out, so
 * nothing is copied only to be removed.
 */
export function secondFolderMissing(localNames: string[], secondNames: string[]): string[] {
  const automatic = (name: string) => name.startsWith(SCHEDULED_BACKUP_PREFIX)
  const there = new Set(secondNames.filter(automatic).map(baseName))
  const missing = localNames.filter((name) => automatic(name) && !there.has(baseName(name)))
  if (missing.length === 0) return []
  const all = [...there, ...missing.map(baseName)].map((name) => ({ name, time: timeFromBackupName(name) ?? new Date(0) }))
  const unwanted = new Set(backupsToPrune(all))
  return missing
    .filter((name) => !unwanted.has(baseName(name)))
    .sort((a, b) => baseName(a).localeCompare(baseName(b)))
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / 1024).toFixed(1)} KB`
}
