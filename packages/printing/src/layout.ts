/*
 * A printed document as a list of blocks, with no printer or platform code:
 * text, rows of columns, rules, a QR code, an image, feed, cut and the cash
 * drawer pulse. layoutDocument() turns the blocks into print lines for one
 * paper width; encode.ts turns those into ESC/POS bytes.
 *
 * Text rule: a line made only of printable ASCII is printed with the
 * printer's own font (fast and crisp). A line with any other character
 * (Malayalam) cannot be, so it becomes a "raster line" that is drawn as an
 * image by the app's rasterizer.
 *
 * The rupee sign and a few other signs the printer font lacks are first
 * replaced by plain text ("₹" becomes "Rs."), so an amount alone never forces
 * a line to be an image. A line that is drawn as an image keeps its "₹".
 */
import { isPrintableAscii, sizeWidthScale, type TextAlign, type TextSize } from './escpos'
import { CHAR_WIDTH_DOTS, paperColumns, type PaperWidth } from './paper'
import type { RasterImage } from './raster'

/** One column of a row. */
export interface RowCell {
  text: string
  /**
   * Width in characters of normal size. 'auto' = as wide as its text.
   * Left out = takes what the other cells leave (long text wraps onto more lines).
   */
  width?: number | 'auto'
  /** Left unless set. */
  align?: TextAlign
}

export type PrintBlock =
  /** A paragraph: wrapped at the paper width; "\n" starts a new line. */
  | { kind: 'text'; text: string; align?: TextAlign; bold?: boolean; size?: TextSize }
  /** Columns side by side, e.g. a label on the left and an amount on the right. */
  | { kind: 'row'; cells: RowCell[]; bold?: boolean; size?: TextSize }
  /** A line across the paper. */
  | { kind: 'rule' }
  /** A QR code holding `data`, centred. `moduleSize` = dots per square (6 on 80 mm, 5 on 58 mm unless set). */
  | { kind: 'qr'; data: string; moduleSize?: number }
  /** A ready 1-bit image, e.g. the shop's logo. Centred unless set. */
  | { kind: 'image'; image: RasterImage; align?: TextAlign }
  /** Blank lines. */
  | { kind: 'feed'; lines: number }
  /** Feed past the cutter and cut the paper. */
  | { kind: 'cut' }
  /** Open the cash drawer plugged into the printer. */
  | { kind: 'drawer' }

/** Something to print: blocks laid out for one paper width. */
export interface PrintDocument {
  paperWidth: PaperWidth
  blocks: PrintBlock[]
}

/** One piece of text of a raster line and the box (in printer dots) it must be drawn in. */
export interface RasterCell {
  text: string
  align: TextAlign
  /** Left edge and width of the box, in dots from the paper's left edge. */
  x: number
  width: number
}

/**
 * A line the printer font cannot print. The rasterizer draws every cell's text
 * inside its box (wrapping onto more rows if it is too long) and returns the image.
 */
export interface RasterLine {
  cells: RasterCell[]
  bold: boolean
  size: TextSize
}

/** A document ready to print: one entry per printed line or command. */
export type LaidItem =
  /** Printable ASCII, never wider than the paper. */
  | { kind: 'text'; text: string; align: TextAlign; bold: boolean; size: TextSize }
  | { kind: 'raster'; line: RasterLine }
  | { kind: 'rule' }
  | { kind: 'qr'; data: string; moduleSize: number }
  | { kind: 'image'; image: RasterImage; align: TextAlign }
  | { kind: 'feed'; lines: number }
  | { kind: 'cut' }
  | { kind: 'drawer' }

const REPLACEMENTS: Array<[RegExp, string]> = [
  [/₹\s*/g, 'Rs.'],
  [/×/g, 'x'],
  [/[\u2013\u2014\u2212]/g, '-'],
  [/[\u2018\u2019]/g, "'"],
  [/[\u201c\u201d]/g, '"'],
  [/[·\u2022]/g, '-'],
  [/\u2026/g, '...'],
  [/\u2192/g, '>'],
  [/[\u00a0\u2009\u202f\t]/g, ' '],
]

/**
 * Signs the printer font lacks, as plain text: "₹" becomes "Rs.", "×" "x",
 * long dashes "-", curly quotes straight ones, a middle dot "-", odd spaces a
 * space. Malayalam and other letters are left as they are.
 */
export function asciiFallback(text: string): string {
  let out = String(text ?? '')
  for (const [pattern, plain] of REPLACEMENTS) out = out.replace(pattern, plain)
  return out
}

/** Word-wraps to `width` columns; words longer than a line are split. */
export function wrap(text: string, width: number): string[] {
  const size = Math.max(1, Math.floor(width))
  const lines: string[] = []
  let current = ''
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    let rest = word
    while (rest.length > size) {
      if (current) lines.push(current)
      current = ''
      lines.push(rest.slice(0, size))
      rest = rest.slice(size)
    }
    if (!rest) continue
    if (!current) current = rest
    else if (current.length + 1 + rest.length <= size) current += ` ${rest}`
    else {
      lines.push(current)
      current = rest
    }
  }
  if (current) lines.push(current)
  return lines.length ? lines : ['']
}

/** Left text and right text on one line of `width` columns; the left is cut short if they do not both fit. */
export function leftRight(left: string, right: string, width: number): string {
  const shownRight = right.slice(0, width)
  const space = width - shownRight.length
  const cutLeft = left.length > space - 1 ? left.slice(0, Math.max(space - 1, 0)) : left
  return (cutLeft + ' '.repeat(Math.max(width - cutLeft.length - shownRight.length, cutLeft ? 1 : 0)) + shownRight).slice(0, width)
}

const charCount = (text: string) => [...text].length

/**
 * The width of each cell, in characters, on a line of `columns`. Fixed and
 * 'auto' widths are kept (cut down if together they are wider than the line);
 * cells with no width share what is left. In a row that has a cell with no
 * width, a fixed cell whose text does not fit is widened to hold it.
 */
export function resolveWidths(cells: RowCell[], columns: number): number[] {
  let left = columns
  // A number wider than its column borrows from the flexible cell (with a space before it) rather than lose digits.
  const canGrow = cells.some((cell) => cell.width === undefined)
  const widths = cells.map((cell, index) => {
    if (cell.width === undefined) return -1
    const declared = cell.width === 'auto' ? charCount(cell.text) : Math.max(0, Math.floor(cell.width))
    const needed = canGrow && cell.width !== 'auto' && charCount(cell.text) >= declared && cell.text.trim() ? charCount(cell.text) + (index > 0 ? 1 : 0) : declared
    const wanted = Math.max(declared, needed)
    const given = Math.min(wanted, left)
    left -= given
    return given
  })
  const flexible = widths.filter((width) => width < 0).length
  let share = flexible ? Math.floor(left / flexible) : 0
  let extra = flexible ? left - share * flexible : 0
  return widths.map((width) => {
    if (width >= 0) return width
    const given = share + (extra > 0 ? 1 : 0)
    if (extra > 0) extra -= 1
    return given
  })
}

/** A flexible cell too narrow for its text: the row is then printed one cell per line. */
function needsStacking(cells: RowCell[], widths: number[]): boolean {
  return cells.some((cell, index) => cell.width === undefined && widths[index] < 6 && charCount(cell.text) > widths[index])
}

function pad(text: string, width: number, align: TextAlign): string {
  if (text.length >= width) return align === 'right' ? text.slice(text.length - width) : text.slice(0, width)
  const space = width - text.length
  if (align === 'right') return ' '.repeat(space) + text
  if (align === 'center') return ' '.repeat(Math.floor(space / 2)) + text + ' '.repeat(space - Math.floor(space / 2))
  return text + ' '.repeat(space)
}

/**
 * Lays a row out as text lines of at most `columns` characters. Fixed cells
 * are padded or cut to their width (numbers on the right keep their last
 * digits); a cell with no width wraps onto more lines, keeping one space
 * before the next column.
 */
export function fitColumns(cells: RowCell[], columns: number): string[] {
  const widths = resolveWidths(cells, columns)
  if (needsStacking(cells, widths)) {
    return cells.filter((cell) => cell.text.trim()).flatMap((cell) => wrap(cell.text, columns).map((line) => pad(line, columns, cell.align ?? 'left').trimEnd()))
  }
  const columnsOfLines = cells.map((cell, index) => {
    const width = widths[index]
    if (width <= 0) return []
    if (cell.width !== undefined) return [cell.text]
    const gutter = index < cells.length - 1 && width > 1 ? 1 : 0
    return cell.text.trim() ? wrap(cell.text, width - gutter) : []
  })
  const count = Math.max(1, ...columnsOfLines.map((lines) => lines.length))
  const out: string[] = []
  for (let line = 0; line < count; line += 1) {
    out.push(cells.map((cell, index) => pad(columnsOfLines[index][line] ?? '', widths[index], cell.align ?? 'left')).join('').slice(0, columns).trimEnd())
  }
  return out
}

/** The same row as boxes in printer dots, for a line that has to be drawn. */
function rasterCells(cells: RowCell[], columns: number, charDots: number): RasterCell[] {
  const widths = resolveWidths(cells, columns)
  if (needsStacking(cells, widths)) return []
  const out: RasterCell[] = []
  let x = 0
  cells.forEach((cell, index) => {
    if (cell.text.trim() && widths[index] > 0) out.push({ text: cell.text.trim(), align: cell.align ?? 'left', x: x * charDots, width: widths[index] * charDots })
    x += widths[index]
  })
  return out
}

export interface LayoutOptions {
  /** Every text line becomes a raster line, ASCII too (used to print the whole document as one image). */
  rasterAll?: boolean
}

/**
 * The blocks as print lines for the document's paper width. Pure: the same
 * document always gives the same lines.
 */
export function layoutDocument(doc: PrintDocument, options: LayoutOptions = {}): LaidItem[] {
  const paper = paperColumns(doc.paperWidth)
  const paperDotsWide = paper * CHAR_WIDTH_DOTS
  const items: LaidItem[] = []
  const textBlock = (text: string, align: TextAlign, bold: boolean, size: TextSize) => {
    const columns = paper / sizeWidthScale(size)
    for (const paragraph of text.split('\n')) {
      const plain = asciiFallback(paragraph)
      if (isPrintableAscii(plain) && !options.rasterAll) {
        for (const line of wrap(plain, columns)) items.push({ kind: 'text', text: line, align, bold, size })
      } else if (paragraph.trim()) {
        items.push({ kind: 'raster', line: { cells: [{ text: paragraph.trim(), align, x: 0, width: paperDotsWide }], bold, size } })
      } else {
        items.push({ kind: 'feed', lines: 1 })
      }
    }
  }
  for (const block of doc.blocks) {
    if (block.kind === 'text') {
      textBlock(block.text, block.align ?? 'left', Boolean(block.bold), block.size ?? 'normal')
    } else if (block.kind === 'row') {
      const size = block.size ?? 'normal'
      const bold = Boolean(block.bold)
      const columns = paper / sizeWidthScale(size)
      const plain = block.cells.map((cell) => ({ ...cell, text: asciiFallback(cell.text) }))
      if (plain.every((cell) => isPrintableAscii(cell.text)) && !options.rasterAll) {
        for (const text of fitColumns(plain, columns)) items.push({ kind: 'text', text, align: 'left', bold, size })
      } else {
        const cells = rasterCells(block.cells, columns, CHAR_WIDTH_DOTS * sizeWidthScale(size))
        if (cells.length) items.push({ kind: 'raster', line: { cells, bold, size } })
        // Too narrow for columns: each cell on its own line.
        else for (const cell of block.cells) if (cell.text.trim()) textBlock(cell.text, cell.align ?? 'left', bold, size)
      }
    } else if (block.kind === 'qr') {
      items.push({ kind: 'qr', data: block.data, moduleSize: block.moduleSize ?? (doc.paperWidth === 58 ? 5 : 6) })
    } else if (block.kind === 'image') {
      items.push({ kind: 'image', image: block.image, align: block.align ?? 'center' })
    } else if (block.kind === 'feed') {
      items.push({ kind: 'feed', lines: Math.max(0, Math.floor(block.lines)) })
    } else {
      items.push({ kind: block.kind })
    }
  }
  return items
}

/** The text of a raster line as one string (cells joined), e.g. for a preview. */
export const rasterLineText = (line: RasterLine): string => line.cells.map((cell) => cell.text).join('  ')

/**
 * The document as plain text, one string per printed line, for a screen
 * preview and for tests. Lines the printer would draw as an image are shown
 * as their text; a QR code as "[QR <data>]".
 */
export function documentToText(doc: PrintDocument): string[] {
  const columns = paperColumns(doc.paperWidth)
  const out: string[] = []
  for (const item of layoutDocument(doc)) {
    if (item.kind === 'text') {
      const width = columns / sizeWidthScale(item.size)
      const space = Math.max(width - item.text.length, 0)
      out.push(item.align === 'center' ? ' '.repeat(Math.floor(space / 2)) + item.text : item.align === 'right' ? ' '.repeat(space) + item.text : item.text)
    } else if (item.kind === 'raster') out.push(rasterLineText(item.line))
    else if (item.kind === 'rule') out.push('-'.repeat(columns))
    else if (item.kind === 'qr') out.push(`[QR ${item.data}]`)
    else if (item.kind === 'image') out.push('[image]')
    else if (item.kind === 'feed') for (let line = 0; line < item.lines; line += 1) out.push('')
  }
  return out
}

/**
 * Word-wraps text to a width given by a measuring function (a canvas's
 * measureText), for text whose width cannot be counted in characters
 * (Malayalam). A single word wider than the line is kept whole on its own
 * line; the drawer squeezes it to fit.
 */
export function wrapMeasured(text: string, maxWidth: number, measure: (text: string) => number): string[] {
  const lines: string[] = []
  let current = ''
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const joined = current ? `${current} ${word}` : word
    if (!current || measure(joined) <= maxWidth) current = joined
    else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines.length ? lines : ['']
}
