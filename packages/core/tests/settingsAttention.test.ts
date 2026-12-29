import { describe, expect, it } from 'vitest'
import { attentionItems, setupProgress, setupSteps } from '../src/settingsAttention'
import type { HealthItem } from '../src/health'

const health: HealthItem[] = [
  { id: 'database', status: 'ok', title: 'Shop data', detail: 'fine' },
  { id: 'printer', status: 'warn', title: 'Receipt printer', detail: 'No printer is chosen.', fix: 'Choose one.' },
  { id: 'offsite', status: 'bad', title: 'Backup copy outside this computer', detail: 'Never copied.' },
  { id: 'disk', status: 'info', title: 'Disk space', detail: 'unknown' },
  { id: 'somethingNew', status: 'warn', title: 'New check', detail: 'x' },
]

describe('settings: what needs a look', () => {
  it('lists problems before warnings, each with the tab that fixes it', () => {
    const list = attentionItems(health, [])
    expect(list.map((item) => [item.id, item.status, item.tab])).toEqual([
      ['offsite', 'bad', 'security'],
      ['printer', 'warn', 'receipt'],
      ['somethingNew', 'warn', 'health'],
    ])
    expect(list[1].detail).toBe('No printer is chosen. Choose one.')
  })

  it('counts active users who still must change their password', () => {
    const users = [
      { role: 'Cashier', active: true, mustChangePassword: true },
      { role: 'Manager', active: true, mustChangePassword: true },
      { role: 'Cashier', active: false, mustChangePassword: true },
      { role: 'Admin', active: true, mustChangePassword: false },
    ]
    expect(attentionItems([], users)).toEqual([{ id: 'users', status: 'warn', title: '', detail: '', tab: 'users', count: 2 }])
    expect(attentionItems([], [users[3]])).toEqual([])
  })
})

describe('settings: set-up list for a new shop', () => {
  const admin = { role: 'Admin', active: true, lastLoginAt: '2026-12-25T10:00:00Z' }
  it('starts with nothing done', () => {
    const steps = setupSteps({ storeName: 'My Store', backupCopied: false, users: [admin, { role: 'Cashier', active: true, lastLoginAt: null }] })
    expect(steps.map((step) => step.done)).toEqual([false, false, false, false, false])
    expect(setupProgress(steps)).toEqual({ done: 0, total: 4, complete: false })
  })

  it('is complete without the optional UPI step', () => {
    const steps = setupSteps({
      storeName: 'Krishna Hotel', phone: '8593961438', printerName: 'EPSON', backupCopied: true,
      users: [admin, { role: 'Cashier', active: true, lastLoginAt: '2026-12-24T10:00:00Z' }],
    })
    expect(steps.find((step) => step.id === 'upi')).toMatchObject({ done: false, optional: true })
    expect(setupProgress(steps)).toEqual({ done: 4, total: 4, complete: true })
  })

  it('does not count a store name without a phone or address, or a staff login that is switched off', () => {
    const steps = setupSteps({ storeName: 'Krishna Hotel', backupCopied: false, users: [admin, { role: 'Cashier', active: false, lastLoginAt: '2026-12-24T10:00:00Z' }] })
    expect(steps[0].done).toBe(false)
    expect(steps[2].done).toBe(false)
  })
})
