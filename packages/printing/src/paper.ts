/*
 * Paper sizes of the receipt printer (203 dpi thermal, ESC/POS).
 * Taken from the old app's src/main/escpos.ts.
 */

/** Receipt paper roll width in mm. */
export type PaperWidth = 58 | 80

/** Printable width of an 80 mm printer at 203 dpi (72 mm). */
export const RECEIPT_WIDTH_DOTS = 576
/** Characters per line in the printer's standard font (Font A) on 80 mm paper. */
export const RECEIPT_TEXT_COLUMNS = 48
/** One Font A character is 12 dots wide and 24 dots tall on both paper sizes. */
export const CHAR_WIDTH_DOTS = 12
export const CHAR_HEIGHT_DOTS = 24
/** A printed text line with the printer's default line spacing. */
export const LINE_HEIGHT_DOTS = 30

/** 58 for 58, otherwise 80 (the shop's printer). */
export function normalizePaperWidth(value: unknown): PaperWidth {
  return Number(value) === 58 ? 58 : 80
}

/** Printable dots across: 576 on 80 mm paper (72 mm), 384 on 58 mm paper (48 mm). */
export const paperDots = (paper: PaperWidth = 80): number => (paper === 58 ? 384 : RECEIPT_WIDTH_DOTS)
/** Font A characters per line: 48 on 80 mm paper, 32 on 58 mm paper. */
export const paperColumns = (paper: PaperWidth = 80): number => (paper === 58 ? 32 : RECEIPT_TEXT_COLUMNS)
