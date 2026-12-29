import { looseKey, productMatchScore } from '@shop/core/productSearch'
import { logActivity } from './activity'
import { bool, inTransaction, insertRow, ShopError, softDelete, text, updateRow, type Actor, type Ctx } from './context'
import type { SqlValue } from './driver'
import { addStockMovement } from './stock'
import { fromMilli, fromPaise, toMilli, toPaise } from './units'

export interface Product {
  id: string
  name: string
  nameMl: string | null
  shortName: string | null
  itemCode: string | null
  barcode: string
  categoryId: string
  categoryName: string
  supplierId: string | null
  purchasePrice: number
  sellingPrice: number
  mrp: number | null
  gstRate: number
  hsn: string | null
  unit: string
  trackStock: boolean
  lowStock: number
  shelfLocation: string | null
  description: string | null
  styleCode: string | null
  size: string | null
  colour: string | null
  active: boolean
  /** The sum of the product's stock movements. */
  stock: number
}

export interface ProductInput {
  name: string
  nameMl?: string | null
  shortName?: string | null
  itemCode?: string | null
  /** Left empty, the shop gives the product a code of its own. */
  barcode?: string | null
  categoryId: string
  supplierId?: string | null
  purchasePrice?: number
  sellingPrice: number
  mrp?: number | null
  gstRate?: number
  hsn?: string | null
  unit?: string
  trackStock?: boolean
  lowStock?: number
  shelfLocation?: string | null
  description?: string | null
  styleCode?: string | null
  size?: string | null
  colour?: string | null
  /** Stock in the shop when the product is added; written as an opening stock movement. */
  openingStock?: number
}

interface Row {
  id: string; name: string; name_ml: string | null; short_name: string | null; item_code: string | null; barcode: string; category_id: string; category_name: string
  supplier_id: string | null; purchase_price_paise: number; selling_price_paise: number; mrp_paise: number | null; gst_rate: number; hsn: string | null; unit: string
  track_stock: number; low_stock_m: number; shelf_location: string | null; description: string | null; style_code: string | null; size: string | null; colour: string | null
  active: number; stock_m: number
}

const SELECT = `SELECT p.id, p.name, p.name_ml, p.short_name, p.item_code, p.barcode, p.category_id, c.name AS category_name, p.supplier_id,
  p.purchase_price_paise, p.selling_price_paise, p.mrp_paise, p.gst_rate, p.hsn, p.unit, p.track_stock, p.low_stock_m, p.shelf_location, p.description,
  p.style_code, p.size, p.colour, p.active, COALESCE(s.total, 0) AS stock_m
  FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN stock_levels s ON s.product_id = p.id`

const toProduct = (r: Row): Product => ({
  id: r.id, name: r.name, nameMl: r.name_ml, shortName: r.short_name, itemCode: r.item_code, barcode: r.barcode, categoryId: r.category_id, categoryName: r.category_name,
  supplierId: r.supplier_id, purchasePrice: fromPaise(r.purchase_price_paise), sellingPrice: fromPaise(r.selling_price_paise), mrp: r.mrp_paise === null ? null : fromPaise(r.mrp_paise),
  gstRate: r.gst_rate, hsn: r.hsn, unit: r.unit, trackStock: r.track_stock === 1, lowStock: fromMilli(r.low_stock_m), shelfLocation: r.shelf_location, description: r.description,
  styleCode: r.style_code, size: r.size, colour: r.colour, active: r.active === 1, stock: fromMilli(r.stock_m),
})

/** The loose spellings of the names, one per name, for "sounds like" search. */
export const searchKeyFor = (name: string, nameMl?: string | null, shortName?: string | null): string =>
  [nameMl, name, shortName].map((part) => (part ? looseKey(part) : '')).filter(Boolean).join(' ')

/** A barcode may hold single spaces (Code 128); it is kept as scanned, without spaces at the ends. */
export const cleanBarcode = (value: unknown): string => String(value ?? '').trim()

const CODE_LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/** A code for a product that has no barcode: BC, this phone's letter, seven random characters. */
export function shopBarcode(deviceLetter: string): string {
  const bytes = new Uint8Array(7)
  globalThis.crypto.getRandomValues(bytes)
  return `BC${deviceLetter}${Array.from(bytes, (b) => CODE_LETTERS[b % 32]).join('')}`
}

const like = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`

function priceError(selling: number, mrp: number | null | undefined, purchase: number): string | null {
  if (!Number.isFinite(selling) || selling < 0) return 'Type the selling price.'
  if (!Number.isFinite(purchase) || purchase < 0) return 'The purchase price cannot be below zero.'
  if (mrp !== null && mrp !== undefined && (!Number.isFinite(mrp) || mrp < 0)) return 'The MRP cannot be below zero.'
  if (mrp !== null && mrp !== undefined && mrp > 0 && toPaise(selling) > toPaise(mrp)) return 'The selling price cannot be above the MRP.'
  return null
}

async function assertCodesFree(ctx: Ctx, barcode: string, itemCode: string | null, exceptId = ''): Promise<void> {
  const byBarcode = await ctx.db.get<{ name: string }>('SELECT name FROM products WHERE barcode = ? AND deleted_at IS NULL AND id <> ?', [barcode, exceptId])
  if (byBarcode) throw new ShopError('The barcode {barcode} is already on "{name}".', { barcode, name: byBarcode.name })
  if (itemCode) {
    const byCode = await ctx.db.get<{ name: string }>('SELECT name FROM products WHERE item_code = ? AND deleted_at IS NULL AND id <> ?', [itemCode, exceptId])
    if (byCode) throw new ShopError('The code {itemCode} is already on "{name}".', { itemCode, name: byCode.name })
  }
}

export async function createProduct(ctx: Ctx, actor: Actor, input: ProductInput): Promise<string> {
  return inTransaction(ctx, async (tx) => {
    const name = String(input.name ?? '').trim()
    if (!name) throw new ShopError('Type the name of the product.')
    const purchase = Number(input.purchasePrice ?? 0)
    const wrongPrice = priceError(Number(input.sellingPrice), input.mrp, purchase)
    if (wrongPrice) throw new ShopError(wrongPrice)
    const category = await tx.db.get<{ id: string }>('SELECT id FROM categories WHERE id = ? AND deleted_at IS NULL', [input.categoryId])
    if (!category) throw new ShopError('Choose a category.')
    let barcode = cleanBarcode(input.barcode)
    if (!barcode) {
      do barcode = shopBarcode(tx.device.billLetter)
      while (await tx.db.get('SELECT 1 FROM products WHERE barcode = ? AND deleted_at IS NULL', [barcode]))
    }
    const itemCode = text(input.itemCode)
    await assertCodesFree(tx, barcode, itemCode)
    const id = await insertRow(tx, 'products', {
      name, name_ml: text(input.nameMl), short_name: text(input.shortName), item_code: itemCode, barcode, category_id: input.categoryId, supplier_id: input.supplierId ?? null,
      purchase_price_paise: toPaise(purchase), selling_price_paise: toPaise(input.sellingPrice), mrp_paise: input.mrp === null || input.mrp === undefined ? null : toPaise(input.mrp),
      gst_rate: Number(input.gstRate ?? 0), hsn: text(input.hsn), unit: text(input.unit) ?? 'Nos', track_stock: bool(input.trackStock ?? true), low_stock_m: toMilli(input.lowStock ?? 0),
      shelf_location: text(input.shelfLocation), description: text(input.description), style_code: text(input.styleCode), size: text(input.size), colour: text(input.colour),
      search_key: searchKeyFor(name, input.nameMl, input.shortName),
    })
    const opening = Number(input.openingStock ?? 0)
    if (opening !== 0) await addStockMovement(tx, actor, { productId: id, quantity: opening, kind: 'opening', unitCost: purchase })
    await logActivity(tx, actor, 'products:create', { id, name, barcode })
    return id
  })
}

export type ProductChanges = Partial<Omit<ProductInput, 'openingStock'>> & { active?: boolean }

export async function updateProduct(ctx: Ctx, actor: Actor, id: string, changes: ProductChanges): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const before = await getProduct(tx, id)
    if (!before) throw new ShopError('This product no longer exists.')
    const name = changes.name === undefined ? before.name : String(changes.name).trim()
    if (!name) throw new ShopError('Type the name of the product.')
    const selling = changes.sellingPrice ?? before.sellingPrice
    const mrp = changes.mrp === undefined ? before.mrp : changes.mrp
    const purchase = changes.purchasePrice ?? before.purchasePrice
    const wrongPrice = priceError(selling, mrp, purchase)
    if (wrongPrice) throw new ShopError(wrongPrice)
    const barcode = changes.barcode === undefined ? before.barcode : cleanBarcode(changes.barcode)
    if (!barcode) throw new ShopError('A product needs a barcode or a code.')
    const itemCode = changes.itemCode === undefined ? before.itemCode : text(changes.itemCode)
    await assertCodesFree(tx, barcode, itemCode, id)
    if (changes.categoryId && !(await tx.db.get('SELECT 1 FROM categories WHERE id = ? AND deleted_at IS NULL', [changes.categoryId]))) throw new ShopError('Choose a category.')
    const nameMl = changes.nameMl === undefined ? before.nameMl : text(changes.nameMl)
    const shortName = changes.shortName === undefined ? before.shortName : text(changes.shortName)
    await updateRow(tx, 'products', id, {
      name, name_ml: nameMl, short_name: shortName, item_code: itemCode, barcode, category_id: changes.categoryId, supplier_id: changes.supplierId,
      purchase_price_paise: toPaise(purchase), selling_price_paise: toPaise(selling), mrp_paise: mrp === null ? null : toPaise(mrp),
      gst_rate: changes.gstRate, hsn: changes.hsn === undefined ? undefined : text(changes.hsn), unit: changes.unit === undefined ? undefined : text(changes.unit) ?? 'Nos',
      track_stock: changes.trackStock === undefined ? undefined : bool(changes.trackStock), low_stock_m: changes.lowStock === undefined ? undefined : toMilli(changes.lowStock),
      shelf_location: changes.shelfLocation === undefined ? undefined : text(changes.shelfLocation), description: changes.description === undefined ? undefined : text(changes.description),
      style_code: changes.styleCode === undefined ? undefined : text(changes.styleCode), size: changes.size === undefined ? undefined : text(changes.size),
      colour: changes.colour === undefined ? undefined : text(changes.colour), active: changes.active === undefined ? undefined : bool(changes.active),
      search_key: searchKeyFor(name, nameMl, shortName),
    })
    const priceChanged = toPaise(selling) !== toPaise(before.sellingPrice)
    await logActivity(tx, actor, priceChanged ? 'products:setPrice' : 'products:update', { id, name, ...(priceChanged ? { from: before.sellingPrice, to: selling } : {}) }, priceChanged)
  })
}

/** Removes a product that was never sold; one with bills can only be switched off (active = false). */
export async function deleteProduct(ctx: Ctx, actor: Actor, id: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const sold = await tx.db.get('SELECT 1 FROM invoice_items WHERE product_id = ? LIMIT 1', [id])
    if (sold) throw new ShopError('This product is on bills and cannot be deleted. Deactivate it to stop selling it.')
    if (!(await softDelete(tx, 'products', id))) throw new ShopError('This product no longer exists.')
    await logActivity(tx, actor, 'products:delete', { id }, true)
  })
}

export async function getProduct(ctx: Ctx, id: string): Promise<Product | null> {
  const row = await ctx.db.get<Row>(`${SELECT} WHERE p.id = ? AND p.deleted_at IS NULL`, [id])
  return row ? toProduct(row) : null
}

/** The product with exactly this barcode or item code (a scan). */
export async function getProductByCode(ctx: Ctx, code: string): Promise<Product | null> {
  const value = cleanBarcode(code)
  if (!value) return null
  const row = await ctx.db.get<Row>(`${SELECT} WHERE p.deleted_at IS NULL AND (p.barcode = ? OR p.item_code = ?) ORDER BY p.barcode = ? DESC LIMIT 1`, [value, value, value])
  return row ? toProduct(row) : null
}

export interface ProductQuery {
  search?: string
  categoryId?: string
  /** Default: only products that are sold. */
  includeInactive?: boolean
  /** Only products at or below their low-stock level (their own, or the shop's when they have none). */
  lowOnly?: boolean
  shopLowStock?: number
  limit?: number
  offset?: number
}

/**
 * A page of products, best matches first. The database picks up to 300
 * candidates; the same scoring as the old application then orders them, so
 * "thakkali" still finds തക്കാളി.
 */
export async function listProducts(ctx: Ctx, query: ProductQuery = {}): Promise<Product[]> {
  const where = ['p.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (!query.includeInactive) where.push('p.active = 1')
  if (query.categoryId) { where.push('p.category_id = ?'); params.push(query.categoryId) }
  if (query.lowOnly) {
    where.push('p.track_stock = 1 AND COALESCE(s.total, 0) <= COALESCE(NULLIF(p.low_stock_m, 0), ?)')
    params.push(toMilli(query.shopLowStock ?? 0))
  }
  const limit = Math.min(Math.max(Math.floor(query.limit ?? 50), 1), 200)
  const offset = Math.max(Math.floor(query.offset ?? 0), 0)
  const q = String(query.search ?? '').trim()
  if (!q) {
    const rows = await ctx.db.all<Row>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${query.lowOnly ? 'COALESCE(s.total, 0), ' : ''}p.name LIMIT ? OFFSET ?`, [...params, limit, offset])
    return rows.map(toProduct)
  }
  const words = q.split(/\s+/).filter(Boolean)
  const any: string[] = ['p.barcode = ?', 'p.item_code = ?']
  const anyParams: SqlValue[] = [q, q]
  any.push(`(${words.map(() => "(p.name LIKE ? ESCAPE '\\' OR p.short_name LIKE ? ESCAPE '\\' OR p.name_ml LIKE ? ESCAPE '\\')").join(' AND ')})`)
  for (const word of words) anyParams.push(like(word), like(word), like(word))
  any.push("p.barcode LIKE ? ESCAPE '\\'", "p.item_code LIKE ? ESCAPE '\\'", "p.hsn LIKE ? ESCAPE '\\'")
  anyParams.push(like(q), like(q), like(q))
  const key = looseKey(q)
  if (key.length >= 2) { any.push("p.search_key LIKE ? ESCAPE '\\'"); anyParams.push(like(key)) }
  const rows = await ctx.db.all<Row>(
    `${SELECT} WHERE ${where.join(' AND ')} AND (${any.join(' OR ')})
     ORDER BY (p.barcode = ? OR p.item_code = ?) DESC, (p.name LIKE ? ESCAPE '\\') DESC, p.name LIMIT 300`,
    [...params, ...anyParams, q, q, `${like(q).slice(1)}`],
  )
  return rows
    .map((row, index) => ({ row, index, score: productMatchScore({ name: row.name, short_name: row.short_name, name_ml: row.name_ml, itemcode: row.item_code, barcode: row.barcode, hsn: row.hsn }, q) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(offset, offset + limit)
    .map((r) => toProduct(r.row))
}

export async function countProducts(ctx: Ctx): Promise<{ all: number; active: number }> {
  const row = await ctx.db.get<{ n: number; active: number | null }>('SELECT COUNT(*) AS n, SUM(active) AS active FROM products WHERE deleted_at IS NULL')
  return { all: row?.n ?? 0, active: row?.active ?? 0 }
}
