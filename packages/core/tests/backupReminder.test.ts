import { describe, expect, it } from 'vitest'
import { backupReminderState, backupReminderText } from '../src/backupReminder'

describe('backup reminder', () => {
  const now = new Date('2026-12-06T12:00:00Z')
  it('is due when nothing was ever copied off the computer', () => {
    expect(backupReminderState(null, 7, now)).toEqual({ overdue: true, daysSinceExport: null })
    expect(backupReminderText({ daysSinceExport: null })).toMatch(/yet/)
  })
  it('is due once the days have passed', () => {
    expect(backupReminderState('2026-11-30T12:00:00Z', 7, now)).toEqual({ overdue: false, daysSinceExport: 6 })
    expect(backupReminderState('2026-11-29T12:00:00Z', 7, now)).toEqual({ overdue: true, daysSinceExport: 7 })
    expect(backupReminderText({ daysSinceExport: 7 })).toBe('No backup has been copied off this computer for 7 days.')
  })
  it('never reminds when turned off', () => {
    expect(backupReminderState(null, 0, now).overdue).toBe(false)
  })
})
