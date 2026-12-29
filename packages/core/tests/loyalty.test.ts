import { describe, expect, it } from 'vitest'
import { maxRedeemable, pointsEarned, redeemError, redeemValue, type LoyaltyConfig } from '../src/loyalty'

const config: LoyaltyConfig = { enabled: true, earnPer100: 1, pointValue: 1, minRedeem: 10 }

describe('loyalty points', () => {
  it('earns whole points on the bill, rounded down', () => {
    expect(pointsEarned(199.99, config)).toBe(1)
    expect(pointsEarned(200, config)).toBe(2)
    expect(pointsEarned(1000, { ...config, earnPer100: 2.5 })).toBe(25)
    expect(pointsEarned(1000, { ...config, enabled: false })).toBe(0)
  })

  it('values points used', () => {
    expect(redeemValue(50, config)).toBe(50)
    expect(redeemValue(50, { ...config, pointValue: 0.25 })).toBe(12.5)
  })

  it('refuses more points than held, below the minimum, fractions, or worth more than the bill', () => {
    expect(redeemError(0, 0, 100, config)).toBeNull()
    expect(redeemError(20, 100, 100, config)).toBeNull()
    expect(redeemError(150, 100, 500, config)).toMatch(/only 100 points/)
    expect(redeemError(5, 100, 100, config)).toMatch(/At least 10/)
    expect(redeemError(10.5, 100, 100, config)).toMatch(/whole number/)
    expect(redeemError(80, 100, 50, config)).toMatch(/worth more than the bill/)
    expect(redeemError(20, 100, 100, { ...config, enabled: false })).toMatch(/turned off/)
  })

  it('the most that can be used is limited by the balance and the bill', () => {
    expect(maxRedeemable(100, 45.5, config)).toBe(45)
    expect(maxRedeemable(30, 500, config)).toBe(30)
    expect(maxRedeemable(5, 500, config)).toBe(0) // below the minimum
  })
})

describe('loyalty example in Settings', async () => {
  const { loyaltyExample, LOYALTY_GENEROUS_PERCENT } = await import('../src/loyalty')
  it('shows what a ₹1,000 bill earns and gives back', () => {
    expect(loyaltyExample({ enabled: true, earnPer100: 1, pointValue: 1, minRedeem: 50 })).toEqual({ billAmount: 1000, points: 10, value: 10, percentBack: 1, spendToRedeem: 5000 })
    expect(loyaltyExample({ enabled: false, earnPer100: 0, pointValue: 1, minRedeem: 0 })).toMatchObject({ points: 0, percentBack: 0, spendToRedeem: null })
  })
  it('flags generous settings', () => {
    expect(loyaltyExample({ enabled: true, earnPer100: 10, pointValue: 1, minRedeem: 0 }).percentBack).toBeGreaterThan(LOYALTY_GENEROUS_PERCENT)
  })
})
