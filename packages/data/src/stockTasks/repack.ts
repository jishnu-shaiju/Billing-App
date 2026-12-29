import { MAX_REPACK_QTY, repackMath } from '@shop/core/repack'
import { logActivity } from '../activity'
import { inTransaction, insertRow, ShopError, text, updateRow, type Actor, type Ctx } from '../context'
import { addStockMovement } from '../stock'
import { fromMilli, fromPaise, toMilli, toPaise } from '../units'
import { productBasics } from './common'

/*
 * Repacking: bulk stock (a sack of rice) is split into packs sold as another
 * product. The bulk goes down and the packs go up in one transaction, and the
 * pack's purchase price is worked out from the bulk used, so what was spilled
 * is part of the cost. Undoing writes the opposite movements; nothing is removed.
 */

export interface RepackInput {
  /** The bulk product used up. */
  sourceId: string
  /** The pack product made. */
  targetId: string
  /** How much of the bulk was used, in its own unit. */
  sourceQty: number
  packsMade: number
  /** How much bulk one pack holds (0.5 for a 500 g pack of a Kg product). Without it no loss is worked out. */
  perPack?: number | null
  /** Set the pack's purchase price from this repack. On unless false. */
  updateCost?: boolean
  note?: string | null
}

export interface RepackRecord {
  id: string
  sourceId: string
  sourceName: string
  sourceUnit: string
  targetId: string
  targetName: string
  targetUnit: string
  sourceQty: number
  packsMade: number
  perPack: number | null
  /** Bulk used that is in no pack. */
  lossQty: number
  costPerPack: number
  /** The pack's purchase price this repack set; null when it was left alone. */
  newCost: number | null
  note: string | null
  userName: string | null
  at: string
  undoneAt: string | null
}

interface Row {
  id: string; source_product_id: string; source_name: string; source_unit: string; target_product_id: string; target_name: string; target_unit: string
  source_m: number; packs_m: number; per_pack_m: number | null; loss_m: number; cost_per_pack_paise: number; old_cost_paise: number | null; new_cost_paise: number | null
  note: string | null; user_name: string | null; at: string; undone_at: string | null
}

const SELECT = `SELECT r.id, r.source_product_id, s.name AS source_name, s.unit AS source_unit, r.target_product_id, t.name AS target_name, t.unit AS target_unit,
  r.source_m, r.packs_m, r.per_pack_m, r.loss_m, r.cost_per_pack_paise, r.old_cost_paise, r.new_cost_paise, r.note, r.user_name, r.at, r.undone_at
  FROM repacks r JOIN products s ON s.id = r.source_product_id JOIN products t ON t.id = r.target_product_id`

const toRepack = (r: Row): RepackRecord => ({
  id: r.id, sourceId: r.source_product_id, sourceName: r.source_name, sourceUnit: r.source_unit, targetId: r.target_product_id, targetName: r.target_name, targetUnit: r.target_unit,
  sourceQty: fromMilli(r.source_m), packsMade: fromMilli(r.packs_m), perPack: r.per_pack_m === null ? null : fromMilli(r.per_pack_m), lossQty: fromMilli(r.loss_m), costPerPack: fromPaise(r.cost_per_pack_paise),
  newCost: r.new_cost_paise === null ? null : fromPaise(r.new_cost_paise), note: r.note, userName: r.user_name, at: r.at, undoneAt: r.undone_at,
})

async function readRepack(ctx: Ctx, id: string): Promise<Row | undefined> {
  return ctx.db.get<Row>(`${SELECT} WHERE r.id = ? AND r.deleted_at IS NULL`, [String(id ?? '')])
}

/** Newest first. The last one of a pair of products is what "same again" fills in. */
export async function listRepacks(ctx: Ctx, limit = 30): Promise<RepackRecord[]> {
  const rows = await ctx.db.all<Row>(`${SELECT} WHERE r.deleted_at IS NULL ORDER BY r.at DESC, r.id DESC LIMIT ?`, [Math.min(Math.max(Math.floor(limit), 1), 200)])
  return rows.map(toRepack)
}

const amount = (value: unknown): number | null => {
  const milli = toMilli(Number(value))
  return Number.isFinite(milli) && milli > 0 && milli <= MAX_REPACK_QTY * 1000 ? milli : null
}

export async function saveRepack(ctx: Ctx, actor: Actor, input: RepackInput): Promise<RepackRecord> {
  return inTransaction(ctx, async (tx) => {
    if (!input.sourceId) throw new ShopError('Choose the bulk product.')
    if (!input.targetId) throw new ShopError('Choose the pack product.')
    if (input.sourceId === input.targetId) throw new ShopError('The bulk product and the pack product must be different.')
    const sourceM = amount(input.sourceQty)
    if (sourceM === null) throw new ShopError('Enter how much of the bulk was used.')
    const packsM = amount(input.packsMade)
    if (packsM === null) throw new ShopError('Enter how many packs were made.')
    const perPackGiven = input.perPack !== null && input.perPack !== undefined && String(input.perPack) !== '' && Number(input.perPack) !== 0
    const perPackM = perPackGiven ? amount(input.perPack) : null
    if (perPackGiven && perPackM === null) throw new ShopError('The pack size must be above 0.')
    const source = await productBasics(tx, input.sourceId)
    const target = await productBasics(tx, input.targetId)
    if (!source || source.active !== 1) throw new ShopError('The bulk product no longer exists.')
    if (!target || target.active !== 1) throw new ShopError('The pack product no longer exists.')
    if (source.track_stock !== 1 || target.track_stock !== 1) throw new ShopError('Both products must keep a stock count.')
    if (sourceM > source.stock_m) {
      throw new ShopError('Only {stock} {unit} of {name} in stock. If the shelf has more, correct the count first.', { stock: fromMilli(Math.max(source.stock_m, 0)), unit: source.unit, name: source.name })
    }
    const math = repackMath({
      sourceQty: fromMilli(sourceM), packsMade: fromMilli(packsM), perPack: perPackM === null ? null : fromMilli(perPackM),
      sourceCost: fromPaise(source.purchase_price_paise), targetCost: fromPaise(target.purchase_price_paise), targetStock: fromMilli(target.stock_m),
    })
    if (math.problem) {
      throw new ShopError('{packs} packs need {needed} {unit}, more than the {used} used. Check the numbers.', { packs: fromMilli(packsM), needed: fromMilli(Math.round((packsM * (perPackM ?? 0)) / 1000)), unit: source.unit, used: fromMilli(sourceM) })
    }
    // The cost is changed only when the bulk has one; a bulk with no cost on record says nothing.
    const setCost = input.updateCost !== false && math.costPerPack > 0 && toPaise(math.newTargetCost) !== target.purchase_price_paise
    const id = await insertRow(tx, 'repacks', {
      source_product_id: source.id, target_product_id: target.id, source_m: sourceM, packs_m: packsM, per_pack_m: perPackM, loss_m: toMilli(math.lossQty), cost_per_pack_paise: toPaise(math.costPerPack),
      old_cost_paise: setCost ? target.purchase_price_paise : null, new_cost_paise: setCost ? toPaise(math.newTargetCost) : null, note: text(input.note)?.slice(0, 150) ?? null,
      user_id: actor.id, user_name: actor.name, at: tx.now().toISOString(),
    })
    await addStockMovement(tx, actor, { productId: source.id, quantity: -fromMilli(sourceM), kind: 'repack_out', reason: 'Repacked', note: target.name, refTable: 'repacks', refId: id, unitCost: fromPaise(source.purchase_price_paise) })
    await addStockMovement(tx, actor, { productId: target.id, quantity: fromMilli(packsM), kind: 'repack_in', reason: 'Repacked', note: source.name, refTable: 'repacks', refId: id, unitCost: math.costPerPack })
    if (setCost) await updateRow(tx, 'products', target.id, { purchase_price_paise: toPaise(math.newTargetCost) })
    await logActivity(tx, actor, 'stock:repack', {
      id, from: source.name, to: target.name, used: fromMilli(sourceM), packs: fromMilli(packsM), loss: math.lossQty, costPerPack: math.costPerPack,
      ...(setCost ? { costFrom: fromPaise(target.purchase_price_paise), costTo: math.newTargetCost } : {}),
    }, true)
    return toRepack((await readRepack(tx, id)) as Row)
  })
}

/**
 * Takes a repack back: the packs leave stock and the bulk returns, by the
 * same amounts. Refused once some of those packs are sold. The pack's
 * purchase price goes back only if nothing else has changed it since.
 */
export async function undoRepack(ctx: Ctx, actor: Actor, id: string): Promise<RepackRecord> {
  return inTransaction(ctx, async (tx) => {
    const row = await readRepack(tx, id)
    if (!row) throw new ShopError('That repack no longer exists.')
    if (row.undone_at) throw new ShopError('That repack was already undone.')
    const target = await productBasics(tx, row.target_product_id)
    const source = await productBasics(tx, row.source_product_id)
    if (!source || !target) throw new ShopError('A product of that repack no longer exists.')
    if (target.stock_m < row.packs_m) {
      throw new ShopError('Only {stock} of {name} left; some of the {packs} packs are sold. Correct the stock by hand instead.', { stock: fromMilli(Math.max(target.stock_m, 0)), name: target.name, packs: fromMilli(row.packs_m) })
    }
    await addStockMovement(tx, actor, { productId: target.id, quantity: -fromMilli(row.packs_m), kind: 'cancel', reason: 'Repack undone', refTable: 'repacks', refId: row.id, unitCost: fromPaise(row.cost_per_pack_paise) })
    await addStockMovement(tx, actor, { productId: source.id, quantity: fromMilli(row.source_m), kind: 'cancel', reason: 'Repack undone', refTable: 'repacks', refId: row.id, unitCost: fromPaise(source.purchase_price_paise) })
    const restoreCost = row.old_cost_paise !== null && row.new_cost_paise !== null && target.purchase_price_paise === row.new_cost_paise
    if (restoreCost) await updateRow(tx, 'products', target.id, { purchase_price_paise: row.old_cost_paise })
    await updateRow(tx, 'repacks', row.id, { undone_at: tx.now().toISOString(), undone_by: actor.name })
    await logActivity(tx, actor, 'stock:repackUndo', { id: row.id, from: row.source_name, to: row.target_name, used: fromMilli(row.source_m), packs: fromMilli(row.packs_m), costRestored: restoreCost }, true)
    return toRepack((await readRepack(tx, row.id)) as Row)
  })
}
