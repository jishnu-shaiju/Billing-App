import { PRICE_LIST_MAX_ITEMS, type PriceListGroup } from './priceList'

/*
 * The printable price list (A4, two columns), shown in the preview window;
 * "Save as PDF" in the print dialog makes a file to send. The groups come
 * from the renderer, so every value is checked and escaped here.
 */

const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const text = (value: unknown, max = 120) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const price = (value: unknown) => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 && number < 10_000_000 ? Math.round(number * 100) / 100 : null
}

/** Checks the groups sent by the renderer; throws when they are not a price list. */
export function cleanPriceListGroups(input: unknown): PriceListGroup[] {
  if (!Array.isArray(input) || !input.length) throw new Error('There is nothing in the price list. Change the choices and try again.')
  let count = 0
  const groups: PriceListGroup[] = []
  for (const raw of input.slice(0, 500) as Array<{ category?: unknown; items?: unknown }>) {
    if (!Array.isArray(raw?.items)) continue
    const items: PriceListGroup['items'] = []
    for (const item of raw.items as Array<Record<string, unknown>>) {
      const amount = price(item?.price)
      const name = text(item?.name)
      if (!name || amount === null) continue
      items.push({ name, name_ml: text(item?.name_ml) || null, unit: text(item?.unit, 12), price: amount, mrp: price(item?.mrp) })
    }
    count += items.length
    if (count > PRICE_LIST_MAX_ITEMS) throw new Error(`A price list can have at most ${PRICE_LIST_MAX_ITEMS} products. Choose fewer categories.`)
    if (items.length) groups.push({ category: text(raw.category, 60) || 'Other', items })
  }
  if (!groups.length) throw new Error('There is nothing in the price list. Change the choices and try again.')
  return groups
}

const rupees = (value: number) => `₹${value.toFixed(2)}`

export function priceListHtml(groups: PriceListGroup[], shop: { name: string; phone?: string | null; address?: string | null }, day: string): string {
  const total = groups.reduce((sum, group) => sum + group.items.length, 0)
  const sections = groups.map((group) => `<section>
    <h2>${escapeHtml(group.category)}</h2>
    <table>${group.items.map((item) => `<tr>
      <td>${escapeHtml(item.name)}${item.name_ml ? `<small lang="ml">${escapeHtml(item.name_ml)}</small>` : ''}</td>
      <td class="unit">${escapeHtml(item.unit)}</td>
      <td class="num">${item.mrp ? `<s>${rupees(item.mrp)}</s> ` : ''}<b>${rupees(item.price)}</b></td>
    </tr>`).join('')}</table>
  </section>`).join('\n')
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Price list — ${escapeHtml(shop.name)}</title>
<style>
  * { box-sizing: border-box; }
  @page { size: A4; margin: 12mm; }
  body { margin: 0; font-family: Arial, "Nirmala UI", "Noto Sans Malayalam", "DejaVu Sans", sans-serif; color: #111; background: #fff; font-size: 10.5pt; }
  .bar { position: sticky; top: 0; display: flex; gap: 12px; align-items: center; padding: 10px 14px; background: #f2f2f6; border-bottom: 1px solid #ccc; font-size: 14px; }
  .bar button { font: inherit; font-weight: 700; padding: 6px 18px; border-radius: 8px; border: 1px solid #5a2fd6; background: #6a3cf0; color: #fff; cursor: pointer; }
  .page { padding: 14px 18px; }
  header { border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
  header h1 { margin: 0; font-size: 18pt; }
  header p { margin: 2px 0 0; color: #444; }
  .cols { column-count: 2; column-gap: 10mm; }
  section { break-inside: avoid-column; margin-bottom: 8px; }
  h2 { margin: 0 0 3px; font-size: 11.5pt; background: #111; color: #fff; padding: 2px 6px; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 2px 4px; border-bottom: 0.5px solid #ccc; vertical-align: top; }
  td small { display: block; color: #555; font-size: 8.5pt; }
  td.unit { color: #555; white-space: nowrap; width: 1%; }
  td.num { text-align: right; white-space: nowrap; width: 1%; }
  td s { color: #777; font-size: 8.5pt; }
  footer { margin-top: 10px; color: #555; font-size: 9pt; }
  @media print { .bar { display: none; } .page { padding: 0; } }
</style></head>
<body>
  <div class="bar"><button type="button" onclick="window.print()">Print or save as PDF</button><span>${total} product${total === 1 ? '' : 's'}. To send it, choose "Save as PDF" as the printer.</span></div>
  <div class="page">
    <header><h1>${escapeHtml(shop.name)} — Price list</h1><p>As on ${escapeHtml(day)}${shop.phone ? ` · Orders: ${escapeHtml(shop.phone)}` : ''}${shop.address ? ` · ${escapeHtml(shop.address)}` : ''}</p></header>
    <div class="cols">${sections}</div>
    <footer>Prices may change without notice.</footer>
  </div>
</body></html>`
}
