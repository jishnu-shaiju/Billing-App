import { describe, expect, it } from 'vitest'
import { agoText, healthItems, sizeText, worstStatus, type HealthFacts } from '../src/health'

const NOW = new Date('2026-12-22T15:00:00')
const good: HealthFacts = {
  at: NOW.toISOString(),
  appVersion: '1.0.0',
  database: { ok: true, problem: '', sizeBytes: 12 * 1024 * 1024, schemaVersion: 72, expectedSchema: 72 },
  freeBytes: 80 * 1024 ** 3,
  backup: { lastLocalAt: '2026-12-22T09:00:00', lastAutomaticError: null, lastOffsiteAt: '2026-12-20T09:00:00', reminderDays: 7, secondFolder: null, secondReachable: null, secondLastOk: null },
  printer: { setting: 'EPSON-TM', state: 'installed', installed: ['EPSON-TM'] },
  scale: { barcodes: true, serialPorts: 1 },
  mode: 'main',
  counters: { enabled: false, running: false, port: 47821, error: null, list: [] },
  phones: { enabled: true, running: true, port: 47822, error: null, list: [{ name: 'Ravi phone', lastSeenAt: '2026-12-22T10:00:00', connected: true, active: true }], appFile: '1.1 (2)' },
  cashDay: { open: true, openedAt: '2026-12-22T08:30:00' },
  shop: { name: 'Shop', gstin: '', gstinProblem: null },
}
const status = (facts: HealthFacts) => Object.fromEntries(healthItems(facts, NOW).map((item) => [item.id, item.status]))

describe('health check', () => {
  it('says all is working when it is', () => {
    const items = healthItems(good, NOW)
    expect(status(good)).toEqual({ database: 'ok', disk: 'ok', backup: 'ok', offsite: 'ok', printer: 'ok', scale: 'info', counters: 'info', phones: 'ok', cashDay: 'ok', shop: 'ok' })
    expect(worstStatus(items)).toBe('ok')
    expect(items.find((item) => item.id === 'phones')!.detail).toContain('Ravi phone: connected now')
    expect(items.find((item) => item.id === 'phones')!.detail).toContain('1.1 (2)')
    expect(items.every((item) => !item.fix)).toBe(true)
  })

  it('marks what is broken and says what to do', () => {
    const bad: HealthFacts = {
      ...good,
      database: { ...good.database, ok: false, problem: 'row 5 missing from index' },
      freeBytes: 300 * 1024 ** 2,
      backup: { ...good.backup, lastLocalAt: null, lastOffsiteAt: null },
      printer: { setting: 'OLD-PRINTER', state: 'missing', installed: ['EPSON-TM', 'PDF'] },
      phones: { ...good.phones, running: false, error: 'port in use' },
      cashDay: { open: true, openedAt: '2026-12-20T08:30:00' },
      shop: { name: 'Shop', gstin: '32XX', gstinProblem: 'It must have 15 letters and digits.' },
    }
    expect(status(bad)).toEqual({ database: 'bad', disk: 'bad', backup: 'bad', offsite: 'bad', printer: 'bad', scale: 'info', counters: 'info', phones: 'bad', cashDay: 'warn', shop: 'warn' })
    const items = healthItems(bad, NOW)
    expect(worstStatus(items)).toBe('bad')
    expect(items.find((item) => item.id === 'printer')!.fix).toContain('EPSON-TM, PDF')
    expect(items.find((item) => item.id === 'cashDay')!.detail).toContain('2 days ago')
    expect(items.filter((item) => item.status === 'bad' || item.status === 'warn').every((item) => Boolean(item.fix))).toBe(true)
  })

  it('warns about an old backup, a second folder that is away and links not seen for a week', () => {
    const facts: HealthFacts = {
      ...good,
      freeBytes: 3 * 1024 ** 3,
      backup: { ...good.backup, lastLocalAt: '2026-12-15T09:00:00', secondFolder: '/media/usb/pos', secondReachable: false },
      printer: { setting: '', state: 'none', installed: [] },
      counters: { enabled: true, running: true, port: 47821, error: null, list: [{ name: 'Counter 2', lastSeenAt: '2026-12-01T10:00:00', connected: false, active: true }, { name: 'Old', lastSeenAt: null, connected: false, active: false }] },
    }
    expect(status(facts)).toMatchObject({ disk: 'warn', backup: 'warn', offsite: 'warn', printer: 'warn', counters: 'warn' })
    const counters = healthItems(facts, NOW).find((item) => item.id === 'counters')!
    expect(counters.fix).toContain('Counter 2')
    expect(counters.detail).not.toContain('Old')
    expect(worstStatus(healthItems(facts, NOW))).toBe('warn')
  })

  it('writes sizes and ages plainly', () => {
    expect(sizeText(1536 * 1024 ** 2)).toBe('1.5 GB')
    expect(sizeText(12 * 1024 ** 2)).toBe('12 MB')
    expect(agoText('2026-12-22T00:10:00', NOW)).toBe('today')
    expect(agoText('2026-12-21T23:50:00', NOW)).toBe('yesterday')
    expect(agoText(null, NOW)).toBe('never')
  })
})
