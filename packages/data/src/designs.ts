import { logActivity } from './activity'
import { inTransaction, ShopError, type Actor, type Ctx } from './context'
import type { SqlValue } from './driver'
import { ownersWithPhoto } from './photos'
import { createProduct } from './products'
import { fromMilli, fromPaise } from './units'

/*
 * One design in many sizes and colours. Nothing new is stored: every size and
 * colour is its own product (own barcode, own stock), and the products of one
 * design carry the same style code. This file only groups them and adds many
 * at once.
 */

export interface Design {
  styleCode: string
  /** What the names of its products have in common, e.g. "Anarkali Kurti". */
  name: string
  categoryName: string
  /** How many sizes and colours (products) the design has. */
  variants: number
  /** The stock of all of them together. */
  stock: number
  priceFrom: number
  priceTo: number
  /** A product of the design that has a photo, to show for the design; null when none has. */
  photoProductId: string | null
}

export interface DesignVariant {
  id: string
  name: string
  size: string
  colour: string
  barcode: string
  sellingPrice: number
  stock: number
  lowStock: number
  trackStock: boolean
  active: boolean
}

export interface DesignDetail extends Design {
  /** From the first product of the design: what a new size or colour starts with. */
  categoryId: string
  sellingPrice: number
  mrp: number | null
  purchasePrice: number
  gstRate: number
  hsn: string | null
  unit: string
  lowStock: number
  sizes: string[]
  colours: string[]
  list: DesignVariant[]
}

export interface DesignQuery {
  search?: string
  limit?: number
}

export interface VariantCell {
  size?: string | null
  colour?: string | null
  openingStock?: number
}

export interface VariantsInput {
  /** Left empty, a code is made from the name. */
  styleCode?: string | null
  name: string
  categoryId: string
  sellingPrice: number
  mrp?: number | null
  purchasePrice?: number
  gstRate: number
  hsn?: string | null
  unit: string
  lowStock?: number
  cells: VariantCell[]
  /** True when starting a design: a style code that is already used is then refused. */
  newDesign?: boolean
}

export interface VariantsAdded {
  styleCode: string
  created: { id: string; name: string; size: string; colour: string }[]
  /** Sizes and colours the design already had; nothing was changed for them. */
  skipped: { size: string; colour: string }[]
}

const LETTER_SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL', '6XL']
const SAME_SIZE: Record<string, string> = { '2XL': 'XXL', XXXL: '3XL', XXXXL: '4XL' }
const tidy = (value: unknown): string => String(value ?? '').trim().replace(/\s+/g, ' ')
const keyOf = (value: unknown): string => tidy(value).toUpperCase()

/** Where a size stands: letter sizes small to big, then numbers going up, then other words, "Free" last, no size at the very end. */
function sizePlace(size: string): [number, number, string] {
  const key = keyOf(size)
  if (!key) return [4, 0, '']
  const letter = LETTER_SIZES.indexOf(SAME_SIZE[key] ?? key)
  if (letter >= 0) return [0, letter, key]
  if (/^\d+(\.\d+)?$/.test(key)) return [1, Number(key), key]
  if (key === 'FREE' || key === 'FREE SIZE' || key === 'FS') return [3, 0, key]
  return [2, 0, key]
}

/** XS, S, M, L, XL, XXL, 3XL, then 28, 30, 32…, then other words, then Free. */
export function sortSizes(sizes: readonly string[]): string[] {
  return [...sizes].sort((a, b) => {
    const x = sizePlace(a)
    const y = sizePlace(b)
    return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2])
  })
}

const sortColours = (colours: readonly string[]): string[] =>
  [...colours].sort((a, b) => Number(a === '') - Number(b === '') || a.localeCompare(b, undefined, { sensitivity: 'base' }))

/** The different values, the first spelling kept ("Blue" and "blue" are one). */
function distinct(values: readonly string[]): string[] {
  const seen = new Map<string, string>()
  for (const value of values) if (!seen.has(keyOf(value))) seen.set(keyOf(value), value)
  return [...seen.values()]
}

/** "Kurti Blue M" of size M, colour Blue → "Kurti": the name without its own size and colour at the end. */
function bareName(name: string, size: string, colour: string): string[] {
  const words = tidy(name).split(' ')
  const tails = [keyOf(size), keyOf(colour)].filter(Boolean).map((tail) => tail.split(' '))
  let cut = true
  while (cut && words.length > 1) {
    cut = false
    for (const tail of tails) {
      if (tail.length < words.length && tail.every((word, i) => words[words.length - tail.length + i].toUpperCase() === word)) {
        words.length -= tail.length
        cut = true
      }
    }
  }
  return words
}

/** The words all the names start with; the first name when they share nothing. */
function commonName(rows: readonly Row[]): string {
  if (rows.length === 0) return ''
  const names = rows.map((row) => bareName(row.name, row.size ?? '', row.colour ?? ''))
  let shared = names[0]
  for (const words of names.slice(1)) {
    let n = 0
    while (n < shared.length && n < words.length && shared[n].toUpperCase() === words[n].toUpperCase()) n += 1
    shared = shared.slice(0, n)
  }
  return shared.join(' ') || names[0].join(' ')
}

interface Row {
  id: string; name: string; style_code: string; size: string | null; colour: string | null; barcode: string; category_id: string; category_name: string
  purchase_price_paise: number; selling_price_paise: number; mrp_paise: number | null; gst_rate: number; hsn: string | null; unit: string
  track_stock: number; low_stock_m: number; active: number; stock_m: number
}

const SELECT = `SELECT p.id, p.name, TRIM(p.style_code) AS style_code, p.size, p.colour, p.barcode, p.category_id, c.name AS category_name,
  p.purchase_price_paise, p.selling_price_paise, p.mrp_paise, p.gst_rate, p.hsn, p.unit, p.track_stock, p.low_stock_m, p.active, COALESCE(s.total, 0) AS stock_m
  FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN stock_levels s ON s.product_id = p.id
  WHERE p.deleted_at IS NULL AND TRIM(COALESCE(p.style_code, '')) <> ''`
const ORDER = ' ORDER BY p.created_at, p.name, p.id'
const like = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`

function designOf(rows: readonly Row[], withPhoto: ReadonlySet<string>): Design {
  const prices = rows.map((row) => row.selling_price_paise)
  return {
    styleCode: rows[0].style_code,
    name: commonName(rows),
    categoryName: rows[0].category_name,
    variants: rows.length,
    stock: fromMilli(rows.reduce((sum, row) => sum + (row.track_stock === 1 ? row.stock_m : 0), 0)),
    priceFrom: fromPaise(Math.min(...prices)),
    priceTo: fromPaise(Math.max(...prices)),
    photoProductId: rows.find((row) => withPhoto.has(row.id))?.id ?? null,
  }
}

/**
 * The designs: products that share a style code, as one line each. A design
 * is found by its style code or by the name or barcode of any of its products.
 */
export async function listDesigns(ctx: Ctx, query: DesignQuery = {}): Promise<Design[]> {
  const q = tidy(query.search)
  const params: SqlValue[] = []
  let sql = SELECT
  if (q) {
    sql += ` AND UPPER(TRIM(p.style_code)) IN (SELECT UPPER(TRIM(f.style_code)) FROM products f WHERE f.deleted_at IS NULL AND TRIM(COALESCE(f.style_code, '')) <> ''
      AND (f.style_code LIKE ? ESCAPE '\\' OR f.name LIKE ? ESCAPE '\\' OR f.name_ml LIKE ? ESCAPE '\\' OR f.barcode = ? OR f.item_code = ?))`
    params.push(like(q), like(q), like(q), q, q)
  }
  const rows = await ctx.db.all<Row>(sql + ORDER, params)
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = keyOf(row.style_code)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  const limit = Math.min(Math.max(Math.floor(query.limit ?? 100), 1), 500)
  const shown = [...groups.values()].slice(0, 2000)
  const withPhoto = await ownersWithPhoto(ctx, 'product', shown.flat().map((row) => row.id))
  return shown
    .map((group) => designOf(group, withPhoto))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.styleCode.localeCompare(b.styleCode))
    .slice(0, limit)
}

async function rowsOf(ctx: Ctx, styleCode: string): Promise<Row[]> {
  return ctx.db.all<Row>(`${SELECT} AND UPPER(TRIM(p.style_code)) = ?${ORDER}`, [keyOf(styleCode)])
}

/** One design with all its sizes and colours; null when no product has this style code. */
export async function getDesign(ctx: Ctx, styleCode: string): Promise<DesignDetail | null> {
  if (!keyOf(styleCode)) return null
  const rows = await rowsOf(ctx, styleCode)
  if (rows.length === 0) return null
  const first = rows[0]
  const withPhoto = await ownersWithPhoto(ctx, 'product', rows.map((row) => row.id))
  const list: DesignVariant[] = rows.map((row) => ({
    id: row.id, name: row.name, size: tidy(row.size), colour: tidy(row.colour), barcode: row.barcode, sellingPrice: fromPaise(row.selling_price_paise),
    stock: fromMilli(row.stock_m), lowStock: fromMilli(row.low_stock_m), trackStock: row.track_stock === 1, active: row.active === 1,
  }))
  return {
    ...designOf(rows, withPhoto),
    categoryId: first.category_id, sellingPrice: fromPaise(first.selling_price_paise), mrp: first.mrp_paise === null ? null : fromPaise(first.mrp_paise),
    purchasePrice: fromPaise(first.purchase_price_paise), gstRate: first.gst_rate, hsn: first.hsn, unit: first.unit, lowStock: fromMilli(first.low_stock_m),
    sizes: sortSizes(distinct(list.map((v) => v.size))),
    colours: sortColours(distinct(list.map((v) => v.colour))),
    list,
  }
}

/** A style code from the name ("Anarkali Kurti" → ANARKALI-KURTI) that no design uses yet. */
async function freeStyleCode(ctx: Ctx, name: string): Promise<string> {
  const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 14).replace(/-+$/, '') || 'DESIGN'
  for (let n = 1; ; n += 1) {
    const code = n === 1 ? base : `${base}-${n}`
    if ((await rowsOf(ctx, code)).length === 0) return code
  }
}

/**
 * Adds sizes and colours to a design (or starts one): one product for each,
 * all of them or none. A size and colour the design already has is left as it
 * is and reported back.
 */
export async function addVariants(ctx: Ctx, actor: Actor, input: VariantsInput): Promise<VariantsAdded> {
  return inTransaction(ctx, async (tx) => {
    const name = tidy(input.name)
    if (!name) throw new ShopError('Type the name of the design.')
    if (!input.cells || input.cells.length === 0) throw new ShopError('Choose at least one size or colour.')
    let styleCode = tidy(input.styleCode).toUpperCase()
    const existing = styleCode ? await rowsOf(tx, styleCode) : []
    if (!styleCode) styleCode = await freeStyleCode(tx, name)
    else if (input.newDesign && existing.length > 0) throw new ShopError('The style code {styleCode} is already on "{name}". Type another, or leave it empty.', { styleCode, name: commonName(existing) })
    else if (existing.length > 0) styleCode = existing[0].style_code

    const cellKey = (size: unknown, colour: unknown) => `${keyOf(size)}|${keyOf(colour)}`
    const taken = new Set(existing.map((row) => cellKey(row.size, row.colour)))
    const result: VariantsAdded = { styleCode, created: [], skipped: [] }
    for (const cell of input.cells) {
      const size = tidy(cell.size)
      const colour = tidy(cell.colour)
      const key = cellKey(size, colour)
      if (taken.has(key)) {
        if (!result.skipped.some((s) => cellKey(s.size, s.colour) === key) && !result.created.some((c) => cellKey(c.size, c.colour) === key)) result.skipped.push({ size, colour })
        continue
      }
      const opening = Number(cell.openingStock ?? 0)
      if (!Number.isFinite(opening) || opening < 0) throw new ShopError('The stock of {what} cannot be below zero.', { what: [colour, size].filter(Boolean).join(' ') || name })
      taken.add(key)
      const productName = [name, colour, size].filter(Boolean).join(' ')
      const id = await createProduct(tx, actor, {
        name: productName, categoryId: input.categoryId, sellingPrice: input.sellingPrice, mrp: input.mrp ?? null, purchasePrice: input.purchasePrice ?? 0, gstRate: input.gstRate,
        hsn: input.hsn ?? null, unit: input.unit, lowStock: input.lowStock ?? 0, styleCode, size: size || null, colour: colour || null, openingStock: opening,
      })
      result.created.push({ id, name: productName, size, colour })
    }
    if (result.created.length === 0) throw new ShopError('The design already has every one of these sizes and colours.')
    await logActivity(tx, actor, 'designs:addVariants', { styleCode, name, added: result.created.length, skipped: result.skipped.length })
    return result
  })
}
