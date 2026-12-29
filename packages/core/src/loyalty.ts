import { toPaise } from './billing'

/*
 * Loyalty points, worked out the same way by the till and the main process.
 * Points are whole numbers. They are earned on the amount payable (after
 * discounts and points used) and spent as a bill discount.
 */

export interface LoyaltyConfig {
  enabled: boolean
  /** Points earned per ₹100 of bill. */
  earnPer100: number
  /** Rupees one point is worth when used. */
  pointValue: number
  /** Fewest points that can be used on one bill. */
  minRedeem: number
}

export const DEFAULT_LOYALTY: LoyaltyConfig = { enabled: false, earnPer100: 1, pointValue: 1, minRedeem: 0 }

/** Points earned on a bill of this amount (rounded down). */
export function pointsEarned(total: number, config: LoyaltyConfig): number {
  if (!config.enabled || !(config.earnPer100 > 0)) return 0
  // In paise, so ₹199.99 at 1 per ₹100 earns 1 point, not 1.9999 rounded up.
  return Math.max(Math.floor((toPaise(total) * config.earnPer100) / 10000 + 1e-9), 0)
}

/** Rupee value of points used. */
export function redeemValue(points: number, config: LoyaltyConfig): number {
  return toPaise(Math.max(Math.floor(points), 0) * config.pointValue) / 100
}

/**
 * Checks points to use on a bill. `available` is the customer's balance
 * (plus what this bill already used, when editing it). `payable` is the bill
 * before points. Returns an error message or null.
 */
export function redeemError(points: number, available: number, payable: number, config: LoyaltyConfig): string | null {
  if (!points) return null
  if (!config.enabled) return 'Loyalty points are turned off in Settings.'
  if (!Number.isInteger(points) || points < 0) return 'Points to use must be a whole number.'
  if (points > available) return `The customer has only ${available} points.`
  if (config.minRedeem > 0 && points < config.minRedeem) return `At least ${config.minRedeem} points must be used at a time.`
  if (toPaise(redeemValue(points, config)) > toPaise(payable)) return 'The points are worth more than the bill. Use fewer points.'
  return null
}

/** Most points that can be used on a bill (whole points, never worth more than the bill). */
export function maxRedeemable(available: number, payable: number, config: LoyaltyConfig): number {
  if (!config.enabled || !(config.pointValue > 0)) return 0
  const byBill = Math.floor(toPaise(payable) / toPaise(config.pointValue))
  const most = Math.max(Math.min(Math.floor(available), byBill), 0)
  return most < config.minRedeem ? 0 : most
}

/** The loyalty settings as a config (missing values get the defaults). */
export function loyaltyConfigFromSettings(settings: { loyaltyEnabled?: boolean; loyaltyEarnPer100?: number; loyaltyPointValue?: number; loyaltyMinRedeem?: number } | null | undefined): LoyaltyConfig {
  return {
    enabled: settings?.loyaltyEnabled === true,
    earnPer100: Number(settings?.loyaltyEarnPer100 ?? DEFAULT_LOYALTY.earnPer100) || 0,
    pointValue: Number(settings?.loyaltyPointValue) > 0 ? Number(settings?.loyaltyPointValue) : DEFAULT_LOYALTY.pointValue,
    minRedeem: Number(settings?.loyaltyMinRedeem) || 0,
  }
}

/** Shown in Settings: what a bill of `billAmount` earns, what those points are worth, and the share given back. */
export function loyaltyExample(config: LoyaltyConfig, billAmount = 1000): {
  billAmount: number
  points: number
  value: number
  /** Percent of the bill given back, e.g. 1 for 1%. */
  percentBack: number
  /** Bill total needed to earn the minimum points; null when there is no minimum or nothing is earned. */
  spendToRedeem: number | null
} {
  const points = pointsEarned(billAmount, { ...config, enabled: true })
  const value = redeemValue(points, config)
  const percentBack = billAmount > 0 ? Math.round((value / billAmount) * 10000) / 100 : 0
  const spendToRedeem = config.minRedeem > 0 && config.earnPer100 > 0 ? Math.ceil((config.minRedeem * 100) / config.earnPer100) : null
  return { billAmount, points, value, percentBack, spendToRedeem }
}

/** Above this share of the bill given back, Settings warns that loyalty is generous. */
export const LOYALTY_GENEROUS_PERCENT = 5
