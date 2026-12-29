/*
 * How the app reaches a printer. This package only makes bytes; the app's
 * Bluetooth code implements PrinterTransport and sends them.
 */
import { encodeDocument, type EncodedDocument, type EncodeOptions } from './encode'
import { drawerKickBytes } from './escpos'
import type { PrintDocument } from './layout'
import { paperDots, type PaperWidth } from './paper'

/** A connection to one printer (Bluetooth, later USB or network). The app writes this. */
export interface PrinterTransport {
  /** Sends the bytes to the printer; rejects if they could not all be sent. */
  send(bytes: Uint8Array): Promise<void>
}

/**
 * Turns a job into the bytes one kind of printer understands. `Job` is what
 * the driver prints: a PrintDocument for the receipt printer; a label printer
 * driver (TSPL or ZPL, written later) will take its own label job.
 */
export interface PrinterDriver<Job = unknown> {
  /** 'receipt' = roll paper (ESC/POS); 'label' = sticker printer. */
  readonly kind: 'receipt' | 'label'
  /** A name to show in Settings, e.g. "ESC/POS 80 mm". */
  readonly name: string
  /** The bytes that print the job. */
  build(job: Job): Promise<Uint8Array>
}

/** The receipt printer's driver: documents, plus the cash drawer plugged into the printer. */
export interface ReceiptPrinterDriver extends PrinterDriver<PrintDocument> {
  readonly kind: 'receipt'
  readonly paperWidth: PaperWidth
  /** Printable dots across (576 or 384). */
  readonly widthDots: number
  /** Like build(), with how the document was printed (text, mixed or image) and any lines that could not be drawn. */
  encode(job: PrintDocument): Promise<EncodedDocument>
  /** The bytes that open the cash drawer. */
  drawerKick(): Uint8Array
}

export interface EscPosDriverOptions extends EncodeOptions {
  paperWidth?: PaperWidth
  name?: string
}

/** The driver for an ESC/POS receipt printer (the shop's Posiflow KP307 and similar). */
export function createEscPosDriver(options: EscPosDriverOptions = {}): ReceiptPrinterDriver {
  const paperWidth: PaperWidth = options.paperWidth === 58 ? 58 : 80
  // The driver's paper wins over the document's, so a document made for the other width is laid out again.
  const encode = (job: PrintDocument) => encodeDocument({ ...job, paperWidth }, options)
  return {
    kind: 'receipt',
    name: options.name ?? `ESC/POS ${paperWidth} mm`,
    paperWidth,
    widthDots: paperDots(paperWidth),
    encode,
    build: async (job) => (await encode(job)).bytes,
    drawerKick: drawerKickBytes,
  }
}

/** Copies of a sale receipt, from Settings (1 to 3). */
export function receiptCopies(value: unknown): number {
  const copies = Math.floor(Number(value))
  return Number.isFinite(copies) ? Math.min(3, Math.max(1, copies)) : 1
}

/**
 * Builds the job once and sends it `copies` times (each copy ends with its
 * own cut when the document has one). Rejects if the transport does.
 */
export async function printJob<Job>(transport: PrinterTransport, driver: PrinterDriver<Job>, job: Job, copies = 1): Promise<Uint8Array> {
  const bytes = await driver.build(job)
  for (let copy = 0; copy < Math.max(1, Math.floor(copies)); copy += 1) await transport.send(bytes)
  return bytes
}
