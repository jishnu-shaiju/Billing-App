import { loyaltyConfigFromSettings } from '@shop/core/loyalty'
import { offerMessage, shareableOffers } from '@shop/core/offerMessage'
import { MAX_OFFER_TAGS, offerTags, type OfferTag, type TagProduct } from '@shop/core/offerTags'
import { OFFER_KINDS, offerError } from '@shop/core/offers'
import { comingOffers } from '@shop/core/receiptSavings'
import type { Offer as CoreOffer } from '@shop/core/types'
import { logActivity } from '../activity'
import { localDay } from '../bills'
import { bool, inTransaction, insertRow, ShopError, softDelete, updateRow, type Actor, type Ctx } from '../context'
import type { SqlValue } from '../driver'
import { getSettings } from '../settings'
import { expiryReport } from '../stockTasks/expiry'
import { fromMilli, fromPaise, toMilli, toPaise } from '../units'
import { idNumbers, toCoreOffers, type OfferKind, type SaleRules, type ShopOffer, type ShopOfferItem } from './math'

/*
 * Offers. An offer is only a rule; what it gave is read from the bills
 * (offer columns on invoice_items and invoices), so use, limits and results
 * are always what the bills say. A bill keeps the offer's name, so changing
 * or removing an offer leaves old bills as they were.
 */

/** True for a Manager, an Admin, or a Cashier given "Offers". */
export async function mayManageOffers(ctx: Ctx, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const user = await ctx.db.get<{ role: string }>('SELECT role FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL', [userId])
  if (!user) return false
  if (user.role !== 'Cashier') return true
  return !!(await ctx.db.get("SELECT 1 AS yes FROM user_permissions WHERE user_id = ? AND permission = 'offers' AND deleted_at IS NULL", [userId]))
}

async function mustManage(ctx: Ctx, actor: Actor): Promise<void> {
  if (!(await mayManageOffers(ctx, actor.id))) throw new ShopError('Only a Manager or someone given "Offers" can do this.')
}

const PERCENT_KINDS: readonly OfferKind[] = ['percent', 'buy_other', 'near_expiry']

export interface OfferInput {
  name: string
  kind: OfferKind
  productId?: string | null
  categoryId?: string | null
  /** A percentage (percent, buy_other, near_expiry) or rupees (flat, qty_price, bill, combo). */
  value?: number
  buyQty?: number
  getQty?: number
  getProductId?: string | null
  minSpend?: number | null
  items?: Array<{ productId: string; quantity: number }> | null
  expiryDays?: number | null
  startDate?: string | null
  endDate?: string | null
  days?: number[] | null
  startTime?: string | null
  endTime?: string | null
  membersOnly?: boolean
  maxPerBill?: number | null
  maxTotal?: number | null
  budget?: number | null
  combinable?: boolean
  active?: boolean
}

interface OfferRow {
  id: string; name: string; kind: string; product_id: string | null; category_id: string | null; percent: number; value_paise: number; buy_qty_m: number; get_qty_m: number; get_product_id: string | null
  min_spend_paise: number | null; expiry_days: number | null; start_date: string | null; end_date: string | null; days: string | null; start_time: string | null; end_time: string | null; members_only: number
  max_per_bill_m: number | null; max_total_m: number | null; budget_paise: number | null; combinable: number; active: number; created_at: string
  product_name: string | null; category_name: string | null; get_product_name: string | null; used_units_m: number | null; used_paise: number | null; bills: number | null; month_paise?: number | null
}

/**
 * Each offer's use on bills that are not cancelled: line offers from the bill
 * lines, a bill offer (one unit per bill) from the bills. With `since`, only
 * bills from that local day on.
 */
const USE = (since: boolean) => `
  SELECT offer_id, SUM(units_m) AS units_m, SUM(paise) AS paise, COUNT(DISTINCT invoice_id) AS bills FROM (
    SELECT l.offer_id, l.offer_units_m AS units_m, l.offer_discount_paise AS paise, l.invoice_id
      FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id
     WHERE l.offer_id IS NOT NULL AND l.deleted_at IS NULL AND i.deleted_at IS NULL AND i.status <> 'cancelled'${since ? ' AND i.bill_date >= ?' : ''}
    UNION ALL
    SELECT i.bill_offer_id, 1000, i.bill_offer_discount_paise, i.id
      FROM invoices i
     WHERE i.bill_offer_id IS NOT NULL AND i.deleted_at IS NULL AND i.status <> 'cancelled'${since ? ' AND i.bill_date >= ?' : ''}
  ) GROUP BY offer_id`

const COLUMNS = `o.id, o.name, o.kind, o.product_id, o.category_id, o.percent, o.value_paise, o.buy_qty_m, o.get_qty_m, o.get_product_id, o.min_spend_paise, o.expiry_days, o.start_date, o.end_date, o.days,
  o.start_time, o.end_time, o.members_only, o.max_per_bill_m, o.max_total_m, o.budget_paise, o.combinable, o.active, o.created_at,
  p.name AS product_name, c.name AS category_name, gp.name AS get_product_name, u.units_m AS used_units_m, u.paise AS used_paise, u.bills`
const FROM = `FROM offers o
  LEFT JOIN products p ON p.id = o.product_id
  LEFT JOIN products gp ON gp.id = o.get_product_id
  LEFT JOIN categories c ON c.id = o.category_id
  LEFT JOIN (${USE(false)}) u ON u.offer_id = o.id`

/** "1,2,5" → [1, 2, 5]; empty → null (every day). */
function parseDays(value: string | null): number[] | null {
  const days = String(value ?? '').split(',').map((part) => part.trim()).filter(Boolean).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  return days.length ? [...new Set(days)].sort((a, b) => a - b) : null
}

const milli = (value: number | null) => (value === null ? null : fromMilli(value))
const paise = (value: number | null) => (value === null ? null : fromPaise(value))

async function withItems(ctx: Ctx, rows: OfferRow[]): Promise<ShopOffer[]> {
  const items = new Map<string, ShopOfferItem[]>()
  const combos = rows.filter((row) => row.kind === 'combo').map((row) => row.id)
  if (combos.length) {
    const found = await ctx.db.all<{ offer_id: string; product_id: string; qty_m: number; name: string | null }>(
      `SELECT oi.offer_id, oi.product_id, oi.qty_m, p.name FROM offer_items oi LEFT JOIN products p ON p.id = oi.product_id
       WHERE oi.deleted_at IS NULL AND oi.offer_id IN (${combos.map(() => '?').join(',')}) ORDER BY oi.line_no, oi.id`,
      combos,
    )
    for (const item of found) items.set(item.offer_id, [...(items.get(item.offer_id) ?? []), { productId: item.product_id, quantity: fromMilli(item.qty_m), productName: item.name }])
  }
  return rows.map((r): ShopOffer => ({
    id: r.id, name: r.name, kind: r.kind as OfferKind, productId: r.product_id, categoryId: r.category_id, value: PERCENT_KINDS.includes(r.kind as OfferKind) ? r.percent : fromPaise(r.value_paise),
    buyQty: fromMilli(r.buy_qty_m), getQty: fromMilli(r.get_qty_m), getProductId: r.get_product_id, minSpend: paise(r.min_spend_paise), items: items.get(r.id) ?? [], expiryDays: r.expiry_days,
    startDate: r.start_date, endDate: r.end_date, days: parseDays(r.days), startTime: r.start_time, endTime: r.end_time, membersOnly: r.members_only === 1,
    maxPerBill: milli(r.max_per_bill_m), maxTotal: milli(r.max_total_m), budget: paise(r.budget_paise), combinable: r.combinable !== 0, active: r.active === 1,
    productName: r.product_name, categoryName: r.category_name, getProductName: r.get_product_name,
    usedUnits: fromMilli(r.used_units_m ?? 0), usedDiscount: fromPaise(r.used_paise ?? 0), bills: r.bills ?? 0,
    ...(r.month_paise === undefined ? {} : { monthDiscount: fromPaise(r.month_paise ?? 0) }),
    createdAt: r.created_at,
  }))
}

/** Every offer, newest first, with its use so far and the discount it gave this month. */
export async function listOffers(ctx: Ctx): Promise<ShopOffer[]> {
  const month = `${localDay(ctx.now()).slice(0, 7)}-01`
  const rows = await ctx.db.all<OfferRow>(
    `SELECT ${COLUMNS}, m.paise AS month_paise ${FROM} LEFT JOIN (${USE(true)}) m ON m.offer_id = o.id WHERE o.deleted_at IS NULL ORDER BY o.created_at DESC, o.id DESC`,
    [month, month],
  )
  return withItems(ctx, rows)
}

export async function getOffer(ctx: Ctx, id: string): Promise<ShopOffer | null> {
  const row = await ctx.db.get<OfferRow>(`SELECT ${COLUMNS} ${FROM} WHERE o.id = ? AND o.deleted_at IS NULL`, [id])
  return row ? (await withItems(ctx, [row]))[0] : null
}

/** Offers that are switched on, with their use so far (the rules check the dates, hours and limits). */
export async function activeOffers(ctx: Ctx): Promise<ShopOffer[]> {
  return withItems(ctx, await ctx.db.all<OfferRow>(`SELECT ${COLUMNS} ${FROM} WHERE o.active = 1 AND o.deleted_at IS NULL ORDER BY o.created_at DESC, o.id DESC`))
}

/**
 * Stock that expires soon, for near-expiry offers: per batch with stock left,
 * the days left (0 = today; expired stock is left out) and how much. Empty
 * when no near-expiry offer is switched on. The batches are the ones the
 * expiry report estimates from purchases and shelf checks.
 */
export async function expiringForOffers(ctx: Ctx, offers: ShopOffer[]): Promise<SaleRules['expiring']> {
  const within = offers.filter((offer) => offer.active && offer.kind === 'near_expiry').reduce((most, offer) => Math.max(most, Number(offer.expiryDays) || 0), -1)
  if (within < 0) return []
  return (await expiryReport(ctx, within)).filter((row) => row.daysLeft >= 0).map((row) => ({ productId: row.productId, daysLeft: row.daysLeft, quantity: row.quantity }))
}

/** Everything workOutSale needs from the shop: read by the sale screen when it opens and by saveBill when a bill is saved. */
export async function saleRules(ctx: Ctx): Promise<SaleRules> {
  const settings = await getSettings(ctx)
  const offers = await activeOffers(ctx)
  return { offers, expiring: await expiringForOffers(ctx, offers), loyalty: loyaltyConfigFromSettings(settings), roundOff: settings.roundOff }
}

/** "Rice 10% off from 22 Dec": offers that start in the next week, for the foot of a receipt (at most two; members-only ones are left out). */
export async function comingOfferLines(ctx: Ctx): Promise<string[]> {
  return comingOffers(toCoreOffers(await activeOffers(ctx)).offers, localDay(ctx.now()))
}

const optional = (value: unknown): number | null => (value === null || value === undefined || value === '' || Number(value) === 0 ? null : Number(value))

/** The sentences the old rules can answer with, so each is in the list of sentences to translate. */
const OFFER_SENTENCES: Record<string, () => ShopError> = {
  'Give the offer a name.': () => new ShopError('Give the offer a name.'),
  'The offer name must be at most 80 characters.': () => new ShopError('The offer name must be at most 80 characters.'),
  'Choose the type of offer.': () => new ShopError('Choose the type of offer.'),
  'Choose either one product or one category.': () => new ShopError('Choose either one product or one category.'),
  'Buy X get Y works on one product.': () => new ShopError('Buy X get Y works on one product.'),
  'The percentage must be more than 0 and at most 100.': () => new ShopError('The percentage must be more than 0 and at most 100.'),
  'Enter the rupees off each unit.': () => new ShopError('Enter the rupees off each unit.'),
  'Enter how many to buy and how many are free.': () => new ShopError('Enter how many to buy and how many are free.'),
  'Enter how many make the set (2 or more), e.g. 3 for ₹100.': () => new ShopError('Enter how many make the set (2 or more), e.g. 3 for ₹100.'),
  'Enter the price for the set.': () => new ShopError('Enter the price for the set.'),
  'A bill offer is on the whole bill, not a product or category.': () => new ShopError('A bill offer is on the whole bill, not a product or category.'),
  'Enter how much the bill must come to.': () => new ShopError('Enter how much the bill must come to.'),
  'Enter the rupees off the bill.': () => new ShopError('Enter the rupees off the bill.'),
  'The rupees off must be less than the bill amount needed.': () => new ShopError('The rupees off must be less than the bill amount needed.'),
  'Choose the combo products in the list, not one product or category.': () => new ShopError('Choose the combo products in the list, not one product or category.'),
  'A combo needs at least 2 products.': () => new ShopError('A combo needs at least 2 products.'),
  'A combo can have at most 10 products.': () => new ShopError('A combo can have at most 10 products.'),
  'Each product can be in the combo only once.': () => new ShopError('Each product can be in the combo only once.'),
  'Choose every product in the combo.': () => new ShopError('Choose every product in the combo.'),
  'Each combo product needs a quantity from 1 to 100.': () => new ShopError('Each combo product needs a quantity from 1 to 100.'),
  'Enter the combo price.': () => new ShopError('Enter the combo price.'),
  'Choose the product the customer buys.': () => new ShopError('Choose the product the customer buys.'),
  'Buy X get another item works on one product.': () => new ShopError('Buy X get another item works on one product.'),
  'Choose the product they get.': () => new ShopError('Choose the product they get.'),
  'For the same product, use Buy X get Y free.': () => new ShopError('For the same product, use Buy X get Y free.'),
  'Enter how many to buy and how many they get.': () => new ShopError('Enter how many to buy and how many they get.'),
  'The discount on the item they get must be from 1% to 100% (100% = free).': () => new ShopError('The discount on the item they get must be from 1% to 100% (100% = free).'),
  'Choose one product, one category, or neither (everything).': () => new ShopError('Choose one product, one category, or neither (everything).'),
  'Enter the days before expiry, from 0 (expires today) to 365.': () => new ShopError('Enter the days before expiry, from 0 (expires today) to 365.'),
  'Invalid start date.': () => new ShopError('The start date is not a valid date.'),
  'Invalid end date.': () => new ShopError('The end date is not a valid date.'),
  'The end date is before the start date.': () => new ShopError('The end date is before the start date.'),
  'Invalid days of the week.': () => new ShopError('Choose the days of the week again.'),
  'Enter both the start and end time, or neither.': () => new ShopError('Enter both the start and end time, or neither.'),
  'Enter times as HH:MM, e.g. 16:00.': () => new ShopError('Enter times as HH:MM, e.g. 16:00.'),
  'The start and end time are the same.': () => new ShopError('The start and end time are the same.'),
  'The most per bill must be more than 0.': () => new ShopError('The most per bill must be more than 0.'),
  'The total limit must be more than 0.': () => new ShopError('The total limit must be more than 0.'),
  'The discount budget must be more than ₹0.': () => new ShopError('The discount budget must be more than ₹0.'),
}

async function clean(ctx: Ctx, input: OfferInput) {
  const kind = input?.kind
  const usesBuy = kind === 'buy_get' || kind === 'buy_other' || kind === 'qty_price'
  const days = Array.isArray(input?.days) ? [...new Set(input.days.map(Number))].sort((a, b) => a - b) : null
  const offer = {
    name: String(input?.name ?? '').trim(),
    kind,
    // A bill offer or a combo is on no single product or category.
    productId: kind === 'bill' || kind === 'combo' ? null : input?.productId || null,
    categoryId: kind === 'bill' || kind === 'combo' || kind === 'buy_other' ? null : input?.categoryId || null,
    value: kind === 'buy_get' ? 0 : Number(input?.value ?? 0),
    buyQty: usesBuy ? Number(input?.buyQty ?? 0) : 0,
    getQty: kind === 'buy_get' || kind === 'buy_other' ? Number(input?.getQty ?? 0) : 0,
    startDate: input?.startDate || null,
    endDate: input?.endDate || null,
    active: input?.active !== false,
    maxPerBill: kind === 'bill' ? null : optional(input?.maxPerBill),
    maxTotal: optional(input?.maxTotal),
    budget: optional(input?.budget),
    combinable: input?.combinable !== false,
    getProductId: kind === 'buy_other' ? input?.getProductId || null : null,
    minSpend: kind === 'bill' ? Number(input?.minSpend ?? 0) : null,
    items: kind === 'combo' && Array.isArray(input?.items) ? input.items.map((item) => ({ productId: String(item?.productId ?? ''), quantity: Number(item?.quantity) })) : [],
    expiryDays: kind === 'near_expiry' ? Number(input?.expiryDays ?? 0) : null,
    days: days && days.length && days.length < 7 ? days : null,
    startTime: input?.startTime ? String(input.startTime) : null,
    endTime: input?.endTime ? String(input.endTime) : null,
    membersOnly: input?.membersOnly === true,
  }
  // The old rules check the offer; they know products by number, so each text id gets one for the check.
  const numbers = new Map<string, number>()
  const n = (id: string | null) => (id ? numbers.get(id) ?? numbers.set(id, numbers.size + 1).get(id)! : null)
  const problem = offerError({
    ...offer, kind: (OFFER_KINDS.includes(kind) ? kind : undefined) as OfferKind, productId: n(offer.productId), categoryId: offer.categoryId ? 1 : null, getProductId: n(offer.getProductId),
    items: kind === 'combo' ? offer.items.map((item) => ({ productId: n(item.productId) ?? 0, quantity: item.quantity })) : undefined,
  } as Partial<CoreOffer>)
  if (problem) throw (OFFER_SENTENCES[problem] ?? (() => new ShopError('This offer cannot be saved as it is. Check what was entered.')))()

  const product = (id: string) => ctx.db.get('SELECT 1 AS yes FROM products WHERE id = ? AND deleted_at IS NULL', [id])
  if (offer.productId && !(await product(offer.productId))) throw new ShopError('This product no longer exists.')
  if (offer.getProductId && !(await product(offer.getProductId))) throw new ShopError('This product no longer exists.')
  for (const item of offer.items) if (!(await product(item.productId))) throw new ShopError('A product in the combo no longer exists.')
  if (offer.categoryId && !(await ctx.db.get('SELECT 1 AS yes FROM categories WHERE id = ? AND deleted_at IS NULL', [offer.categoryId]))) throw new ShopError('This category no longer exists.')
  return offer
}

type CleanOffer = Awaited<ReturnType<typeof clean>>

function columns(o: CleanOffer): Record<string, SqlValue> {
  const percent = PERCENT_KINDS.includes(o.kind)
  return {
    name: o.name, kind: o.kind, product_id: o.productId, category_id: o.categoryId, percent: percent ? o.value : 0, value_paise: percent ? 0 : toPaise(o.value), buy_qty_m: toMilli(o.buyQty), get_qty_m: toMilli(o.getQty),
    get_product_id: o.getProductId, min_spend_paise: o.minSpend === null ? null : toPaise(o.minSpend), expiry_days: o.expiryDays, start_date: o.startDate, end_date: o.endDate, days: o.days ? o.days.join(',') : null,
    start_time: o.startTime, end_time: o.endTime, members_only: bool(o.membersOnly), max_per_bill_m: o.maxPerBill === null ? null : toMilli(o.maxPerBill), max_total_m: o.maxTotal === null ? null : toMilli(o.maxTotal),
    budget_paise: o.budget === null ? null : toPaise(o.budget), combinable: bool(o.combinable), active: bool(o.active),
  }
}

async function saveItems(tx: Ctx, offerId: string, o: CleanOffer): Promise<void> {
  for (const old of await tx.db.all<{ id: string }>('SELECT id FROM offer_items WHERE offer_id = ? AND deleted_at IS NULL', [offerId])) await softDelete(tx, 'offer_items', old.id)
  for (let i = 0; i < o.items.length; i += 1) await insertRow(tx, 'offer_items', { offer_id: offerId, product_id: o.items[i].productId, qty_m: toMilli(o.items[i].quantity), line_no: i + 1 })
}

export async function createOffer(ctx: Ctx, actor: Actor, input: OfferInput): Promise<string> {
  return inTransaction(ctx, async (tx) => {
    await mustManage(tx, actor)
    const offer = await clean(tx, input)
    const id = await insertRow(tx, 'offers', columns(offer))
    await saveItems(tx, id, offer)
    await logActivity(tx, actor, 'offers:create', { id, name: offer.name, kind: offer.kind, value: offer.value }, true)
    return id
  })
}

export async function updateOffer(ctx: Ctx, actor: Actor, id: string, input: OfferInput): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    await mustManage(tx, actor)
    const before = await getOffer(tx, id)
    if (!before) throw new ShopError('This offer no longer exists.')
    const offer = await clean(tx, input)
    await updateRow(tx, 'offers', id, columns(offer))
    await saveItems(tx, id, offer)
    await logActivity(tx, actor, 'offers:update', { id, name: offer.name, kind: offer.kind, value: offer.value, was: { name: before.name, kind: before.kind, value: before.value, active: before.active } }, true)
  })
}

/** Switches an offer on or off without changing anything else about it. */
export async function setOfferActive(ctx: Ctx, actor: Actor, id: string, active: boolean): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    await mustManage(tx, actor)
    const before = await getOffer(tx, id)
    if (!before) throw new ShopError('This offer no longer exists.')
    await updateRow(tx, 'offers', id, { active: bool(active) })
    await logActivity(tx, actor, active ? 'offers:switch_on' : 'offers:switch_off', { id, name: before.name }, true)
  })
}

/** Bills keep the offer's name and discount, so removing an offer does not change them. */
export async function deleteOffer(ctx: Ctx, actor: Actor, id: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    await mustManage(tx, actor)
    const before = await getOffer(tx, id)
    if (!before) throw new ShopError('This offer no longer exists.')
    await softDelete(tx, 'offers', id)
    await logActivity(tx, actor, 'offers:delete', { id, name: before.name, kind: before.kind }, true)
  })
}

// How an offer did -------------------------------------------------------------------

export interface OfferSpan {
  from: string
  to: string
  days: number
  quantity: number
  sales: number
}

export interface OfferResult {
  offerId: string
  /** Bills with the offer, units sold on those lines, units at the offer price (or free), sales after discount, discount given. */
  bills: number
  unitsSold: number
  offerUnits: number
  sales: number
  discount: number
  /** Sales less purchase price on the offer lines; null when too few lines have a purchase price. */
  profit: number | null
  firstDay: string | null
  lastDay: string | null
  /** Everything the offer covers (with or without the offer), during the offer and over as many days just before it. */
  during: OfferSpan | null
  before: OfferSpan | null
}

const addDays = (day: string, days: number): string => {
  const [year, month, date] = day.split('-').map(Number)
  return localDay(new Date(year, month - 1, date + days))
}
const daysBetween = (from: string, to: string): number => {
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = to.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1
}
/** Longest stretch compared before and during an offer. */
const MAX_COMPARE_DAYS = 90

/**
 * How an offer did: its bills, units, sales, discount and estimated profit,
 * and what it covers sold during the offer against as many days just before
 * it. Cancelled bills are left out; returns are not taken off.
 */
export async function offerResults(ctx: Ctx, id: string): Promise<OfferResult> {
  const offer = await getOffer(ctx, id)
  if (!offer) throw new ShopError('This offer no longer exists.')
  interface Totals { bills: number; units_m: number | null; offer_units_m: number | null; sales: number | null; discount: number | null; profit: number | null; costed: number | null; first: string | null; last: string | null }
  const totals = (offer.kind === 'bill'
    ? await ctx.db.get<Totals>(
      `SELECT COUNT(*) AS bills, 0 AS units_m, COUNT(*) * 1000 AS offer_units_m, SUM(i.total_paise) AS sales, SUM(i.bill_offer_discount_paise) AS discount, 0 AS profit, 0 AS costed, MIN(i.bill_date) AS first, MAX(i.bill_date) AS last
       FROM invoices i WHERE i.bill_offer_id = ? AND i.status <> 'cancelled' AND i.deleted_at IS NULL`,
      [id],
    )
    : await ctx.db.get<Totals>(
      `SELECT COUNT(DISTINCT l.invoice_id) AS bills, SUM(l.qty_m) AS units_m, SUM(l.offer_units_m) AS offer_units_m, SUM(l.total_paise) AS sales, SUM(l.offer_discount_paise) AS discount,
              SUM(CASE WHEN l.cost_paise > 0 THEN l.total_paise - (l.qty_m * l.cost_paise) / 1000.0 ELSE 0 END) AS profit, SUM(CASE WHEN l.cost_paise > 0 THEN l.total_paise ELSE 0 END) AS costed,
              MIN(i.bill_date) AS first, MAX(i.bill_date) AS last
       FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id WHERE l.offer_id = ? AND l.deleted_at IS NULL AND i.status <> 'cancelled' AND i.deleted_at IS NULL`,
      [id],
    ))!

  // Which sales the offer is about: its product or category, a combo's products, or (bill offers, near-expiry on everything) the whole shop.
  const scope: { sql: string; params: SqlValue[] } = offer.productId
    ? { sql: 'p.id = ?', params: [offer.productId] }
    : offer.categoryId
      ? { sql: 'p.category_id = ?', params: [offer.categoryId] }
      : offer.kind === 'combo' && offer.items.length
        ? { sql: `p.id IN (${offer.items.map(() => '?').join(',')})`, params: offer.items.map((item) => item.productId) }
        : { sql: '1 = 1', params: [] }
  const covered = async (from: string, to: string, days: number): Promise<OfferSpan> => {
    const row = await ctx.db.get<{ qty_m: number | null; sales: number | null }>(
      `SELECT SUM(l.qty_m) AS qty_m, SUM(l.total_paise) AS sales FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id JOIN products p ON p.id = l.product_id
       WHERE l.deleted_at IS NULL AND i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.bill_date >= ? AND i.bill_date < ? AND ${scope.sql}`,
      [from, `${to}T99`, ...scope.params],
    )
    return { from, to, days, quantity: fromMilli(row?.qty_m ?? 0), sales: fromPaise(row?.sales ?? 0) }
  }

  const today = localDay(ctx.now())
  const firstDay = totals.first ? totals.first.slice(0, 10) : null
  const start = offer.startDate ?? firstDay
  let during: OfferSpan | null = null
  let before: OfferSpan | null = null
  if (start && start <= today) {
    const end = offer.endDate && offer.endDate < today ? offer.endDate : today
    const days = Math.min(daysBetween(start, end), MAX_COMPARE_DAYS)
    const beforeTo = addDays(start, -1)
    during = await covered(addDays(end, 1 - days), end, days)
    before = await covered(addDays(beforeTo, 1 - days), beforeTo, days)
  }
  const sales = totals.sales ?? 0
  return {
    offerId: id, bills: totals.bills ?? 0, unitsSold: fromMilli(totals.units_m ?? 0), offerUnits: fromMilli(totals.offer_units_m ?? 0), sales: fromPaise(sales), discount: fromPaise(totals.discount ?? 0),
    // Only shown when most of the sales have a purchase price to work from.
    profit: sales > 0 && (totals.costed ?? 0) >= sales * 0.8 ? fromPaise(Math.round(totals.profit ?? 0)) : null,
    firstDay, lastDay: totals.last ? totals.last.slice(0, 10) : null, during, before,
  }
}

// What goes out to customers -----------------------------------------------------------

export type { OfferTag }

/** The products as the old rules take them, numbered with the same numbers as the offers. */
async function tagProducts(ctx: Ctx, ids: ReturnType<typeof idNumbers>): Promise<TagProduct[]> {
  const rows = await ctx.db.all<{ id: string; name: string; name_ml: string | null; selling_price_paise: number; unit: string; category_id: string; active: number }>(
    'SELECT id, name, name_ml, selling_price_paise, unit, category_id, active FROM products WHERE deleted_at IS NULL ORDER BY name, id',
  )
  return rows.map((r) => ({ id: ids.number(r.id), name: r.name, name_ml: r.name_ml, sellingPrice: fromPaise(r.selling_price_paise), unit: r.unit, categoryId: ids.number(r.category_id), active: r.active === 1 }))
}

/**
 * The offers as a message to send to customers (WhatsApp shows *text* bold):
 * every offer that is switched on and not over, with its products and prices,
 * and how to reach the shop. Null when there is no offer to tell about.
 */
export async function offersMessage(ctx: Ctx): Promise<string | null> {
  const today = localDay(ctx.now())
  const { offers, ids } = toCoreOffers(await activeOffers(ctx))
  const telling = shareableOffers(offers, today)
  if (telling.length === 0) return null
  const settings = await getSettings(ctx)
  return offerMessage(telling, await tagProducts(ctx, ids), { name: settings.storeName, phone: settings.phone, address: settings.address }, today)
}

/**
 * What to print on shelf tags or a poster for one offer: one tag per product
 * it covers (a combo or a bill offer gets one): the name, the deal, the price
 * before and after, and the days it runs.
 */
export async function offerTagsOf(ctx: Ctx, offerId: string): Promise<OfferTag[]> {
  const offer = await getOffer(ctx, offerId)
  if (!offer) throw new ShopError('This offer no longer exists.')
  const { offers, ids } = toCoreOffers([offer])
  const products = await tagProducts(ctx, ids)
  const expiring = offer.kind === 'near_expiry' ? (await expiringForOffers(ctx, [{ ...offer, active: true }])).filter((batch) => batch.daysLeft <= (offer.expiryDays ?? 0)).map((batch) => ids.number(batch.productId)) : []
  // The old rules say why there is nothing to print; each of their sentences has one here.
  const covered = offer.kind === 'near_expiry'
    ? products.filter((p) => p.active !== false && expiring.includes(p.id) && (!offers[0].productId || p.id === offers[0].productId) && (!offers[0].categoryId || p.categoryId === offers[0].categoryId)).length
    : offer.kind === 'bill' ? 1
      : offer.kind === 'combo' ? offer.items.length
        : products.filter((p) => p.active !== false && (offers[0].productId ? p.id === offers[0].productId : p.categoryId === offers[0].categoryId)).length
  if (covered === 0) {
    if (offer.kind === 'near_expiry') throw new ShopError('No product has stock expiring within this offer\'s days right now.')
    if (offer.kind === 'combo') throw new ShopError('This combo has no products.')
    throw new ShopError('This offer\'s product or category has no products that are switched on.')
  }
  if (covered > MAX_OFFER_TAGS && offer.kind !== 'combo') throw new ShopError('This offer covers {count} products. Tags can be printed for at most {max} at a time.', { count: covered, max: MAX_OFFER_TAGS })
  return offerTags(offers[0], products, localDay(ctx.now()), expiring)
}
