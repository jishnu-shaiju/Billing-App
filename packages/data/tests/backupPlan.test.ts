import { describe, expect, it } from 'vitest'
import {
  automaticBackupNames, backupDue, backupFileName, backupReminder, backupsToThin, isBackupFileName, lastBackup, lastSentOffPhone, listBackupLog, logBackup, memorySink, memorySource, parseBackupFileName,
} from '../src/backup'
import { shopContext, type Ctx } from '../src/index'
import { freshDatabase } from './helpers'

// Local times throughout, as on the phone: the rules go by the phone's own days.
const at = (y: number, mo: number, d: number, h = 12, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s)

describe('when the daily backup is due', () => {
  it('is due when there has never been one, or the date cannot be read', () => {
    expect(backupDue(null, at(2026, 12, 29))).toBe(true)
    expect(backupDue('', at(2026, 12, 29))).toBe(true)
    expect(backupDue('not a date', at(2026, 12, 29))).toBe(true)
  })

  it('is made once a day, on the first opening of the day', () => {
    const yesterdayNight = at(2026, 12, 28, 23, 59, 59).toISOString()
    const thisMorning = at(2026, 12, 29, 0, 0, 0).toISOString()
    expect(backupDue(yesterdayNight, at(2026, 12, 29, 0, 0, 1))).toBe(true)
    expect(backupDue(yesterdayNight, at(2026, 12, 28, 23, 59, 59))).toBe(false)
    expect(backupDue(thisMorning, at(2026, 12, 29, 8))).toBe(false)
    expect(backupDue(thisMorning, at(2026, 12, 29, 23, 59, 59))).toBe(false)
    expect(backupDue(thisMorning, at(2026, 12, 30, 0, 0, 0))).toBe(true)
    // A clock that was set back: the "last" backup is in the future, so none is due.
    expect(backupDue(at(2027, 1, 5).toISOString(), at(2026, 12, 29))).toBe(false)
  })
})

describe('the name of a backup file', () => {
  it('has the local date, the time and the bill letter', () => {
    expect(backupFileName(at(2026, 12, 29, 10, 15, 0), 'A')).toBe('shop-backup-20261229-101500-A.posbackup')
    expect(backupFileName(at(2027, 1, 5, 7, 4, 9), '7')).toBe('shop-backup-20270105-070409-7.posbackup')
    // Never a path or anything else that does not belong in a file name.
    expect(backupFileName(at(2027, 1, 5, 7, 4, 9), '../x')).toBe('shop-backup-20270105-070409-X.posbackup')
  })

  it('is read back', () => {
    const name = backupFileName(at(2026, 12, 29, 10, 15, 0), 'K')
    expect(parseBackupFileName(name)).toEqual({ at: at(2026, 12, 29, 10, 15, 0), billLetter: 'K' })
    expect(isBackupFileName(name)).toBe(true)
    for (const other of ['shop-backup-20261229-101500-A.sqlite', 'shop-backup-20261229-101500.posbackup', '../shop-backup-20261229-101500-A.posbackup', 'shop-backup-20260231-101500-A.posbackup', 'shop-backup-20261229-256100-A.posbackup', 'photo.jpg', '']) {
      expect(isBackupFileName(other), other).toBe(false)
    }
  })
})

describe('thinning out old automatic backups', () => {
  const file = (date: Date, letter = 'A') => ({ name: backupFileName(date, letter) })

  it('keeps everything while there is little', () => {
    expect(backupsToThin([])).toEqual([])
    expect(backupsToThin([file(at(2026, 12, 29)), file(at(2026, 12, 28)), file(at(2026, 12, 27))])).toEqual([])
  })

  it('keeps the newest of each day, and removes the earlier ones of that day', () => {
    const morning = file(at(2026, 12, 29, 8))
    const evening = file(at(2026, 12, 29, 21))
    const dayBefore = file(at(2026, 12, 28, 9))
    expect(backupsToThin([morning, evening, dayBefore])).toEqual([morning.name])
  })

  it('keeps 7 days, 4 weeks and 3 months out of a hundred days of backups', () => {
    const files = Array.from({ length: 100 }, (_, i) => file(at(2026, 12, 29 - i, 9)))
    const gone = new Set(backupsToThin(files))
    const kept = files.filter((f) => !gone.has(f.name)).map((f) => f.name.slice(12, 20))
    expect(kept).toEqual([
      // the last seven days (29 December 2026 is a Tuesday)
      '20261229', '20261228', '20261227', '20261226', '20261225', '20261224', '20261223',
      // the newest of the three weeks before this one (Sundays)
      '20261220', '20261213',
      // the newest of November and of October (December's is the 29th)
      '20261130', '20261031',
    ])
    expect(gone.size).toBe(89)
  })

  it('goes by the rule it is given', () => {
    const files = Array.from({ length: 10 }, (_, i) => file(at(2026, 12, 29 - i, 9)))
    expect(backupsToThin(files, { daily: 2, weekly: 0, monthly: 0 })).toHaveLength(8)
    expect(backupsToThin(files, { daily: 0, weekly: 0, monthly: 1 })).toHaveLength(9)
    expect(backupsToThin(files, { daily: 0, weekly: 0, monthly: 0 })).toHaveLength(10)
  })

  it('never removes a file whose time it cannot tell, and takes a given time over the name', () => {
    expect(backupsToThin([{ name: 'holiday.jpg' }, { name: 'shop-backup-broken.posbackup' }], { daily: 0, weekly: 0, monthly: 0 })).toEqual([])
    const a = { name: 'a.posbackup', time: at(2026, 12, 29, 8) }
    const b = { name: 'b.posbackup', time: at(2026, 12, 29, 9) }
    expect(backupsToThin([a, b])).toEqual(['a.posbackup'])
  })

  it('does not change the list it was given', () => {
    const files = [file(at(2026, 12, 27)), file(at(2026, 12, 29)), file(at(2026, 12, 28))]
    const copy = files.map((f) => f.name)
    backupsToThin(files)
    expect(files.map((f) => f.name)).toEqual(copy)
  })
})

describe('the reminder to send a backup off the phone', () => {
  const now = at(2026, 12, 29, 10)
  it('reminds when none has ever left the phone', () => {
    expect(backupReminder(null, now, 7)).toEqual({ remind: true, daysSince: null })
    expect(backupReminder('rubbish', now, 7)).toEqual({ remind: true, daysSince: null })
  })

  it('reminds after the days set, not before', () => {
    expect(backupReminder(at(2026, 12, 29, 9).toISOString(), now, 7)).toEqual({ remind: false, daysSince: 0 })
    expect(backupReminder(at(2026, 12, 23, 9).toISOString(), now, 7)).toEqual({ remind: false, daysSince: 6 })
    expect(backupReminder(at(2026, 12, 22, 11).toISOString(), now, 7)).toEqual({ remind: false, daysSince: 6 })
    expect(backupReminder(at(2026, 12, 22, 10).toISOString(), now, 7)).toEqual({ remind: true, daysSince: 7 })
    expect(backupReminder(at(2026, 11, 29, 10).toISOString(), now, 7)).toEqual({ remind: true, daysSince: 30 })
    expect(backupReminder(at(2026, 12, 28, 9).toISOString(), now, 1)).toEqual({ remind: true, daysSince: 1 })
  })

  it('is off at 0 days', () => {
    expect(backupReminder(null, now, 0)).toEqual({ remind: false, daysSince: null })
    expect(backupReminder(at(2026, 1, 1).toISOString(), now, 0).remind).toBe(false)
    expect(backupReminder(null, now, -3).remind).toBe(false)
  })

  it('is not upset by a clock that was set back', () => {
    expect(backupReminder(at(2027, 1, 5).toISOString(), now, 7)).toEqual({ remind: false, daysSince: 0 })
  })
})

describe('the backup history', () => {
  async function phone(): Promise<{ ctx: Ctx; tick: (ms: number) => void }> {
    let clock = at(2026, 12, 29, 9).getTime()
    const ctx = shopContext(await freshDatabase(), () => new Date(clock))
    return { ctx, tick: (ms) => { clock += ms } }
  }

  it('starts empty', async () => {
    const { ctx } = await phone()
    expect(await lastBackup(ctx)).toBeNull()
    expect(await lastSentOffPhone(ctx)).toBeNull()
    expect(await listBackupLog(ctx)).toEqual([])
    expect(await automaticBackupNames(ctx)).toEqual(new Set())
  })

  it('keeps what was made, sent, failed and thinned out, and answers the questions the rules ask', async () => {
    const { ctx, tick } = await phone()
    const daily = backupFileName(ctx.now(), 'A')
    const id = await logBackup(ctx, { action: 'made', kind: 'daily', fileName: daily, bytes: 12_345 })
    tick(60_000)
    await logBackup(ctx, { action: 'failed', kind: 'manual', error: 'The phone is out of space.', userName: 'Sneha' })
    tick(60_000)
    const manual = backupFileName(ctx.now(), 'A')
    await logBackup(ctx, { action: 'made', kind: 'manual', fileName: manual, bytes: 12_400, userName: 'Sneha' })
    tick(60_000)
    await logBackup(ctx, { action: 'sent', fileName: manual, bytes: 12_400, userName: 'Sneha' })
    tick(60_000)
    await logBackup(ctx, { action: 'deleted', fileName: daily })

    const log = await listBackupLog(ctx)
    expect(log.map((e) => e.action)).toEqual(['deleted', 'sent', 'made', 'failed', 'made'])
    expect(log[4]).toEqual({ id, at: at(2026, 12, 29, 9).toISOString(), action: 'made', kind: 'daily', fileName: daily, bytes: 12_345, error: null, userName: null })
    expect(log[3]).toMatchObject({ action: 'failed', error: 'The phone is out of space.', fileName: null, bytes: null })

    expect(await lastBackup(ctx)).toMatchObject({ kind: 'manual', fileName: manual })
    expect(await lastBackup(ctx, ['daily', 'day_close'])).toMatchObject({ kind: 'daily', fileName: daily })
    expect(await lastBackup(ctx, ['before_restore'])).toBeNull()
    expect(await lastSentOffPhone(ctx)).toMatchObject({ action: 'sent', fileName: manual, at: at(2026, 12, 29, 9, 3).toISOString() })
    // Only the automatic ones are for thinning; the one made by hand is not among them.
    expect(await automaticBackupNames(ctx)).toEqual(new Set([daily]))

    expect(await listBackupLog(ctx, { limit: 2 })).toHaveLength(2)
    expect((await listBackupLog(ctx, { before: log[2].at })).map((e) => e.action)).toEqual(['failed', 'made'])
    expect((await listBackupLog(ctx, { action: 'made' })).map((e) => e.kind)).toEqual(['manual', 'daily'])

    // The rules, fed from the history: backed up today, sent today.
    expect(backupDue((await lastBackup(ctx))?.at ?? null, ctx.now())).toBe(false)
    expect(backupReminder((await lastSentOffPhone(ctx))?.at ?? null, ctx.now(), 7).remind).toBe(false)
    tick(8 * 86_400_000)
    expect(backupDue((await lastBackup(ctx))?.at ?? null, ctx.now())).toBe(true)
    expect(backupReminder((await lastSentOffPhone(ctx))?.at ?? null, ctx.now(), 7)).toEqual({ remind: true, daysSince: 8 })
  })
})

describe('the in-memory sink and source', () => {
  it('give back what was written, in the pieces asked for', async () => {
    const sink = memorySink()
    const piece = Uint8Array.of(1, 2, 3)
    await sink.write(piece)
    piece[0] = 9 // the sink keeps its own copy
    await sink.write(Uint8Array.of(4, 5))
    await sink.write(new Uint8Array(0))
    expect(sink.size).toBe(5)
    expect([...sink.bytes()]).toEqual([1, 2, 3, 4, 5])
    const source = memorySource(sink.bytes())
    expect([...(await source.read(2))]).toEqual([1, 2])
    expect([...(await source.read(0))]).toEqual([])
    expect([...(await source.read(10))]).toEqual([3, 4, 5])
    expect([...(await source.read(10))]).toEqual([])
  })
})
