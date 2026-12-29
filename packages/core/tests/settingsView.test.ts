import { describe, expect, it } from 'vitest'
import {
  SETTING_DEFAULTS, autoLockText, copiesText, countChanges, defaultText, differsFromDefault, discountApprovalExample, gstExample, roundOffExample, searchSettings,
} from '../src/settingsView'

describe('defaults', () => {
  it('knows when a value differs from the default', () => {
    expect(differsFromDefault('invoicePrefix', 'INV')).toBe(false)
    expect(differsFromDefault('invoicePrefix', 'SM')).toBe(true)
    expect(differsFromDefault('roundOff', true)).toBe(false)
    expect(differsFromDefault('roundOff', false)).toBe(true)
    expect(differsFromDefault('expiryAlertDays', 30)).toBe(false)
    expect(differsFromDefault('expiryAlertDays', 15)).toBe(true)
    expect(differsFromDefault('expiryAlertDays', NaN)).toBe(true)
    expect(differsFromDefault('expiryAlertDays', undefined)).toBe(false)
    // No default for the store name.
    expect(differsFromDefault('storeName', 'Anything')).toBe(false)
  })

  it('writes the default for people', () => {
    expect(defaultText('roundOff')).toBe('On')
    expect(defaultText('cashDrawer')).toBe('Off')
    expect(defaultText('expiryAlertDays', 'days')).toBe('30 days')
    expect(defaultText('voidApprovalAmount', '₹')).toBe(`₹${Number(SETTING_DEFAULTS.voidApprovalAmount).toLocaleString('en-IN')}`)
    expect(defaultText('storeName')).toBeNull()
  })
})

describe('changes and search', () => {
  it('counts changed values, treating missing, null and empty alike', () => {
    expect(countChanges({ a: 1, b: '', c: 'x', updatedAt: '1' }, { a: 1, b: null, c: 'y', updatedAt: '2' } as never)).toBe(1)
    expect(countChanges({ a: 1 }, null)).toBe(0)
    expect(countChanges({ a: 1, d: 5 }, { a: 2 })).toBe(2)
  })

  it('finds settings by label or extra words, label matches first', () => {
    expect(searchSettings('printer')[0].key).toBe('printerName')
    expect(searchSettings('gstin').map((e) => e.key)).toContain('gstNumber')
    expect(searchSettings('upi qr').map((e) => e.key)).toContain('receiptUpiQr')
    expect(searchSettings('  ')).toEqual([])
    expect(searchSettings('zzzz')).toEqual([])
  })
})

describe('examples', () => {
  it('describe what a setting does', () => {
    expect(roundOffExample(true)).toContain('becomes ₹123')
    expect(roundOffExample(false)).toContain('stays ₹123.45')
    expect(gstExample(0)).toContain('no GST')
    expect(gstExample(5)).toContain('₹4.76')
    expect(discountApprovalExample(5)).toContain('₹50')
    expect(discountApprovalExample(0)).toContain('any bill discount')
    expect(autoLockText(0)).toContain('never')
    expect(autoLockText(60)).toContain('1 hour')
    expect(autoLockText(5)).toContain('5 minutes')
    expect(copiesText(2, 58)).toBe('Two receipts on 58 mm paper for each sale.')
  })
})

describe('users table', () => {
  it('sorts by last sign-in, role or name; never signed in is the oldest', async () => {
    const { sortUsers } = await import('../src/settingsView')
    const users = [
      { fullName: 'Biju', role: 'Cashier', lastLoginAt: '2026-12-20 10:00:00' },
      { fullName: 'anu', role: 'Manager', lastLoginAt: null },
      { fullName: 'Chitra', role: 'Admin', lastLoginAt: '2026-12-25T09:00:00.000Z' },
      { fullName: 'Deepa', role: 'Cashier', lastLoginAt: undefined },
    ]
    expect(sortUsers(users, 'lastLogin', true).map((u) => u.fullName)).toEqual(['Chitra', 'Biju', 'anu', 'Deepa'])
    expect(sortUsers(users, 'lastLogin', false).map((u) => u.fullName)).toEqual(['anu', 'Deepa', 'Biju', 'Chitra'])
    expect(sortUsers(users, 'role', false).map((u) => u.fullName)).toEqual(['Chitra', 'anu', 'Biju', 'Deepa'])
    expect(sortUsers(users, 'name', false).map((u) => u.fullName)).toEqual(['anu', 'Biju', 'Chitra', 'Deepa'])
    expect(users[0].fullName).toBe('Biju')
  })
})
