/*
 * Product labels (barcode stickers and shelf labels) as a model with no
 * printer or platform code: where each piece of text, the barcode and the
 * frame sit on the sticker, in printer dots. A driver (tspl.ts today; ZPL or
 * another language later) turns the model into the printer's commands, and
 * the screen draws the same model as the preview, so what is shown is what is
 * printed.
 *
 * The rules (which lines, the barcode kind, the sizes) are the old
 * application's (src/main/labels.ts and shared/labelSetup.ts). What is new is
 * that the label is placed in dots here and not by a browser.
 *
 * Text rule, the same as on receipts: text made only of printable ASCII can be
 * printed with the printer's own letters; anything else (Malayalam, the rupee
 * sign) must be drawn as a picture. Each text element says which it is
 * (`draw`) and also carries plain lines to print when it cannot be drawn.
 */
import { LABEL_SIZE_LIMITS, LABEL_SIZES, type LabelKind, type LabelLine } from '@shop/core/labelSetup'
import { isValidEan13 } from '@shop/core/scaleBarcode'
import { isPrintableAscii, type TextAlign } from './escpos'
import { asciiFallback, wrap } from './layout'

/**
 * The letter sizes a label uses, as the box one letter takes, in dots. They
 * are the fixed sizes every label printer language has (TSPL fonts 1 to 5),
 * so a driver never has to guess how wide a line will print.
 */
export type LabelFont = 'tiny' | 'small' | 'normal' | 'large' | 'huge'
export const LABEL_FONTS: Record<LabelFont, { width: number; height: number }> = {
  tiny: { width: 8, height: 12 },
  small: { width: 12, height: 20 },
  normal: { width: 16, height: 24 },
  large: { width: 24, height: 32 },
  huge: { width: 32, height: 48 },
}

export type LabelRole = 'name' | 'ml' | 'variant' | 'code' | 'price' | 'mrp' | 'shop' | 'foot'

/** A piece of text and the box it must stay inside, in dots from the sticker's top left corner. */
export interface LabelTextElement {
  kind: 'text'
  role: LabelRole
  /** The text as the shop wrote it (may have Malayalam or "₹"). */
  text: string
  /** True when the printer's own letters cannot print `text`: it must be drawn as a picture. */
  draw: boolean
  /** `text` in plain letters, already wrapped to fit the box in `font`. Printed as it is when `draw` is false, and in place of the picture when nothing can draw. */
  lines: string[]
  x: number
  y: number
  width: number
  height: number
  align: TextAlign
  font: LabelFont
  bold: boolean
}

export type LabelSymbology = 'code128' | 'ean13'

export interface LabelBarcodeElement {
  kind: 'barcode'
  symbology: LabelSymbology
  data: string
  /** Left edge of the first bar. */
  x: number
  y: number
  /** Width of the bars in dots (`modules` × `module`), without quiet zones. */
  width: number
  height: number
  /** Dots in the narrowest bar. */
  module: number
  modules: number
  /** Widths in modules, bar then space then bar…, starting with a bar. */
  bars: number[]
}

/** A frame (the test label's), drawn inside the box. */
export interface LabelBoxElement {
  kind: 'box'
  x: number
  y: number
  width: number
  height: number
  thickness: number
}

export type LabelElement = LabelTextElement | LabelBarcodeElement | LabelBoxElement

/** The sticker: its size on the roll and the same in printer dots. */
export interface LabelSheet {
  widthMm: number
  heightMm: number
  /** The space between two stickers on the roll. */
  gapMm: number
  dotsPerMm: number
  widthDots: number
  heightDots: number
}

export interface LaidLabel {
  elements: LabelElement[]
  copies: number
}

/** What a label driver prints: the sticker and one entry per different label. */
export interface LabelJob extends LabelSheet {
  labels: LaidLabel[]
}

export interface LabelProduct {
  name: string
  nameMl?: string | null
  shortName?: string | null
  barcode?: string | null
  sellingPrice: number
  mrp?: number | null
  unit?: string | null
  size?: string | null
  colour?: string | null
}

export interface LabelOptions {
  /** 'barcode' (a sticker for the product) unless set; 'shelf' is the price label for the shelf edge. */
  kind?: LabelKind
  /** The sticker in millimetres; 50 × 25 unless set. */
  size?: { width: number; height: number }
  /** 2 mm unless set. */
  gapMm?: number
  /** 203 unless set (8 dots per mm; 300 gives 12). */
  dpi?: 203 | 300
  /** Lines to leave off a barcode sticker. */
  hide?: readonly LabelLine[]
  /** Printed small at the bottom of a barcode sticker when there is room. */
  shopName?: string
}

export const DEFAULT_LABEL_SIZE = LABEL_SIZES.barcode
export const DEFAULT_LABEL_GAP_MM = 2
/** Copies of one product's label, and labels in one print, as in the old application. */
export const MAX_LABEL_COPIES = 100
export const MAX_LABELS = 1000
/** White kept clear on each side of the bars, in millimetres; the sticker's edge gives the rest of the quiet zone. */
export const BAR_MARGIN_MM = 2.5
/** The narrowest bar is at most this many dots (0.5 mm at 203 dpi). */
export const MAX_BAR_DOTS = 4

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The sticker in dots. A size outside what a label printer takes is brought inside. */
export function labelSheet(options: Pick<LabelOptions, 'kind' | 'size' | 'gapMm' | 'dpi'> = {}): LabelSheet {
  const usual = LABEL_SIZES[options.kind ?? 'barcode']
  const limits = LABEL_SIZE_LIMITS
  const side = (value: unknown, fallback: number, min: number, max: number) => {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? clamp(Math.round(n * 10) / 10, min, max) : fallback
  }
  const widthMm = side(options.size?.width, usual.width, limits.minWidth, limits.maxWidth)
  const heightMm = side(options.size?.height, usual.height, limits.minHeight, limits.maxHeight)
  const gap = Number(options.gapMm)
  const gapMm = Number.isFinite(gap) && gap >= 0 ? Math.min(Math.round(gap * 10) / 10, 20) : DEFAULT_LABEL_GAP_MM
  const dotsPerMm = options.dpi === 300 ? 12 : 8
  return { widthMm, heightMm, gapMm, dotsPerMm, widthDots: Math.round(widthMm * dotsPerMm), heightDots: Math.round(heightMm * dotsPerMm) }
}

/** ₹450 or ₹450.50: whole rupees are printed without paise, so the price can be large. */
export function labelMoney(amount: number | null | undefined): string {
  const value = Math.round((Number(amount) || 0) * 100) / 100
  return `₹${Number.isInteger(value) ? value : value.toFixed(2)}`
}

/** 1 to 100 copies; anything odd is 1. */
export function labelCopies(value: unknown): number {
  const copies = Math.floor(Number(value))
  return Number.isFinite(copies) ? clamp(copies, 1, MAX_LABEL_COPIES) : 1
}

/** "One per unit in stock": the whole units in stock, at least 1 and at most 100. */
export const copiesForStock = (stock: number | null | undefined): number => labelCopies(Math.max(1, Math.floor(Number(stock) || 0)))

/** How many stickers the job feeds. */
export const labelCount = (job: Pick<LabelJob, 'labels'>): number => job.labels.reduce((sum, label) => sum + label.copies, 0)

// ---------- barcodes ----------

const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]
const START_B = 104
const START_C = 105
const SWITCH_TO_B = 100
const STOP = 106

/**
 * The shortest Code 128 for `text`, as symbol values (start, data, check,
 * stop): a code of digits only goes in set C, two digits to a symbol (an odd
 * last digit in set B); anything else is set B. The old application's rule.
 */
export function code128Values(text: string): number[] {
  if (!text || !/^[\x20-\x7e]+$/.test(text)) throw new Error('A barcode can only hold plain letters, digits and signs.')
  const data: number[] = []
  let start = START_B
  if (/^\d{4,}$/.test(text)) {
    start = START_C
    const pairs = text.length - (text.length % 2)
    for (let i = 0; i < pairs; i += 2) data.push(Number(text.slice(i, i + 2)))
    if (text.length % 2) data.push(SWITCH_TO_B, text.charCodeAt(text.length - 1) - 32)
  } else {
    for (const char of text) data.push(char.charCodeAt(0) - 32)
  }
  const check = data.reduce((sum, value, index) => sum + value * (index + 1), start) % 103
  return [start, ...data, check, STOP]
}

/** Code 128 as widths in modules, bar then space…, starting with a bar; no quiet zones. */
export function code128Bars(text: string): number[] {
  return code128Values(text).flatMap((value) => [...CODE128_PATTERNS[value]].map(Number))
}

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

/** EAN-13 as widths in modules (95 in all), bar then space…, starting with a bar; no quiet zones. */
export function ean13Bars(code: string): number[] {
  if (!/^\d{13}$/.test(code) || !isValidEan13(code)) throw new Error('This is not an EAN-13 barcode.')
  const digits = [...code].map(Number)
  const right = (digit: number) => [...EAN_L[digit]].map((bit) => (bit === '1' ? '0' : '1')).join('')
  const left = (digit: number, set: string) => (set === 'L' ? EAN_L[digit] : [...right(digit)].reverse().join(''))
  const parity = EAN_PARITY[digits[0]]
  const bits = `101${digits.slice(1, 7).map((digit, index) => left(digit, parity[index])).join('')}01010${digits.slice(7).map(right).join('')}101`
  const runs: number[] = []
  let last = ''
  for (const bit of bits) {
    if (bit === last) runs[runs.length - 1] += 1
    else runs.push(1)
    last = bit
  }
  return runs
}

/**
 * Which barcode a code is printed as: EAN-13 when it is 13 digits with a
 * correct check digit (packed goods, and the shop's own "2…" codes), Code 128
 * for any other code in plain letters and digits, none when the code is empty
 * or has letters a barcode cannot hold.
 */
export function barcodeFor(code: string | null | undefined): { symbology: LabelSymbology; data: string; bars: number[] } | null {
  const data = String(code ?? '').trim()
  if (!data) return null
  if (/^\d{13}$/.test(data) && isValidEan13(data)) return { symbology: 'ean13', data, bars: ean13Bars(data) }
  if (/^[\x20-\x7e]+$/.test(data) && data.length <= 40) return { symbology: 'code128', data, bars: code128Bars(data) }
  return null
}

/**
 * A printer that makes Code 128 itself chooses its own sets and may need a
 * symbol or two more than the shortest form above; the bar width is chosen
 * with this many spare modules so its barcode still fits the sticker.
 */
const CODE128_SPARE_MODULES = 22

// ---------- text ----------

/** Text in the printer's own letters: known signs as words ("₹" as "Rs."), "?" for the rest. */
export function plainLabelText(text: string): string {
  return [...asciiFallback(String(text ?? ''))].map((char) => (/[\x20-\x7e]/.test(char) ? char : '?')).join('').replace(/\s+/g, ' ').trim()
}

type FontChoice = readonly [font: LabelFont, maxLines: number]

/** The first choice of letter size in which the text fits the width; the last choice with the text cut short when none does. */
function fitText(text: string, widthDots: number, choices: readonly FontChoice[]): { font: LabelFont; lines: string[] } {
  const plain = plainLabelText(text)
  for (const [font, maxLines] of choices) {
    const columns = Math.floor(widthDots / LABEL_FONTS[font].width)
    if (columns < 1) continue
    const lines = wrap(plain, columns)
    if (lines.length <= maxLines) return { font, lines }
  }
  const [font, maxLines] = choices[choices.length - 1]
  const columns = Math.floor(widthDots / LABEL_FONTS[font].width)
  if (columns < 1) return { font, lines: [] }
  const all = wrap(plain, columns)
  const lines = all.slice(0, maxLines)
  // The cut is shown, when there is room to show it.
  if (all.length > maxLines && columns >= 5) lines[lines.length - 1] = `${lines[lines.length - 1].slice(0, columns - 2).trimEnd()}..`
  return { font, lines }
}

interface Piece {
  /** Elements with y counted from the top of the row. */
  elements: LabelElement[]
  height: number
}

function textPiece(role: LabelRole, text: string, x: number, width: number, choices: readonly FontChoice[], align: TextAlign, bold = false): Piece {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  const draw = !isPrintableAscii(clean)
  const fit = fitText(clean, width, choices)
  const plainHeight = fit.lines.length * LABEL_FONTS[fit.font].height
  // A drawn line gets at least the room of one line of the first (largest) choice: the picture is fitted into it.
  const height = draw ? Math.max(plainHeight, LABEL_FONTS[choices[0][0]].height) : plainHeight
  return { elements: [{ kind: 'text', role, text: clean, draw, lines: fit.lines, x, y: 0, width, height, align, font: fit.font, bold }], height }
}

const FONTS_DOWN: LabelFont[] = ['huge', 'large', 'normal', 'small', 'tiny']
const oneLine = (from: LabelFont, maxHeight = Infinity): FontChoice[] => {
  const fonts = FONTS_DOWN.slice(FONTS_DOWN.indexOf(from)).filter((font) => LABEL_FONTS[font].height <= maxHeight)
  return (fonts.length ? fonts : (['tiny'] as LabelFont[])).map((font) => [font, 1] as const)
}

/** The price on the right (or in the middle when alone) and "MRP ₹…" small on the left. */
function pricePiece(price: string, mrp: string, x: number, width: number, from: LabelFont, maxHeight = Infinity): Piece {
  const choices = oneLine(from, maxHeight)
  if (mrp && price) {
    const small = fitText(mrp, width, [['small', 1], ['tiny', 1]])
    const mrpWidth = (small.lines[0]?.length ?? 0) * LABEL_FONTS[small.font].width
    const room = width - mrpWidth - LABEL_FONTS.small.width
    const fits = choices.find(([font]) => plainLabelText(price).length * LABEL_FONTS[font].width <= room)
    // Both on one line only when the price keeps a readable size; otherwise the price alone.
    if (mrpWidth > 0 && fits && LABEL_FONTS[fits[0]].height >= Math.min(LABEL_FONTS.normal.height, LABEL_FONTS[choices[0][0]].height)) {
      const right = textPiece('price', price, x + width - room, room, choices.slice(choices.indexOf(fits)), 'right', true)
      const left = textPiece('mrp', mrp, x, mrpWidth, [[small.font, 1]], 'left')
      for (const element of left.elements) element.y = right.height - left.height
      return { elements: [...left.elements, ...right.elements], height: right.height }
    }
  }
  if (price) return textPiece('price', price, x, width, choices, 'center', true)
  return textPiece('mrp', mrp, x, width, [['small', 1], ['tiny', 1]], 'center')
}

interface Row {
  id: 'name' | 'ml' | 'variant' | 'barcode' | 'code' | 'price' | 'shop' | 'foot'
  piece: Piece
  /** A row that takes the room the others leave (the barcode): its least and most height. */
  stretch?: { min: number; max: number }
}

/** Puts the rows under one another, centred in the height, and gives the stretching row the room left over. */
function stack(rows: Row[], top: number, available: number, gap: number): LabelElement[] {
  const fixed = rows.reduce((sum, row) => sum + (row.stretch ? 0 : row.piece.height), 0) + gap * Math.max(0, rows.length - 1)
  const elastic = rows.find((row) => row.stretch)
  if (elastic?.stretch) elastic.piece.height = clamp(available - fixed, elastic.stretch.min, elastic.stretch.max)
  const used = fixed + (elastic ? elastic.piece.height : 0)
  let y = top + Math.max(0, Math.floor((available - used) / 2))
  const out: LabelElement[] = []
  for (const row of rows) {
    for (const element of row.piece.elements) {
      const placed = { ...element, y: y + element.y }
      if (placed.kind === 'barcode') placed.height = row.piece.height
      out.push(placed)
    }
    y += row.piece.height + gap
  }
  return out
}

const needed = (rows: Row[], gap: number) => rows.reduce((sum, row) => sum + (row.stretch ? row.stretch.min : row.piece.height), 0) + gap * Math.max(0, rows.length - 1)

function barcodeRow(code: string | null | undefined, sheet: LabelSheet): Row | null {
  const barcode = barcodeFor(code)
  if (!barcode) return null
  const d = sheet.dotsPerMm
  const modules = barcode.bars.reduce((sum, width) => sum + width, 0)
  const room = sheet.widthDots - 2 * Math.round(BAR_MARGIN_MM * d)
  const spare = barcode.symbology === 'code128' ? CODE128_SPARE_MODULES : 0
  const module = Math.min(MAX_BAR_DOTS * (d / 8), Math.floor(room / (modules + spare)))
  // Bars thinner than one dot cannot be printed: then only the code is printed, in digits.
  if (module < 1) return null
  const width = modules * module
  const element: LabelBarcodeElement = { kind: 'barcode', ...barcode, x: Math.floor((sheet.widthDots - width) / 2), y: 0, width, height: 0, module, modules }
  return { id: 'barcode', piece: { elements: [element], height: 0 }, stretch: { min: 5 * d, max: 18 * d } }
}

/**
 * One barcode sticker: name, Malayalam name, size and colour, the barcode,
 * its code in digits, MRP and price, the shop's name. When the sticker is
 * too small for all of it, lines are left off, the least needed first; the
 * price and the barcode go last.
 */
function layoutSticker(product: LabelProduct, sheet: LabelSheet, options: LabelOptions): LabelElement[] {
  const d = sheet.dotsPerMm
  const hidden = new Set<string>(options.hide ?? [])
  const padX = Math.round(1.5 * d)
  const padY = Math.round(1 * d)
  const gap = Math.round(d / 4)
  const inner = sheet.widthDots - 2 * padX
  const available = sheet.heightDots - 2 * padY
  const name = String(product.shortName || product.name || '').trim()
  const nameMl = String(product.nameMl ?? '').trim()
  const variant = [product.size, product.colour].map((part) => String(part ?? '').trim()).filter(Boolean).join(' / ')
  const code = String(product.barcode ?? '').trim()
  const price = hidden.has('price') ? '' : labelMoney(product.sellingPrice)
  const mrpValue = Number(product.mrp) || 0
  // MRP is printed only when it is above the price: that is when it tells the customer something.
  const mrp = !hidden.has('mrp') && mrpValue > (Number(product.sellingPrice) || 0) + 0.004 ? `MRP ${labelMoney(mrpValue)}` : ''
  const shop = String(options.shopName ?? '').trim()

  const nameRow = (lines: number): Row => ({ id: 'name', piece: textPiece('name', name, padX, inner, lines > 1 ? [['normal', 1], ['small', 1], ['small', 2], ['tiny', 2]] : [['normal', 1], ['small', 1], ['tiny', 1]], 'center', true) })
  const bars = barcodeRow(code, sheet)
  let rows: Row[] = []
  if (name && !hidden.has('name')) rows.push(nameRow(2))
  if (nameMl && !hidden.has('ml')) rows.push({ id: 'ml', piece: textPiece('ml', nameMl, padX, inner, [['normal', 1]], 'center') })
  if (variant) rows.push({ id: 'variant', piece: textPiece('variant', variant, padX, inner, [['small', 1], ['tiny', 1]], 'center') })
  if (bars) rows.push(bars)
  // Without bars the code is the only way to read it, so it stays. A long code goes onto two lines rather than lose its end.
  if (code && !(hidden.has('code') && bars)) rows.push({ id: 'code', piece: textPiece('code', code, padX, inner, [['small', 1], ['tiny', 1], ['tiny', 2]], 'center') })
  if (price || mrp) rows.push({ id: 'price', piece: pricePiece(price, mrp, padX, inner, 'large') })
  if (shop) rows.push({ id: 'shop', piece: textPiece('shop', shop, padX, inner, [['tiny', 1]], 'center') })

  const without = (id: Row['id']) => { rows = rows.filter((row) => row.id !== id) }
  const swap = (id: Row['id'], next: Row) => { rows = rows.map((row) => (row.id === id ? next : row)) }
  const steps: Array<() => void> = [
    () => without('shop'),
    () => { if (rows.some((row) => row.id === 'name')) swap('name', nameRow(1)) },
    () => without('ml'),
    () => without('variant'),
    () => without('name'),
    () => { for (const row of rows) if (row.stretch) row.stretch.min = 3 * d },
    () => {
      // No room for bars at all: the code in digits takes their place.
      if (!rows.some((row) => row.id === 'barcode')) return
      without('barcode')
      if (code && !rows.some((row) => row.id === 'code')) rows.splice(Math.max(0, rows.findIndex((row) => row.id === 'price')), 0, { id: 'code', piece: textPiece('code', code, padX, inner, [['tiny', 1]], 'center') })
    },
    () => {
      const others = needed(rows.filter((row) => row.id !== 'price'), gap)
      if (rows.some((row) => row.id === 'price')) swap('price', { id: 'price', piece: pricePiece(price, '', padX, inner, 'large', Math.max(LABEL_FONTS.tiny.height, available - others - gap)) })
    },
    () => without('code'),
  ]
  for (const step of steps) {
    if (needed(rows, gap) <= available) break
    step()
  }
  return stack(rows, padY, available, gap)
}

/** A shelf-edge label: the name, the price as large as fits (with the unit), then MRP, the saving and the code. */
function layoutShelf(product: LabelProduct, sheet: LabelSheet): LabelElement[] {
  const d = sheet.dotsPerMm
  const padX = Math.round(1.5 * d)
  const padY = Math.round(1 * d)
  const gap = Math.round(d / 4)
  const inner = sheet.widthDots - 2 * padX
  const available = sheet.heightDots - 2 * padY
  const name = String(product.name || '').trim()
  const nameMl = String(product.nameMl ?? '').trim()
  const mrp = Number(product.mrp) || 0
  const price = Number(product.sellingPrice) || 0
  const save = mrp > price + 0.004 ? Math.round((mrp - price) * 100) / 100 : 0
  const unit = String(product.unit ?? '').trim()
  const foot = [save ? `MRP ${labelMoney(mrp)}` : '', save ? `Save ${labelMoney(save)}` : '', String(product.barcode ?? '').trim()].filter(Boolean).join('  ')

  const nameRow = (lines: number): Row => ({ id: 'name', piece: textPiece('name', name, padX, inner, lines > 1 ? [['large', 1], ['normal', 1], ['normal', 2], ['small', 2]] : [['normal', 1], ['small', 1], ['tiny', 1]], 'left', true) })
  const priceRow = (maxHeight = Infinity): Row => ({ id: 'price', piece: textPiece('price', `${labelMoney(price)}${unit ? ` / ${unit}` : ''}`, padX, inner, oneLine('huge', maxHeight), 'left', true) })
  let rows: Row[] = []
  if (name) rows.push(nameRow(2))
  if (nameMl) rows.push({ id: 'ml', piece: textPiece('ml', nameMl, padX, inner, [['normal', 1]], 'left') })
  rows.push(priceRow())
  if (foot) rows.push({ id: 'foot', piece: textPiece('foot', foot, padX, inner, [['small', 1], ['tiny', 1]], 'left') })
  const without = (id: Row['id']) => { rows = rows.filter((row) => row.id !== id) }
  const swap = (id: Row['id'], next: Row) => { rows = rows.map((row) => (row.id === id ? next : row)) }
  const steps: Array<() => void> = [
    () => without('ml'),
    () => { if (rows.some((row) => row.id === 'name')) swap('name', nameRow(1)) },
    () => without('foot'),
    () => swap('price', priceRow(Math.max(LABEL_FONTS.tiny.height, available - needed(rows.filter((row) => row.id !== 'price'), gap) - gap))),
    () => without('name'),
    () => swap('price', priceRow(Math.max(LABEL_FONTS.tiny.height, available))),
  ]
  for (const step of steps) {
    if (needed(rows, gap) <= available) break
    step()
  }
  return stack(rows, padY, available, gap)
}

/** Where everything on one product's label goes. Pure: the same product and options always give the same label. */
export function layoutLabel(product: LabelProduct, options: LabelOptions = {}): LabelElement[] {
  const sheet = labelSheet(options)
  return options.kind === 'shelf' ? layoutShelf(product, sheet) : layoutSticker(product, sheet, options)
}

export interface LabelItem {
  product: LabelProduct
  /** 1 unless set; at most 100. */
  copies?: number
}

/** The print job for these products: one label each, with its copies. */
export function buildLabelJob(items: readonly LabelItem[], options: LabelOptions = {}): LabelJob {
  return { ...labelSheet(options), labels: items.map((item) => ({ elements: layoutLabel(item.product, options), copies: labelCopies(item.copies ?? 1) })) }
}

/** "50 × 25 mm", in letters every printer has. */
export const labelSizeText = (sheet: Pick<LabelSheet, 'widthMm' | 'heightMm'>): string => `${sheet.widthMm} x ${sheet.heightMm} mm`

/**
 * One sticker to check the printer's set-up: a frame that must sit just
 * inside the sticker's edge, the size in words, a barcode to scan
 * (TEST-1234) and "₹123", which is drawn as a picture and so shows whether
 * pictures come out the right way round.
 */
export function buildTestLabelJob(options: Pick<LabelOptions, 'size' | 'gapMm' | 'dpi'> = {}): LabelJob {
  const sheet = labelSheet(options)
  const d = sheet.dotsPerMm
  const inset = Math.round(d / 2)
  const frame: LabelBoxElement = { kind: 'box', x: inset, y: inset, width: sheet.widthDots - 2 * inset, height: sheet.heightDots - 2 * inset, thickness: Math.max(2, Math.round(d / 4)) }
  const elements = layoutSticker({ name: 'TEST LABEL - TOP', size: labelSizeText(sheet), barcode: 'TEST-1234', sellingPrice: 123 }, sheet, {})
  return { ...sheet, labels: [{ elements: [frame, ...elements], copies: 1 }] }
}
