import { t } from './i18n'
/**
 * Backups made by the app are kept on this computer, so they are lost with it
 * (disk failure, theft). The reminder asks for a copy on a USB drive or
 * another computer ("Export") every so many days.
 */

export interface BackupStatus {
  /** Newest automatic (daily) backup on this computer, ISO; null if none. */
  lastAutomaticAt: string | null
  /** Newest backup of any kind on this computer, ISO; null if none. */
  lastLocalAt: string | null
  /** Last time a backup was exported (copied off this computer), ISO; null if never. */
  lastExportAt: string | null
  /** Number of backup files kept on this computer. */
  localCount: number
  /** Remind after this many days without an export; 0 = never. */
  reminderDays: number
  /** The reminder is due now. */
  overdue: boolean
  /** Whole days since the last export; null if never exported. */
  daysSinceExport: number | null
  /** Size of all backup files on this computer, in bytes. */
  totalSize?: number
  /** Free space on the disk holding the backups, in bytes; null if unknown. */
  freeSpace?: number | null
  /** The last automatic backup failed (and has not worked since). */
  lastAutomaticError?: { at: string; message: string } | null
  /** When the automatic backup runs, in words. */
  scheduleText?: string
  /** Second folder each automatic backup is copied to, and the last try. */
  secondFolder?: string | null
  lastSecondCopy?: { at: string; ok: boolean; message: string } | null
  /** The second folder can be reached right now (USB plugged in, network folder up). */
  secondReachable?: boolean
  /** Automatic backups on this computer not yet in the second folder. */
  secondPending?: number
  /** The newest restore, while its before-restore copy is still kept. */
  lastRestore?: { at: string; from: string; preRestoreFile: string; by: string | null } | null
}

const DAY_MS = 86_400_000

/** Whether to remind, and how long it has been since the last export. */
export function backupReminderState(lastExportAt: string | null, reminderDays: number, now = new Date()): { overdue: boolean; daysSinceExport: number | null } {
  const last = lastExportAt ? new Date(lastExportAt) : null
  const valid = last && !Number.isNaN(last.getTime())
  const daysSinceExport = valid ? Math.max(0, Math.floor((now.getTime() - last.getTime()) / DAY_MS)) : null
  if (!reminderDays || reminderDays <= 0) return { overdue: false, daysSinceExport }
  return { overdue: daysSinceExport === null || daysSinceExport >= reminderDays, daysSinceExport }
}

/** The reminder in words, e.g. "No backup has been copied off this computer for 9 days." */
export function backupReminderText(status: Pick<BackupStatus, 'daysSinceExport'>): string {
  if (status.daysSinceExport === null) return t('No backup has been copied off this computer yet.')
  if (status.daysSinceExport === 0) return t('A backup was copied off this computer today.')
  return t(status.daysSinceExport === 1 ? 'No backup has been copied off this computer for {n} day.' : 'No backup has been copied off this computer for {n} days.', { n: status.daysSinceExport })
}
