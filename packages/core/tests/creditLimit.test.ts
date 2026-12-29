import { describe, expect, it } from 'vitest'
import { creditCheck, creditSummary } from '../src/creditLimit'

describe('creditCheck', () => {
  it('leaves customers with no limit set alone', () => {
    expect(creditCheck({ creditLimit: 0, outstandingBalance: 300 }, 500)).toMatchObject({ limit: 0, after: 800, overBy: 0, overLimit: false })
  })
  it('allows a bill up to the limit and flags one beyond it', () => {
    expect(creditCheck({ creditLimit: 1000, outstandingBalance: 600 }, 400).overLimit).toBe(false)
    expect(creditCheck({ creditLimit: 1000, outstandingBalance: 600 }, 400.01)).toMatchObject({ after: 1000.01, overBy: 0.01, overLimit: true })
  })
  it('never blocks a bill paid in full, even for a customer already over', () => {
    expect(creditCheck({ creditLimit: 500, outstandingBalance: 900 }, 0).overLimit).toBe(false)
  })
  it('treats missing or bad numbers as zero', () => {
    expect(creditCheck(null, 100)).toMatchObject({ limit: 0, owes: 0, after: 100, overLimit: false })
    expect(creditCheck({ creditLimit: Number.NaN, outstandingBalance: -5 }, 10)).toMatchObject({ limit: 0, owes: 0 })
  })
})

describe('creditSummary', () => {
  it('says where the customer stands', () => {
    expect(creditSummary(creditCheck({ creditLimit: 0, outstandingBalance: 0 }, 0))).toBe('No credit limit set')
    expect(creditSummary(creditCheck({ creditLimit: 10000, outstandingBalance: 1069.5 }, 430.5))).toBe('Owes ₹1,069.50 of ₹10,000.00 limit · after this bill ₹1,500.00')
    expect(creditSummary(creditCheck({ creditLimit: 1000, outstandingBalance: 900 }, 200))).toContain('(₹100.00 over the limit)')
  })
})
