import { describe, expect, it } from 'vitest'
import { describeSettingsChanges, parseSettingsChanges } from '../src/settingsChanges'

describe('describeSettingsChanges', () => {
  it('lists changed settings in words', () => {
    const changes = describeSettingsChanges(
      { storeName: 'Krishna Store', roundOff: true, receiptLanguage: 'both', defaultGstSlab: 5 },
      { storeName: 'Krishna Stores', roundOff: false, receiptLanguage: 'en', defaultGstSlab: 5 },
    )
    expect(changes).toEqual([
      { field: 'storeName', label: 'Store name', from: 'Krishna Store', to: 'Krishna Stores', was: 'Krishna Store' },
      { field: 'roundOff', label: 'Round off', from: 'on', to: 'off', was: true },
      { field: 'receiptLanguage', label: 'Receipt language', from: 'English + Malayalam', to: 'English', was: 'both' },
    ])
  })

  it('treats empty, missing and null as the same, and numbers as their text', () => {
    expect(describeSettingsChanges({ phone: '', address: undefined, defaultGstSlab: 5 }, { phone: undefined, address: '', defaultGstSlab: 5 })).toEqual([])
    expect(describeSettingsChanges({ gstNumber: undefined }, { gstNumber: '27AAPFU0939F1ZV' })[0]).toMatchObject({ from: '(empty)', to: '27AAPFU0939F1ZV' })
  })

  it('does not put file paths or very long text in the log', () => {
    const [logo] = describeSettingsChanges({ logoPath: '/a/logo-1.png' }, { logoPath: '/a/logo-2.png' })
    expect(logo).toMatchObject({ label: 'Logo', from: 'a logo', to: 'a new logo' })
    const [footer] = describeSettingsChanges({}, { receiptFooter: 'x'.repeat(200) })
    expect(footer.to.length).toBeLessThanOrEqual(60)
  })

  it('ignores updatedAt and the id', () => {
    expect(describeSettingsChanges({ id: 1, updatedAt: 'a' }, { id: 2, updatedAt: 'b' })).toEqual([])
  })
})

describe('parseSettingsChanges', () => {
  it('reads back what was logged, and gives null for old entries', () => {
    const logged = JSON.stringify({ changes: describeSettingsChanges({ cashDrawer: false }, { cashDrawer: true }) })
    expect(parseSettingsChanges(logged)).toEqual([{ field: 'cashDrawer', label: 'Cash drawer', from: 'off', to: 'on', was: false }])
    expect(parseSettingsChanges(JSON.stringify({ updated: { storeName: 'x' } }))).toBeNull()
    expect(parseSettingsChanges('not json')).toBeNull()
  })
})

describe('settings dates', async () => {
  const { formatLastLogin } = await import('../src/settingsDates')
  it('says when a user last signed in', () => {
    const now = new Date(2026, 11, 6, 12, 0)
    expect(formatLastLogin(null, now)).toBe('Never')
    expect(formatLastLogin(new Date(2026, 11, 6, 9, 5).toISOString(), now)).toMatch(/^Today 09:05$/)
    expect(formatLastLogin(new Date(2026, 11, 5, 18, 0).toISOString(), now)).toMatch(/^Yesterday/)
    expect(formatLastLogin(new Date(2026, 11, 2).toISOString(), now)).toBe('4 days ago')
  })
})

describe('putting a setting back from the history', () => {
  it('keeps the stored old value with each change, except for the logo', async () => {
    const { describeSettingsChanges, parseSettingsChanges } = await import('../src/settingsChanges')
    const changes = describeSettingsChanges(
      { roundOff: false, lowStockThresholdDefault: 10, receiptFooter: '', logoPath: '' },
      { roundOff: true, lowStockThresholdDefault: 5, receiptFooter: 'Thank you', logoPath: '/x.png' },
    )
    const byField = Object.fromEntries(changes.map((change) => [change.field, change]))
    expect(byField.roundOff.was).toBe(false)
    expect(byField.lowStockThresholdDefault.was).toBe(10)
    expect(byField.receiptFooter.was).toBeNull()
    expect('was' in byField.logoPath).toBe(false)
    // Through the activity log and back.
    const read = parseSettingsChanges(JSON.stringify({ changes }))!
    expect(read.find((change) => change.field === 'lowStockThresholdDefault')?.was).toBe(10)
    expect(parseSettingsChanges(JSON.stringify({ changes: [{ field: 'roundOff', label: 'Round off', from: 'off', to: 'on', was: { evil: 1 } }] }))![0]).not.toHaveProperty('was')
  })

  it('gives the value to put back only when it is safe', async () => {
    const { restorableValue } = await import('../src/settingsChanges')
    const change = (field: string, was?: string | number | boolean | null) => ({ field, label: field, from: '', to: '', ...(was === undefined ? {} : { was }) })
    expect(restorableValue(change('lowStockThresholdDefault', 10), { lowStockThresholdDefault: 5 })).toEqual({ field: 'lowStockThresholdDefault', value: 10 })
    expect(restorableValue(change('receiptFooter', null), { receiptFooter: 'Thank you' })).toEqual({ field: 'receiptFooter', value: '' })
    // An old save without the stored value, an unknown or untracked field, the logo, and a value of the wrong kind.
    expect(restorableValue(change('lowStockThresholdDefault'), { lowStockThresholdDefault: 5 })).toBeUndefined()
    expect(restorableValue(change('passwordHash', 'x'), {})).toBeUndefined()
    expect(restorableValue(change('logoPath', '/old.png'), {})).toBeUndefined()
    expect(restorableValue(change('lowStockThresholdDefault', 'ten'), { lowStockThresholdDefault: 5 })).toBeUndefined()
  })
})
