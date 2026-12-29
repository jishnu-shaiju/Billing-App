import { describe, expect, it } from 'vitest'
import { cleanVoucherIssue, makeVoucherCode, normalizeVoucherCode, voucherStatus, voucherUseError } from '../src/voucher'

const today = '2026-12-06'

describe('gift voucher codes', () => {
  it('normalizes typed or scanned codes and rejects others', () => {
    expect(normalizeVoucherCode('gv 7kq2 m9xa')).toBe('GV-7KQ2-M9XA')
    expect(normalizeVoucherCode('GV-7KQ2-M9XA')).toBe('GV-7KQ2-M9XA')
    expect(normalizeVoucherCode('GV-7KQ2-M9X0')).toBeNull() // 0 is not used in codes
    expect(normalizeVoucherCode('8901030865278')).toBeNull()
    expect(normalizeVoucherCode('')).toBeNull()
  })

  it('makes codes from the readable alphabet', () => {
    let n = 0
    const code = makeVoucherCode((max) => (n++) % max)
    expect(normalizeVoucherCode(code)).toBe(code)
  })
})

describe('issuing and using vouchers', () => {
  it('checks the value, count, payment, expiry and note', () => {
    expect(cleanVoucherIssue({ amount: '500', paidMethod: 'upi', expiresOn: '2027-06-30', note: ' Diwali ' }, today))
      .toEqual({ amount: 500, count: 1, paidMethod: 'upi', expiresOn: '2027-06-30', customerId: null, note: 'Diwali' })
    expect(() => cleanVoucherIssue({ amount: 5 }, today)).toThrow(/₹10 to/)
    expect(() => cleanVoucherIssue({ amount: 100, count: 51 }, today)).toThrow(/1 to 50/)
    expect(() => cleanVoucherIssue({ amount: 100, paidMethod: 'cheque' }, today)).toThrow(/paid for/)
    expect(() => cleanVoucherIssue({ amount: 100, expiresOn: '2026-12-01' }, today)).toThrow(/past/)
    expect(() => cleanVoucherIssue({ amount: 100, expiresOn: '2026-02-30' }, today)).toThrow(/not a valid/)
  })

  it('knows the status and what can be taken', () => {
    const voucher = { code: 'GV-AAAA-BBBB', balance: 300, status: 'active', expiresOn: '2026-12-31' }
    expect(voucherStatus(voucher, today)).toBe('active')
    expect(voucherStatus(voucher, '2027-01-01')).toBe('expired')
    expect(voucherStatus({ ...voucher, balance: 0 }, today)).toBe('used')
    expect(voucherStatus({ ...voucher, status: 'void' }, today)).toBe('void')
    expect(voucherUseError(voucher, 300, today)).toBeNull()
    expect(voucherUseError(voucher, 300.01, today)).toMatch(/only ₹300.00 left/)
    expect(voucherUseError(voucher, 0, today)).toMatch(/Enter the amount/)
    expect(voucherUseError(voucher, 10, '2027-01-01')).toMatch(/expired/)
  })
})
