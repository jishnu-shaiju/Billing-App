import { describe, expect, it } from 'vitest'
import { cardCode, parseCardCode } from '../src/loyaltyCard'

describe('loyalty card codes', () => {
  it('round-trips the customer id', () => {
    expect(cardCode(42)).toBe('CUST-000042')
    expect(parseCardCode('CUST-000042')).toBe(42)
    expect(parseCardCode(' cust-1234567 ')).toBe(1234567)
  })
  it('ignores anything else', () => {
    expect(parseCardCode('8901030865280')).toBeNull()
    expect(parseCardCode('CUST-000000')).toBeNull()
    expect(parseCardCode('CUST-12a')).toBeNull()
  })
})

describe('finding a customer by card code', async () => {
  const { customerMatches } = await import('../src/customerHealth')
  it('matches only that customer', () => {
    expect(customerMatches({ id: 42, name: 'Reena' }, 'CUST-000042')).toBe(true)
    expect(customerMatches({ id: 43, name: 'Reena' }, 'cust-000042')).toBe(false)
  })
})
