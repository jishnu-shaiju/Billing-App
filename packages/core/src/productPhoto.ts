/*
 * Product photos are stored as small data URLs (the app shrinks them to
 * PHOTO_MAX_SIDE pixels before saving), checked here before they are stored.
 */

export const PHOTO_MAX_SIDE = 320
/** Characters in the data URL: about 150 KB of image. */
export const PHOTO_MAX_CHARS = 200_000

const PHOTO_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/

/** Null when the value is a usable photo, else the reason. */
export function photoError(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return 'Choose a photo.'
  if (value.length > PHOTO_MAX_CHARS) return 'The photo is too large. Choose a smaller one.'
  if (!PHOTO_PATTERN.test(value)) return 'The photo must be a JPEG, PNG or WebP image.'
  return null
}

/** Width and height to draw a w × h image so its longer side is at most `max`. */
export function fitWithin(width: number, height: number, max = PHOTO_MAX_SIDE): { width: number; height: number } {
  const w = Math.max(1, Math.round(Number(width) || 1))
  const h = Math.max(1, Math.round(Number(height) || 1))
  const scale = Math.min(1, max / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}
