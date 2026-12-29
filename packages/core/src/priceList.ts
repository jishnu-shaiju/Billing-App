/*
 * A price list to share with delivery customers: active products by category,
 * as WhatsApp text (bold category names) or a printable page.
 */

export interface PriceListOptions {
  /** Category ids to include; empty = all. */
  categoryIds: number[]
  inStockOnly: boolean
  showMrp: boolean
}

export interface PriceListProduct {
  id: number
  name: string
  name_ml?: string | null
  unit?: string | null
  sellingPrice: number
  mrp?: number | null
  stockQty: number
  active?: boolean | number | null
  categoryId?: number | null
  track_stock?: boolean | number | null
  isCustom?: boolean | number | null
}

export interface PriceListGroup {
  category: string
  items: Array<{ name: string; name_ml: string | null; unit: string; price: number; mrp: number | null }>
}

export const PRICE_LIST_MAX_ITEMS = 2000

/** Active products with a price, grouped by category (in the categories' order), names A–Z inside. */
export function priceListGroups(products: PriceListProduct[], categories: Array<{ id: number; name: string }>, options: PriceListOptions): PriceListGroup[] {
  const wanted = new Set(options.categoryIds)
  const order = new Map(categories.map((category, index) => [category.id, index]))
  const names = new Map(categories.map((category) => [category.id, category.name]))
  const groups = new Map<string, PriceListGroup & { rank: number }>()
  for (const product of products) {
    if (!product.active || product.isCustom) continue
    if (!(Number(product.sellingPrice) > 0)) continue
    const categoryId = product.categoryId ?? null
    if (wanted.size && (categoryId === null || !wanted.has(categoryId))) continue
    const tracked = product.track_stock === undefined || product.track_stock === null || Boolean(product.track_stock)
    if (options.inStockOnly && tracked && !(Number(product.stockQty) > 0)) continue
    const category = (categoryId !== null && names.get(categoryId)) || 'Other'
    const group = groups.get(category) ?? { category, items: [], rank: categoryId !== null ? order.get(categoryId) ?? 9999 : 10000 }
    const mrp = Number(product.mrp) || 0
    group.items.push({
      name: product.name.trim(),
      name_ml: product.name_ml?.trim() || null,
      unit: product.unit?.trim() || '',
      price: Math.round(Number(product.sellingPrice) * 100) / 100,
      mrp: options.showMrp && mrp > Number(product.sellingPrice) + 0.004 ? Math.round(mrp * 100) / 100 : null,
    })
    groups.set(category, group)
  }
  return Array.from(groups.values())
    .sort((a, b) => a.rank - b.rank || a.category.localeCompare(b.category))
    .map(({ category, items }) => ({ category, items: items.sort((a, b) => a.name.localeCompare(b.name)) }))
}

export const priceListCount = (groups: PriceListGroup[]) => groups.reduce((sum, group) => sum + group.items.length, 0)

const amount = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2))

/** WhatsApp text: *bold* shop and category names, one product per line. */
export function priceListText(groups: PriceListGroup[], shop: { name: string; phone?: string | null }, day: string): string {
  const out = [`*${shop.name} — Price list*`, `As on ${day}${shop.phone ? ` · Orders: ${shop.phone}` : ''}`]
  for (const group of groups) {
    out.push('', `*${group.category}*`)
    for (const item of group.items) {
      const unit = item.unit ? `/${item.unit}` : ''
      out.push(`• ${item.name} — ₹${amount(item.price)}${unit}${item.mrp ? ` (MRP ₹${amount(item.mrp)})` : ''}`)
    }
  }
  out.push('', 'Prices may change. Reply with your order.')
  return out.join('\n')
}
