import { describe, expect, it } from 'vitest'
import { financialYearCode, formatInvoiceNumber, invoicePrefixError, normalizeInvoicePrefix, usableInvoicePrefix } from '../src/billNumber'

describe('bill numbers', () => {
  it('works out the financial year (April to March)', () => {
    expect(financialYearCode(new Date(2026, 2, 31))).toBe('2526')
    expect(financialYearCode(new Date(2026, 3, 1))).toBe('2627')
    expect(financialYearCode(new Date(2099, 11, 1))).toBe('9900')
  })

  it('checks the prefix', () => {
    expect(invoicePrefixError('INV')).toBeNull()
    expect(invoicePrefixError(' ks 1 ')).toBeNull()
    expect(invoicePrefixError('')).toMatch(/Enter a prefix/)
    expect(invoicePrefixError('A-B')).toMatch(/letters and digits/)
    expect(invoicePrefixError('ABCDEF')).toMatch(/at most 5/)
    expect(normalizeInvoicePrefix(' ks 1 ')).toBe('KS1')
  })

  it('formats numbers within the 16 characters GST allows', () => {
    expect(formatInvoiceNumber('KS', '2627', 42)).toBe('KS-2627-00042')
    expect(formatInvoiceNumber('ABCDE', '2627', 99999).length).toBeLessThanOrEqual(16)
    expect(usableInvoicePrefix('bad/one')).toBe('INV')
  })
})
