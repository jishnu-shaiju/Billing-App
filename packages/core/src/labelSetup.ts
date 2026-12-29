/*
 * Label printing set-up, kept on each computer (its roll and its printer differ
 * from the next counter's): the sticker size, the printer to print straight to,
 * the direction, a small shift, and the lines left off a barcode sticker.
 */

export type LabelKind = 'barcode' | 'shelf'
export type LabelRotate = 0 | 90 | 180 | 270
export type LabelLine = 'name' | 'ml' | 'mrp' | 'price' | 'code'
export type LabelDpi = 203 | 300

/** What the Print labels window sends to the main process. */
export interface LabelPrintOptions {
  kind: LabelKind
  layout: 'a4' | 'roll'
  copies: number
  weights?: number[]
  size?: { width: number; height: number }
  rotate?: LabelRotate
  shift?: { x: number; y: number }
  hide?: LabelLine[]
  dpi?: LabelDpi
  sharp?: boolean
  test?: boolean
  printer?: string
}

/** The usual size of each kind, in millimetres. */
export const LABEL_SIZES: Record<LabelKind, { width: number; height: number }> = {
  barcode: { width: 50, height: 25 },
  shelf: { width: 70, height: 35 },
}
export const LABEL_SIZE_LIMITS = { minWidth: 15, maxWidth: 110, minHeight: 10, maxHeight: 160 }
export const LABEL_SHIFT_LIMIT = 10
export const LABEL_LINES: readonly LabelLine[] = ['name', 'ml', 'mrp', 'price', 'code']

/** Sticker sizes sold for small label printers. `custom` is typed by the user. */
export const LABEL_PRESETS: ReadonlyArray<{ id: string; width: number; height: number; text: string }> = [
  { id: '2x1in', width: 50.8, height: 25.4, text: '2 × 1 in (50.8 × 25.4 mm)' },
  { id: '50x25', width: 50, height: 25, text: '50 × 25 mm' },
  { id: '38x25', width: 38, height: 25, text: '38 × 25 mm' },
  { id: '40x30', width: 40, height: 30, text: '40 × 30 mm' },
  { id: '50x30', width: 50, height: 30, text: '50 × 30 mm' },
  { id: '70x35', width: 70, height: 35, text: '70 × 35 mm' },
  { id: '3x2in', width: 76.2, height: 50.8, text: '3 × 2 in (76.2 × 50.8 mm)' },
  { id: '100x50', width: 100, height: 50, text: '100 × 50 mm' },
]

export interface LabelSetup {
  /** Preset id or `custom`, for each kind of label. */
  sizeId: Record<LabelKind, string>
  custom: Record<LabelKind, { width: number; height: number }>
  /** Printer name to print straight to; empty: ask in the preview window. */
  printer: string
  rotate: LabelRotate
  shiftX: number
  shiftY: number
  hide: LabelLine[]
  /** The label printer's dots per inch (most are 203). */
  dpi: LabelDpi
  /** Bars a whole number of printer dots wide, in place of a barcode stretched to the full width. */
  sharpBars: boolean
}

export const LABEL_SETUP_KEY = 'labels.setup'

export function defaultLabelSetup(): LabelSetup {
  return {
    sizeId: { barcode: '50x25', shelf: '70x35' },
    custom: { barcode: { ...LABEL_SIZES.barcode }, shelf: { ...LABEL_SIZES.shelf } },
    printer: '',
    rotate: 0,
    shiftX: 0,
    shiftY: 0,
    // The usual sticker: name, barcode, its number and the price.
    hide: ['ml', 'mrp'],
    dpi: 203,
    sharpBars: false,
  }
}

const number = (value: unknown, fallback: number, min: number, max: number) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : fallback
}

/** Reads what was kept on this computer; anything odd falls back to the usual value. */
export function parseLabelSetup(text: string | null | undefined): LabelSetup {
  const setup = defaultLabelSetup()
  let raw: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(text || '{}')
    raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return setup
  }
  const limits = LABEL_SIZE_LIMITS
  for (const kind of ['barcode', 'shelf'] as const) {
    const id = (raw.sizeId as Record<string, unknown> | undefined)?.[kind]
    if (id === 'custom' || LABEL_PRESETS.some((preset) => preset.id === id)) setup.sizeId[kind] = id as string
    const custom = (raw.custom as Record<string, Record<string, unknown>> | undefined)?.[kind]
    setup.custom[kind] = {
      width: number(custom?.width, setup.custom[kind].width, limits.minWidth, limits.maxWidth),
      height: number(custom?.height, setup.custom[kind].height, limits.minHeight, limits.maxHeight),
    }
  }
  if (typeof raw.printer === 'string') setup.printer = raw.printer.trim().slice(0, 200)
  if (raw.rotate === 90 || raw.rotate === 180 || raw.rotate === 270) setup.rotate = raw.rotate
  setup.shiftX = number(raw.shiftX, 0, -LABEL_SHIFT_LIMIT, LABEL_SHIFT_LIMIT)
  setup.shiftY = number(raw.shiftY, 0, -LABEL_SHIFT_LIMIT, LABEL_SHIFT_LIMIT)
  if (Array.isArray(raw.hide)) setup.hide = LABEL_LINES.filter((line) => (raw.hide as unknown[]).includes(line))
  if (raw.dpi === 300) setup.dpi = 300
  setup.sharpBars = raw.sharpBars === true
  return setup
}

/** The sticker size the set-up gives for this kind of label, in millimetres. */
export function labelSizeOf(setup: LabelSetup, kind: LabelKind): { width: number; height: number } {
  const id = setup.sizeId[kind]
  const preset = LABEL_PRESETS.find((entry) => entry.id === id)
  return preset ? { width: preset.width, height: preset.height } : { ...setup.custom[kind] }
}

/**
 * The set-up as print options. The size goes with both printers (on A4 the labels
 * are cut to it); the direction, shift and printer are for a label printer only.
 */
export function labelSetupOptions(setup: LabelSetup, kind: LabelKind, layout: 'a4' | 'roll'): Partial<LabelPrintOptions> {
  const options: Partial<LabelPrintOptions> = { size: labelSizeOf(setup, kind) }
  if (kind === 'barcode' && setup.hide.length) options.hide = [...setup.hide]
  if (layout === 'roll') {
    if (setup.rotate) options.rotate = setup.rotate
    if (setup.shiftX || setup.shiftY) options.shift = { x: setup.shiftX, y: setup.shiftY }
    if (setup.printer) options.printer = setup.printer
    if (setup.dpi === 300) options.dpi = 300
  }
  if (kind === 'barcode' && setup.sharpBars) {
    options.sharp = true
    if (setup.dpi === 300) options.dpi = 300
  }
  return options
}
