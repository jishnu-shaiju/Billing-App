/**
 * Categories page: short texts and warnings worked out from a category's
 * figures (see CategoryStats). Pure, so the page and the tests agree.
 */

export const isUncategorized = (name: unknown) => /^un-?categori[sz]ed$/i.test(String(name ?? '').trim())

export interface CategoryFlag {
  code: 'empty' | 'to-sort'
  label: string
  severity: 'bad' | 'warn'
}

export function categoryFlags(category: { name: string }, stats?: { products: number } | null): CategoryFlag[] {
  if (!stats) return []
  if (stats.products === 0) return [{ code: 'empty', label: 'Empty · delete?', severity: 'warn' }]
  if (isUncategorized(category.name)) return [{ code: 'to-sort', label: `Sort these ${stats.products}`, severity: 'bad' }]
  return []
}

/** "0%", "5% / 18%", or "—". */
export function gstText(slabs: number[] | undefined | null): string {
  if (!slabs || !slabs.length) return '—'
  return slabs.map((slab) => `${slab}%`).join(' / ')
}

/** Up to two HSN codes, then "+n". */
export function hsnText(codes: string[] | undefined | null): string {
  if (!codes || !codes.length) return '—'
  return codes.length <= 2 ? codes.join(', ') : `${codes.slice(0, 2).join(', ')} +${codes.length - 2}`
}

/** A category's sales as a whole-number % of all sales (0 when there are none). */
export function salesShare(sales: number, total: number): number {
  if (!(total > 0) || !(sales > 0)) return 0
  return Math.round((sales / total) * 100)
}
