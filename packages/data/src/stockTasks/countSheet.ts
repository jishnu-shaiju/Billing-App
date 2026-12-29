import { ShopError, type Ctx } from '../context'
import { getSettings } from '../settings'
import type { CountScope } from './counts'

/*
 * The blank count sheet: the products of the whole shop, a category or a
 * shelf, with an empty box to write the count in. The stock on record is left
 * off on purpose, so the person counts what is there and not what is expected.
 */

export interface CountSheetRow {
  name: string
  unit: string
  barcode: string
  categoryName: string
  shelf: string | null
}

export interface CountSheet {
  shopName: string
  /** The category's or shelf's name; null for the whole shop. */
  scopeName: string | null
  rows: CountSheetRow[]
}

/** The products to print, by shelf and then name. */
export async function countSheet(ctx: Ctx, scope: CountScope): Promise<CountSheet> {
  let where = '1 = 1'
  let param: string[] = []
  let scopeName: string | null = null
  if (scope.kind === 'category') {
    const category = await ctx.db.get<{ id: string; name: string }>('SELECT id, name FROM categories WHERE id = ? AND deleted_at IS NULL', [String(scope.categoryId ?? '')])
    if (!category) throw new ShopError('Choose a category.')
    where = 'p.category_id = ?'
    param = [category.id]
    scopeName = category.name
  } else if (scope.kind === 'shelf') {
    const shelf = String(scope.shelf ?? '').trim()
    if (!shelf) throw new ShopError('Choose a shelf.')
    where = 'TRIM(p.shelf_location) = ? COLLATE NOCASE'
    param = [shelf]
    scopeName = shelf
  }
  const rows = await ctx.db.all<{ name: string; unit: string; barcode: string; category_name: string; shelf_location: string | null }>(
    `SELECT p.name, p.unit, p.barcode, c.name AS category_name, p.shelf_location FROM products p JOIN categories c ON c.id = p.category_id
     WHERE p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND ${where}
     ORDER BY p.shelf_location IS NULL, p.shelf_location COLLATE NOCASE, c.name, p.name, p.id`,
    param,
  )
  if (rows.length === 0) throw new ShopError('There is nothing to count there.')
  return { shopName: (await getSettings(ctx)).storeName, scopeName, rows: rows.map((r) => ({ name: r.name, unit: r.unit, barcode: r.barcode, categoryName: r.category_name, shelf: r.shelf_location })) }
}

/** The words printed on the sheet, so the screen can give them in its language. */
export interface CountSheetWords {
  title: string
  day: string
  product: string
  code: string
  shelf: string
  unit: string
  counted: string
  countedBy: string
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (char) => ESCAPES[char])

/** The sheet as a page to print on A4. Every value is escaped: a product's name is never read as HTML. */
export function countSheetHtml(sheet: CountSheet, words: CountSheetWords): string {
  const heading = [sheet.shopName, sheet.scopeName].filter(Boolean).map(esc).join(' · ')
  const groups: string[] = []
  let category: string | null = null
  for (const row of sheet.rows) {
    if (row.categoryName !== category) {
      category = row.categoryName
      groups.push(`<tr class="group"><td colspan="5">${esc(category)}</td></tr>`)
    }
    groups.push(`<tr><td>${esc(row.name)}</td><td>${esc(row.barcode)}</td><td>${esc(row.shelf)}</td><td>${esc(row.unit)}</td><td class="box"></td></tr>`)
  }
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${esc(words.title)}</title>
<style>
@page { size: A4; margin: 12mm; }
body { font-family: sans-serif; font-size: 11pt; color: #000; }
h1 { font-size: 15pt; margin: 0 0 2mm; }
p { margin: 0 0 4mm; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #000; padding: 1.5mm 2mm; text-align: left; vertical-align: top; }
th { background: #eee; }
tr { page-break-inside: avoid; }
.group td { font-weight: bold; background: #f6f6f6; }
.box { width: 28mm; height: 8mm; }
.by { margin-top: 8mm; }
</style></head><body>
<h1>${esc(words.title)}</h1>
<p>${heading}${heading ? ' · ' : ''}${esc(words.day)}</p>
<table><thead><tr><th>${esc(words.product)}</th><th>${esc(words.code)}</th><th>${esc(words.shelf)}</th><th>${esc(words.unit)}</th><th>${esc(words.counted)}</th></tr></thead>
<tbody>
${groups.join('\n')}
</tbody></table>
<p class="by">${esc(words.countedBy)}: ____________________</p>
</body></html>`
}
