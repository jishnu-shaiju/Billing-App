import { describe, expect, it } from 'vitest'
import { cleanEmail, cleanPhone, customerIssues, customerMatches, customerNeedsAttention, daysSince, duplicateKeys, isWalkIn, lastVisitText, overLimitBy, phoneOwner } from '../src/customerHealth'

describe('cleanPhone', () => {
  it('keeps 10-digit mobiles and drops +91, 91 and 0 in front', () => {
    expect(cleanPhone('98200 02222').phone).toBe('9820002222')
    expect(cleanPhone('+91 98200-02222').phone).toBe('9820002222')
    expect(cleanPhone('919820002222').phone).toBe('9820002222')
    expect(cleanPhone('09820002222').phone).toBe('9820002222')
  })
  it('keeps landlines with the STD code', () => {
    expect(cleanPhone('0484 2345678').phone).toBe('04842345678')
  })
  it('allows empty and refuses everything else', () => {
    expect(cleanPhone('')).toEqual({ phone: null })
    expect(cleanPhone('12345').error).toBeTruthy()
    expect(cleanPhone('5820002222').error).toBeTruthy()
    expect(cleanPhone('98200abc22').error).toBeTruthy()
  })
})

describe('cleanEmail', () => {
  it('allows empty and full addresses only', () => {
    expect(cleanEmail('')).toEqual({ email: null })
    expect(cleanEmail(' Reena@Example.com ').email).toBe('reena@example.com')
    expect(cleanEmail('jhkjshjkd').error).toBeTruthy()
    expect(cleanEmail('a@b').error).toBeTruthy()
    expect(cleanEmail('a b@c.com').error).toBeTruthy()
  })
})

describe('customer problems', () => {
  const list = [
    { id: 1, name: 'ammu', phone: '8086734078', email: 'jhkjshjkd', creditLimit: 20, outstandingBalance: 30 },
    { id: 2, name: 'Ammu ', phone: '7594078114', creditLimit: 0, outstandingBalance: 0 },
    { id: 3, name: 'jishnu', phone: '+91 80867 34078', email: 'fdfd', creditLimit: 0, outstandingBalance: 0 },
    { id: 4, name: 'Walk-in Customer', creditLimit: 0, outstandingBalance: 0 },
    { id: 5, name: 'Reena', phone: '9820002222', email: 'r@example.com', creditLimit: 10000, outstandingBalance: 1069.5 },
  ]
  const dup = duplicateKeys(list)
  const codes = (index: number) => customerIssues(list[index], dup).map((issue) => issue.code)

  it('finds the same name and the same phone (written differently)', () => {
    expect(codes(0)).toEqual(['over-limit', 'duplicate-name', 'phone-shared', 'bad-email'])
    expect(codes(1)).toEqual(['duplicate-name'])
    expect(codes(2)).toEqual(['phone-shared', 'bad-email'])
  })
  it('leaves the walk-in stand-in and a clean customer alone', () => {
    expect(isWalkIn('Walk-in Customer')).toBe(true)
    expect(codes(3)).toEqual([])
    expect(codes(4)).toEqual([])
    expect(customerNeedsAttention(customerIssues(list[4], dup))).toBe(false)
  })
  it('works out how far over the credit limit', () => {
    expect(overLimitBy(list[0])).toBe(10)
    expect(overLimitBy({ id: 8, name: 'no limit set', creditLimit: 0, outstandingBalance: 300 })).toBe(0)
    expect(overLimitBy(list[4])).toBe(0)
    expect(overLimitBy({ id: 9, name: 'x', creditLimit: 500, outstandingBalance: 650.25 })).toBe(150.25)
  })
  it('finds who else uses a phone number', () => {
    expect(phoneOwner(list, '80867 34078', 1)?.id).toBe(3)
    expect(phoneOwner(list, '9999999999')).toBeNull()
  })
})

describe('last visit', () => {
  const today = new Date(2026, 11, 6)
  it('counts whole days', () => {
    expect(daysSince('2026-12-06 09:00:00', today)).toBe(0)
    expect(daysSince('2026-11-26', today)).toBe(10)
    expect(daysSince(null, today)).toBeNull()
  })
  it('says it in words', () => {
    expect(lastVisitText('2026-12-06', today)).toBe('Today')
    expect(lastVisitText('2026-12-05', today)).toBe('Yesterday')
    expect(lastVisitText('2026-10-26', today)).toBe('41 days ago')
    expect(lastVisitText('2026-09-01', today)).toBe('3 months ago')
    expect(lastVisitText(undefined, today)).toBe('Never')
  })
})

describe('customer search', () => {
  const reena = { id: 1, name: 'Reena Patel', phone: '9820002222', email: 'reena@example.com', gstNumber: '32ABCDE1234F1Z5', area: 'MG Road', notes: 'Prefers brown bread' }
  it('finds by phone written any way, or by the last digits', () => {
    expect(customerMatches(reena, '+91 98200-02222')).toBe(true)
    expect(customerMatches(reena, '2222')).toBe(true)
    expect(customerMatches(reena, '1111')).toBe(false)
  })
  it('finds by name, GSTIN, area, email and notes', () => {
    expect(customerMatches(reena, 'patel')).toBe(true)
    expect(customerMatches(reena, '32abcde')).toBe(true)
    expect(customerMatches(reena, 'mg road')).toBe(true)
    expect(customerMatches(reena, 'brown')).toBe(true)
    expect(customerMatches(reena, 'xyz')).toBe(false)
  })
})
