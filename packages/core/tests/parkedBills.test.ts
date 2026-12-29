import { describe, expect, it } from 'vitest'
import { isParkedReference, newParkReference, parkedFor, parkedLabel } from '../src/parkedBills'

describe('parked bills', () => {
  it('makes and recognises PARK- references', () => {
    const reference = newParkReference(new Date('2026-12-06T10:00:00Z'))
    expect(reference).toMatch(/^PARK-[0-9A-Z]+$/)
    expect(isParkedReference(reference)).toBe(true)
    expect(isParkedReference('HOLD-1')).toBe(false)
    expect(isParkedReference(undefined)).toBe(false)
  })
  it('labels a tab by customer, or Bill n for walk-ins', () => {
    expect(parkedLabel({ customerName: 'Sunil Kumar' }, 0)).toBe('Sunil Kumar')
    expect(parkedLabel({ customerName: 'Walk-in Customer' }, 1)).toBe('Bill 2')
    expect(parkedLabel({}, 2)).toBe('Bill 3')
  })
  it('says how long ago it was parked', () => {
    const now = new Date('2026-12-06T11:10:00Z')
    expect(parkedFor('2026-12-06T11:06:00Z', now)).toBe('4 min')
    expect(parkedFor('2026-12-06T10:05:00Z', now)).toBe('1 h 5 min')
    expect(parkedFor('2026-12-06T11:20:00Z', now)).toBe('0 min')
    expect(parkedFor('2026-12-06 11:00:00', now)).toBe('10 min') // SQLite UTC time
  })
})
