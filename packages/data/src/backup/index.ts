/*
 * Backup and restore.
 *
 *   format.ts   the file: header, sealed frames, rows as JSON
 *   key.ts      the backup password and the key made from it
 *   write.ts    writeBackup
 *   restore.ts  readBackupHeader, restoreBackup
 *   plan.ts     daily backup rules: due, file name, thinning, reminder
 *   log.ts      the backup history (backup_log)
 *   streams.ts  ByteSink and ByteSource
 */
export { BACKUP_FORMAT, type BackupHeader, type KdfParams } from './format'
export {
  BACKUP_KDF_COST, MAX_BACKUP_PASSWORD, MIN_BACKUP_PASSWORD, backupPasswordError, checkBackupPassword, deriveBackupKey, hasBackupPassword, newBackupKey, setBackupPassword, storedBackupKey,
  type BackupKey, type KeyOptions, type KeyProgress,
} from './key'
export { automaticBackupNames, lastBackup, lastSentOffPhone, listBackupLog, logBackup, type BackupAction, type BackupKind, type BackupLogEntry, type BackupLogInput } from './log'
export {
  BACKUP_EXTENSION, BACKUP_PREFIX, KEEP_DAILY, KEEP_MONTHLY, KEEP_WEEKLY, backupDue, backupFileName, backupReminder, backupsToThin, isBackupFileName, parseBackupFileName,
  type BackupReminder, type KeepRule,
} from './plan'
export { readBackupHeader, restoreBackup, type RestoreOptions, type RestoreReport } from './restore'
export { memorySink, memorySource, type ByteSink, type ByteSource, type MemorySink } from './streams'
export { DEFAULT_PAGE_ROWS, writeBackup, type BackupKeySource, type BackupSummary, type RowProgress, type WriteBackupOptions } from './write'
