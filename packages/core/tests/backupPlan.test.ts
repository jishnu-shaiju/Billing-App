import { describe, expect, it } from 'vitest'
import {
  automaticBackupDue,
  backupKind,
  backupsToPrune,
  canDeleteBackup,
  displayTime,
  lastSlot,
  normalizeBackupSettings,
  scheduleText,
  timeFromBackupName,
} from '../src/backupPlan'

const local = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi)

describe('backup kinds', () => {
  it('reads the kind from the file name', () => {
    expect(backupKind('scheduled-backup-20261201-090000.sqlite')).toBe('automatic')
    expect(backupKind('manual-backup-20261201-090000.sqlite')).toBe('manual')
    expect(backupKind('pre-restore-20261201-090000.sqlite')).toBe('pre-restore')
    expect(backupKind('pos-backup-from-usb.sqlite')).toBe('other')
  })
  it('automatic backups are left to the keep rule', () => {
    expect(canDeleteBackup('scheduled-backup-20261201-090000.sqlite')).toBe(false)
    expect(canDeleteBackup('manual-backup-20261201-090000.sqlite')).toBe(true)
    expect(canDeleteBackup('pre-restore-20261201-090000.sqlite')).toBe(true)
  })
})

describe('when the automatic backup is due (one per day)', () => {
  const onOpen = { schedule: 'open' as const, time: '22:00' }
  const atTen = { schedule: 'time' as const, time: '22:00' }

  it('on opening: once a day, however often the app is opened', () => {
    const now = local(2026, 12, 11, 15)
    expect(automaticBackupDue(null, onOpen, now)).toBe(true)
    expect(automaticBackupDue(local(2026, 12, 11, 9).toISOString(), onOpen, now)).toBe(false)
    expect(automaticBackupDue(local(2026, 12, 10, 23).toISOString(), onOpen, now)).toBe(true)
  })

  it('at a time: not before the time, then once', () => {
    expect(automaticBackupDue(local(2026, 12, 10, 22, 5).toISOString(), atTen, local(2026, 12, 11, 21, 59))).toBe(false)
    expect(automaticBackupDue(local(2026, 12, 10, 22, 5).toISOString(), atTen, local(2026, 12, 11, 22, 0))).toBe(true)
    expect(automaticBackupDue(local(2026, 12, 11, 22, 1).toISOString(), atTen, local(2026, 12, 11, 23, 0))).toBe(false)
  })

  it('a missed time (app closed at 10 pm) is made up when the app is next opened', () => {
    // Last backup two days ago; the app was closed at 10 pm yesterday; opened at 9 am today.
    expect(automaticBackupDue(local(2026, 12, 9, 22, 1).toISOString(), atTen, local(2026, 12, 11, 9))).toBe(true)
    expect(lastSlot(atTen, local(2026, 12, 11, 9))).toEqual(local(2026, 12, 10, 22))
  })
})

describe('keeping automatic backups: newest of 7 days, 4 weeks, 3 months', () => {
  const name = (date: Date) => `scheduled-backup-${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}0000.sqlite`

  it('keeps one per day for the last 7 days, dropping extra copies the same day', () => {
    const files = []
    for (let day = 1; day <= 7; day += 1) {
      files.push({ name: name(local(2026, 12, day, 9)), time: local(2026, 12, day, 9) })
      files.push({ name: name(local(2026, 12, day, 18)), time: local(2026, 12, day, 18) })
    }
    const pruned = backupsToPrune(files)
    expect(pruned).toHaveLength(7)
    expect(pruned.every((file) => file.includes('-09'))).toBe(true)
  })

  it('keeps older weekly and monthly copies, and deletes the rest', () => {
    const files = []
    for (let back = 0; back < 120; back += 1) {
      const date = local(2026, 12, 11, 9)
      date.setDate(date.getDate() - back)
      files.push({ name: name(date), time: date })
    }
    const pruned = new Set(backupsToPrune(files))
    const kept = files.filter((file) => !pruned.has(file.name))
    // 7 days + up to 4 weeks + up to 3 months, overlapping.
    expect(kept.length).toBeGreaterThanOrEqual(7)
    expect(kept.length).toBeLessThanOrEqual(14)
    expect(kept.some((file) => file.time.getMonth() === 9)).toBe(true) // October still has one
    expect(kept.some((file) => file.time < local(2026, 10, 1))).toBe(false) // nothing from September
  })

  it('reads the time from the backup name', () => {
    expect(timeFromBackupName('scheduled-backup-20261130-101500.sqlite')).toEqual(new Date(2026, 10, 30, 10, 15, 0))
    expect(timeFromBackupName('pos.sqlite')).toBeNull()
  })
})

describe('backup settings', () => {
  it('falls back to safe defaults', () => {
    expect(normalizeBackupSettings({ schedule: 'x', time: '25:00', secondFolderLocked: true })).toEqual({
      schedule: 'open', time: '22:00', onDayClose: false, secondFolder: null, secondFolderLocked: false,
    })
  })
  it('describes the schedule in words', () => {
    expect(displayTime('22:00')).toBe('10:00 pm')
    expect(displayTime('00:30')).toBe('12:30 am')
    expect(scheduleText(normalizeBackupSettings({ schedule: 'time', time: '21:30', onDayClose: true }))).toBe('Each day at 9:30 pm (or when the app is next opened), and when the day is closed')
  })
})
