/*
 * The rules of the daily backup, as plain functions: when it is due, what
 * the file is called, which old files are kept, and when the home screen
 * reminds the owner to send a backup off the phone. Taken from the old
 * application (shared/backupPlan.ts, shared/backupReminder.ts). Days, weeks
 * and months are those of the phone's own clock.
 */

export const BACKUP_EXTENSION = '.posbackup'
export const BACKUP_PREFIX = 'shop-backup-'

/** Automatic backups kept: the newest of each of these many days, weeks and months. */
export const KEEP_DAILY = 7
export const KEEP_WEEKLY = 4
export const KEEP_MONTHLY = 3

export interface KeepRule {
  daily: number
  weekly: number
  monthly: number
}

const two = (n: number): string => String(n).padStart(2, '0')

/** shop-backup-20261229-101500-A.posbackup: the phone's local date and time, and its bill letter. */
export function backupFileName(at: Date, billLetter: string): string {
  const letter = /^[A-Z0-9]$/.test(billLetter) ? billLetter : 'X'
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`
  return `${BACKUP_PREFIX}${day}-${time}-${letter}${BACKUP_EXTENSION}`
}

/** The time and bill letter in a backup's file name; null when it is not one of ours. */
export function parseBackupFileName(name: string): { at: Date; billLetter: string } | null {
  const match = /^shop-backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-([A-Z0-9])\.posbackup$/.exec(name)
  if (!match) return null
  const [y, mo, d, h, mi, s] = match.slice(1, 7).map(Number)
  const at = new Date(y, mo - 1, d, h, mi, s)
  // 31 February and the like roll over to another day: not a name we made.
  if (at.getFullYear() !== y || at.getMonth() !== mo - 1 || at.getDate() !== d || at.getHours() !== h || at.getMinutes() !== mi || at.getSeconds() !== s) return null
  return { at, billLetter: match[7] }
}

export const isBackupFileName = (name: string): boolean => parseBackupFileName(name) !== null

/**
 * Whether the daily backup should be made now: one a day, the first time the
 * app is opened or someone signs in that day. `lastBackupAt` is the `at` of
 * the newest backup made (ISO), or null.
 */
export function backupDue(lastBackupAt: string | null, now: Date): boolean {
  if (!lastBackupAt) return true
  const last = new Date(lastBackupAt)
  if (Number.isNaN(last.getTime())) return true
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return last.getTime() < startOfToday.getTime()
}

const dayKey = (date: Date): string => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`

/** Monday of the date's week, as a key. */
function weekKey(date: Date): string {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  return dayKey(monday)
}

const monthKey = (date: Date): string => `${date.getFullYear()}-${date.getMonth()}`

/**
 * Which automatic backup files to remove. Kept are the newest backup of each
 * of the last `daily` days that have one, of the last `weekly` weeks and of
 * the last `monthly` months. Give it only the automatic backups (see
 * automaticBackupNames); a file's time is read from its name unless given. A
 * name with no time in it is never removed.
 */
export function backupsToThin(files: ReadonlyArray<{ name: string; time?: Date }>, keep: KeepRule = { daily: KEEP_DAILY, weekly: KEEP_WEEKLY, monthly: KEEP_MONTHLY }): string[] {
  const timed: Array<{ name: string; time: Date }> = []
  for (const file of files) {
    const time = file.time ?? parseBackupFileName(file.name)?.at
    if (time && !Number.isNaN(time.getTime())) timed.push({ name: file.name, time })
  }
  const newestFirst = timed.sort((a, b) => b.time.getTime() - a.time.getTime() || b.name.localeCompare(a.name))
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

const DAY_MS = 86_400_000

export interface BackupReminder {
  /** Show the reminder on the home screen. */
  remind: boolean
  /** Whole days since a backup last left the phone; null if none ever did. */
  daysSince: number | null
}

/**
 * The backups made by the app stay on the phone and are lost with it. Remind
 * when none has been sent off the phone for `days` days, or ever. 0 days
 * turns the reminder off.
 */
export function backupReminder(lastSentOffPhoneAt: string | null, now: Date, days: number): BackupReminder {
  const last = lastSentOffPhoneAt ? new Date(lastSentOffPhoneAt) : null
  const valid = last !== null && !Number.isNaN(last.getTime())
  const daysSince = valid ? Math.max(0, Math.floor((now.getTime() - last.getTime()) / DAY_MS)) : null
  if (!days || days <= 0) return { remind: false, daysSince }
  return { remind: daysSince === null || daysSince >= days, daysSince }
}
