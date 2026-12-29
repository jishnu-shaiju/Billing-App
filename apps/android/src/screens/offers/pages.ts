import type { OfferTag } from '@shop/data'

/*
 * Shelf tags (90 × 55 mm, ten to an A4 sheet) and A4 posters for an offer, as
 * a page for Android's print screen (which can also save it as a PDF). Every
 * value is escaped: a product name is text, never part of the page's markup.
 */

const esc = (value: unknown): string => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const money = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(2))

function tagBody(tag: OfferTag): string {
  const price = tag.now === undefined ? ''
    : `<div class="price">${tag.was !== undefined && tag.was > tag.now ? `<s>&#8377;${esc(money(tag.was))}</s> ` : ''}<b>&#8377;${esc(money(tag.now))}</b>${tag.unit ? ` <small>${esc(tag.unit)}</small>` : ''}</div>`
  return `<div class="title">${esc(tag.title)}</div>${tag.titleMl ? `<div class="ml">${esc(tag.titleMl)}</div>` : ''}<div class="deal">${esc(tag.deal)}</div>${price}${tag.note ? `<div class="note">${esc(tag.note)}</div>` : ''}`
    + `<div class="fine">${esc([tag.dates, tag.when].filter(Boolean).join(' · '))}</div>`
}

const page = (title: string, css: string, body: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:sans-serif;color:#000}
.title{font-weight:700;overflow:hidden}.ml{overflow:hidden}.deal{font-weight:800}.price s{color:#444}.note,.fine,.shop{color:#222}
${css}</style></head><body>${body}</body></html>`

/** Shelf tags: `copies` of each tag, cut along the dashed lines. */
export function shelfTagsHtml(tags: OfferTag[], shopName: string, copies = 1): string {
  const times = Math.min(Math.max(Math.floor(copies) || 1, 1), 20)
  const css = `@page{size:A4;margin:8mm 12mm}
.tag{width:90mm;height:55mm;float:left;border:0.3mm dashed #777;padding:3mm 4mm;overflow:hidden;page-break-inside:avoid;display:flex;flex-direction:column;justify-content:space-between}
.title{font-size:13pt;max-height:11mm}.ml{font-size:10pt;max-height:5mm}.deal{font-size:17pt}.price{font-size:14pt}.price b{font-size:20pt}.note{font-size:8pt}.fine{font-size:8pt}.shop{font-size:7pt;text-align:right}`
  const body = tags.flatMap((tag) => Array.from({ length: times }, () => `<div class="tag">${tagBody(tag)}<div class="shop">${esc(shopName)}</div></div>`)).join('')
  return page('Shelf tags', css, body)
}

/** Posters: one A4 page for each tag. */
export function postersHtml(tags: OfferTag[], shopName: string): string {
  const css = `@page{size:A4;margin:15mm}
.poster{height:265mm;page-break-after:always;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:10mm;border:2mm solid #000;padding:12mm}
.poster:last-child{page-break-after:auto}
.title{font-size:44pt}.ml{font-size:30pt}.deal{font-size:64pt;line-height:1.05}.price{font-size:40pt}.price b{font-size:72pt}.note{font-size:20pt}.fine{font-size:22pt}.shop{font-size:20pt;font-weight:700}`
  const body = tags.map((tag) => `<div class="poster"><div class="shop">${esc(shopName)}</div>${tagBody(tag)}</div>`).join('')
  return page('Offer posters', css, body)
}
