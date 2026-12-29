import { wrapMeasured } from '@shop/printing'
import type { BillRow } from './billShare'

/*
 * The part of sharing a bill and printing the logo that needs a canvas: the
 * phone has one, the test machine does not, so everything that can be decided
 * without drawing is decided elsewhere (billShare.ts, @shop/printing/logo)
 * and tests put a stand-in in place of this file.
 *
 * The colours here are ink on white paper for a picture that leaves the app;
 * they are not screen colours and do not follow the light or dark look.
 */

const INK = '#111111'
const SOFT = '#555555'
const LINE = '#bbbbbb'
const PAPER = '#ffffff'
const FAMILY = '"Noto Sans Malayalam", "Noto Sans", Roboto, Arial, sans-serif'

/** The picture's width in pixels: sharp on a phone, small enough to send quickly. */
export const BILL_PICTURE_WIDTH = 1080
/** A very long bill is drawn smaller rather than as a picture too tall for the phone to make. */
const MAX_HEIGHT = 12000

/** Loads a picture from a data: address. Rejects when it cannot be read, or after `waitMs`. */
export function loadPicture(src: string, waitMs = 1500): Promise<HTMLImageElement> {
  return new Promise((done, failed) => {
    if (typeof Image === 'undefined') { failed(new Error('This phone cannot read the picture.')); return }
    const image = new Image()
    const timer = setTimeout(() => failed(new Error('This phone cannot read the picture.')), waitMs)
    image.onload = () => { clearTimeout(timer); done(image) }
    image.onerror = () => { clearTimeout(timer); failed(new Error('This phone cannot read the picture.')) }
    image.src = src
  })
}

/** A picture's pixels (RGBA, see-through kept), for the logo on the receipt printer. */
export async function picturePixels(src: string, waitMs = 1500): Promise<{ pixels: Uint8ClampedArray; width: number; height: number }> {
  const image = await loadPicture(src, waitMs)
  const width = image.naturalWidth
  const height = image.naturalHeight
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const pen = canvas.getContext('2d', { willReadFrequently: true })
  if (!pen || !(width > 0) || !(height > 0)) throw new Error('This phone cannot read the picture.')
  pen.drawImage(image, 0, 0)
  return { pixels: pen.getImageData(0, 0, width, height).data, width, height }
}

interface Cell { text: string; x: number; width: number; align: 'left' | 'center' | 'right'; font: string; colour: string; lines?: string[] }
interface Piece { cells: Cell[]; lineHeight: number; before: number; after: number; rule?: boolean; box?: boolean; logo?: { width: number; height: number }; height?: number }

/** The rows as pieces to draw, for a picture `k` times the usual size. */
function pieces(rows: BillRow[], k: number, logo: HTMLImageElement | null): { list: Piece[]; width: number; pad: number } {
  const width = Math.round(BILL_PICTURE_WIDTH * k)
  const pad = Math.round(56 * k)
  const inner = width - pad * 2
  const px = (size: number) => Math.round(size * k)
  const font = (size: number, bold = false) => `${bold ? 'bold ' : ''}${px(size)}px ${FAMILY}`
  // Item columns: number, name (what is left), quantity, rate, amount.
  const no = px(64)
  const qty = px(190)
  const rate = px(170)
  const amount = px(200)
  const name = inner - no - qty - rate - amount
  const list: Piece[] = []
  for (const row of rows) {
    const bold = row.emphasis === 'bold' || row.emphasis === 'due'
    const soft = row.emphasis === 'soft'
    if (row.kind === 'logo') {
      if (!logo) continue
      const scale = Math.min(px(380) / logo.naturalWidth, px(240) / logo.naturalHeight)
      list.push({ cells: [], lineHeight: 0, before: 0, after: px(20), logo: { width: Math.max(1, Math.round(logo.naturalWidth * scale)), height: Math.max(1, Math.round(logo.naturalHeight * scale)) } })
    } else if (row.kind === 'rule') {
      list.push({ cells: [], lineHeight: 0, before: px(16), after: px(16), rule: true })
    } else if (row.kind === 'stamp') {
      list.push({ cells: [{ text: row.left ?? '', x: pad, width: inner, align: 'center', font: font(42, true), colour: INK }], lineHeight: px(60), before: px(14), after: px(30), box: true })
    } else if (row.kind === 'shop') {
      list.push({ cells: [{ text: row.left ?? '', x: pad, width: inner, align: 'center', font: font(58, true), colour: INK }], lineHeight: px(74), before: 0, after: px(6) })
    } else if (row.kind === 'centre') {
      list.push({ cells: [{ text: row.left ?? '', x: pad, width: inner, align: 'center', font: font(soft ? 30 : 34, bold), colour: soft ? SOFT : INK }], lineHeight: px(soft ? 42 : 48), before: 0, after: px(2) })
    } else if (row.kind === 'pair' || row.kind === 'sub' || row.kind === 'total') {
      const size = row.kind === 'total' ? 54 : row.emphasis === 'due' ? 42 : row.kind === 'sub' || soft ? 30 : 34
      const heavy = bold || row.kind === 'total'
      const colour = row.kind === 'sub' || soft ? SOFT : INK
      const indent = row.kind === 'sub' ? px(40) : 0
      // The value keeps the room it needs (measured when drawn); the words take the rest and wrap.
      list.push({
        cells: [
          { text: row.left ?? '', x: pad + indent, width: -1, align: 'left', font: font(size, heavy), colour },
          { text: row.right ?? '', x: pad, width: inner, align: 'right', font: font(size, heavy), colour },
        ],
        lineHeight: px(Math.round(size * 1.4)), before: row.kind === 'total' ? px(8) : 0, after: px(row.kind === 'total' ? 8 : 2),
      })
    } else if (row.kind === 'head' || row.kind === 'item') {
      const cells = row.cells ?? []
      const heavy = row.kind === 'head'
      const size = heavy ? 30 : 34
      const colour = heavy ? SOFT : INK
      list.push({
        cells: [
          { text: cells[0] ?? '', x: pad, width: no, align: 'left', font: font(size, heavy), colour: SOFT },
          { text: cells[1] ?? '', x: pad + no, width: name - px(12), align: 'left', font: font(size, heavy), colour },
          { text: cells[2] ?? '', x: pad + no + name, width: qty, align: 'right', font: font(size, heavy), colour },
          { text: cells[3] ?? '', x: pad + no + name + qty, width: rate, align: 'right', font: font(size, heavy), colour },
          { text: cells[4] ?? '', x: pad + no + name + qty + rate, width: amount, align: 'right', font: font(size, heavy), colour },
        ],
        lineHeight: px(46), before: row.kind === 'item' ? px(8) : 0, after: 0,
      })
    } else if (row.kind === 'note') {
      list.push({ cells: [{ text: row.left ?? '', x: pad + no, width: inner - no, align: 'left', font: font(28, bold), colour: SOFT }], lineHeight: px(38), before: 0, after: 0 })
    } else if (row.kind === 'gst') {
      const cells = row.cells ?? []
      const each = Math.floor(inner / Math.max(1, cells.length))
      list.push({ cells: cells.map((text, at) => ({ text, x: pad + at * each, width: each, align: at === 0 ? 'left' as const : 'right' as const, font: font(30, bold), colour: bold ? SOFT : INK })), lineHeight: px(42), before: 0, after: 0 })
    }
  }
  return { list, width, pad }
}

type Pen = CanvasRenderingContext2D

/** Wraps each cell's words to its box and works out how tall every piece is. Returns the whole height. */
function measure(pen: Pen, list: Piece[], width: number, pad: number): number {
  let total = pad
  for (const piece of list) {
    let lines = piece.cells.length ? 1 : 0
    // In a pair the value on the right is measured first; the words on the left get what it leaves.
    const value = piece.cells.length === 2 && piece.cells[0].width < 0 ? piece.cells[1] : null
    let taken = 0
    if (value) {
      pen.font = value.font
      taken = value.text ? Math.min(pen.measureText(value.text).width, value.width * 0.6) + pad / 2 : 0
    }
    for (const cell of piece.cells) {
      pen.font = cell.font
      if (cell.width < 0) cell.width = Math.max(1, width - pad - cell.x - taken)
      cell.lines = cell === value ? [cell.text] : wrapMeasured(cell.text, cell.width, (text) => pen.measureText(text).width)
      lines = Math.max(lines, cell.lines.length)
    }
    piece.height = piece.before + (piece.logo ? piece.logo.height : lines * piece.lineHeight) + piece.after
    total += piece.height
  }
  return Math.ceil(total + pad)
}

function paint(pen: Pen, list: Piece[], width: number, height: number, pad: number, logo: HTMLImageElement | null): void {
  pen.fillStyle = PAPER
  pen.fillRect(0, 0, width, height)
  pen.textBaseline = 'middle'
  let y = pad
  for (const piece of list) {
    const top = y + piece.before
    if (piece.logo && logo) pen.drawImage(logo, Math.round((width - piece.logo.width) / 2), top, piece.logo.width, piece.logo.height)
    if (piece.rule) {
      pen.fillStyle = LINE
      pen.fillRect(pad, top, width - pad * 2, Math.max(2, Math.round(width / 540)))
    }
    if (piece.box) {
      pen.strokeStyle = INK
      pen.lineWidth = Math.max(3, Math.round(width / 270))
      pen.strokeRect(pad, y, width - pad * 2, (piece.height ?? 0) - piece.after / 2)
    }
    for (const cell of piece.cells) {
      pen.font = cell.font
      pen.fillStyle = cell.colour
      pen.textAlign = cell.align
      const x = cell.align === 'center' ? cell.x + cell.width / 2 : cell.align === 'right' ? cell.x + cell.width : cell.x
      // The fourth argument squeezes a single word that is wider than its box.
      ;(cell.lines ?? []).forEach((text, line) => pen.fillText(text, x, top + line * piece.lineHeight + piece.lineHeight / 2, cell.width))
    }
    y += piece.height ?? 0
  }
}

/**
 * The rows drawn as a PNG picture on white, about 1080 pixels wide.
 * A logo that cannot be read is left out; the bill is still drawn.
 */
export async function drawBillPicture(rows: BillRow[], logoSrc: string | null): Promise<Uint8Array> {
  if (typeof document === 'undefined') throw new Error('This phone cannot draw the bill as a picture.')
  const logo = logoSrc ? await loadPicture(logoSrc).catch(() => null) : null
  const probe = document.createElement('canvas').getContext('2d')
  if (!probe) throw new Error('This phone cannot draw the bill as a picture.')
  let k = 1
  let laid = pieces(rows, k, logo)
  let height = measure(probe, laid.list, laid.width, laid.pad)
  if (height > MAX_HEIGHT) {
    k = Math.max(0.5, MAX_HEIGHT / height)
    laid = pieces(rows, k, logo)
    height = measure(probe, laid.list, laid.width, laid.pad)
  }
  const canvas = Object.assign(document.createElement('canvas'), { width: laid.width, height })
  const pen = canvas.getContext('2d')
  if (!pen) throw new Error('This phone cannot draw the bill as a picture.')
  paint(pen, laid.list, laid.width, height, laid.pad, logo)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!blob || blob.size === 0) throw new Error('This phone cannot draw the bill as a picture.')
  return new Uint8Array(await blob.arrayBuffer())
}
