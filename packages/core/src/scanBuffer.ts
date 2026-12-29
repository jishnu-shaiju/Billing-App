/**
 * Tells a barcode scanner from a person typing. A scanner "types" the whole
 * code in a burst (a few ms per key) and ends with Enter; people are far slower.
 */
export interface ScanBufferOptions {
  /** Longest pause between two keys of one scan, in ms. */
  maxGapMs?: number
  /** Shortest code accepted as a scan. */
  minLength?: number
}

export function createScanBuffer({ maxGapMs = 50, minLength = 4 }: ScanBufferOptions = {}) {
  let chars = ''
  let last = 0

  return {
    /** A printable key at time t (ms). */
    push(char: string, t: number) {
      if (chars && t - last > maxGapMs) chars = ''
      chars += char
      last = t
    },
    /** Enter at time t: the scanned code, or null when it was not a scanner burst. */
    end(t: number): string | null {
      const code = chars
      chars = ''
      if (code.length < minLength || t - last > maxGapMs) return null
      return code.trim() || null
    },
    reset() {
      chars = ''
    },
  }
}
