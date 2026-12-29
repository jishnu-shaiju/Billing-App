import { roundMoney, roundQty } from './billing'

/*
 * Repacking: bulk stock (a sack of rice, a tin of oil) is split into smaller
 * packs sold as another product. The bulk goes down, the packs go up, and the
 * packs' cost is worked out from the bulk used, so spillage is part of the cost.
 */

export interface RepackInput {
  /** The bulk product used up. */
  sourceId: number
  /** The pack product made. */
  targetId: number
  /** How much of the bulk was used, in its own unit. */
  sourceQty: number
  /** How many packs were made. */
  packsMade: number
  /** How much bulk one pack holds, in the bulk's unit (0.5 for a 500 g pack of a Kg product); null if not given. */
  perPack: number | null
  /** Set the pack's cost price from this repack. */
  updateCost: boolean
  note: string | null
}

export interface Repack {
  id: number
  sourceId: number
  sourceName: string
  sourceUnit: string
  targetId: number
  targetName: string
  targetUnit: string
  sourceQty: number
  packsMade: number
  perPack: number | null
  lossQty: number
  costPerPack: number
  note: string | null
  by: string | null
  createdAt: string
  undoneAt: string | null
}

export const MAX_REPACK_QTY = 100_000
/** A pack count this much above what the bulk can fill is a typing mistake, not a rounding difference. */
const OVERFILL_TOLERANCE = 0.02

const positive = (value: unknown): number | null => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(number) && number > 0 && number <= MAX_REPACK_QTY ? roundQty(number) : null
}

/** How many packs the bulk can fill (whole packs); null without a pack size. */
export function expectedPacks(sourceQty: number, perPack: number | null): number | null {
  if (!perPack || perPack <= 0 || !(sourceQty > 0)) return null
  return Math.floor(roundQty(sourceQty / perPack) + 1e-9)
}

export interface RepackMath {
  /** Bulk used but not in any pack (spilled, left over); 0 without a pack size. */
  lossQty: number
  /** Loss as a share of the bulk used, 0–100. */
  lossPercent: number
  /** What one pack cost: the bulk used at its cost price, shared over the packs made. */
  costPerPack: number
  /** The pack's cost price afterwards: averaged with the packs already in stock. */
  newTargetCost: number
  /** Why this cannot be saved; null if fine. */
  problem: string | null
}

export function repackMath(input: {
  sourceQty: number
  packsMade: number
  perPack: number | null
  sourceCost: number
  targetCost: number
  targetStock: number
}): RepackMath {
  const { sourceQty, packsMade, perPack } = input
  let problem: string | null = null
  let lossQty = 0
  if (perPack && perPack > 0) {
    const inPacks = roundQty(packsMade * perPack)
    lossQty = roundQty(sourceQty - inPacks)
    if (lossQty < 0) {
      if (-lossQty > sourceQty * OVERFILL_TOLERANCE) problem = `${packsMade} packs need ${inPacks}, more than the ${sourceQty} used. Check the numbers.`
      lossQty = 0
    }
  }
  const cost = Number.isFinite(input.sourceCost) && input.sourceCost > 0 ? input.sourceCost : 0
  const costPerPack = packsMade > 0 ? roundMoney((sourceQty * cost) / packsMade) : 0
  const held = Math.max(0, input.targetStock)
  const oldCost = Number.isFinite(input.targetCost) && input.targetCost > 0 ? input.targetCost : 0
  // Packs already in stock keep their cost; with none (or no cost on record) the new cost stands alone.
  const newTargetCost = held > 0 && oldCost > 0 ? roundMoney((held * oldCost + packsMade * costPerPack) / (held + packsMade)) : costPerPack
  return {
    lossQty,
    lossPercent: sourceQty > 0 ? Math.round((lossQty / sourceQty) * 1000) / 10 : 0,
    costPerPack,
    newTargetCost,
    problem,
  }
}

/** What the page sent, checked; throws a message for the user. */
export function cleanRepack(input: unknown): RepackInput {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const sourceId = Number(value.sourceId)
  const targetId = Number(value.targetId)
  if (!Number.isInteger(sourceId) || sourceId <= 0) throw new Error('Choose the bulk product.')
  if (!Number.isInteger(targetId) || targetId <= 0) throw new Error('Choose the pack product.')
  if (sourceId === targetId) throw new Error('The bulk product and the pack product must be different.')
  const sourceQty = positive(value.sourceQty)
  if (sourceQty === null) throw new Error('Enter how much of the bulk was used.')
  const packsMade = positive(value.packsMade)
  if (packsMade === null) throw new Error('Enter how many packs were made.')
  const perPack = value.perPack === null || value.perPack === undefined || value.perPack === '' ? null : positive(value.perPack)
  if (value.perPack !== null && value.perPack !== undefined && value.perPack !== '' && perPack === null) throw new Error('The pack size must be above 0.')
  const note = typeof value.note === 'string' && value.note.trim() ? value.note.trim().slice(0, 150) : null
  return { sourceId, targetId, sourceQty, packsMade, perPack, updateCost: value.updateCost !== false, note }
}
