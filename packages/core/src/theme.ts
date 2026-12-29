/*
 * The colours of the screen: dark (as the app has always been) or light.
 * Like the language, it is a choice for this computer, kept in the browser's
 * storage, and put on <html data-theme="…"> before the first paint. The
 * colours themselves are the tokens in renderer/styles/SharedTokens.css.
 */

export type Theme = 'dark' | 'light'

export const THEMES: Array<{ id: Theme; label: string; hint: string }> = [
  { id: 'dark', label: 'Dark', hint: 'Easy on the eyes in a dim shop or at night' },
  { id: 'light', label: 'Light', hint: 'Easier to read in a bright shop or near a window' },
]

export const THEME_KEY = 'ui.theme'
export const DEFAULT_THEME: Theme = 'dark'

export const isTheme = (value: unknown): value is Theme => value === 'dark' || value === 'light'

/** The theme saved on this computer; dark when nothing (or nonsense) is saved. */
export function getTheme(): Theme {
  try {
    const saved = globalThis.localStorage?.getItem(THEME_KEY)
    return isTheme(saved) ? saved : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

/** Puts the theme on the page. Dark is the page without the attribute. */
export function applyTheme(theme: Theme, root: { dataset: Record<string, string | undefined> } | undefined = globalThis.document?.documentElement): void {
  if (!root) return
  if (theme === 'light') root.dataset.theme = 'light'
  else delete root.dataset.theme
}

/** Saves and shows the theme. Returns false when it could not be kept (it is still shown until the app closes). */
export function chooseTheme(theme: Theme): boolean {
  applyTheme(theme)
  try {
    globalThis.localStorage?.setItem(THEME_KEY, theme)
    return true
  } catch {
    return false
  }
}

/*
 * Text size: the whole screen is made larger (as with Ctrl and +), for staff
 * who find the normal size hard to read. A choice for this computer, like the theme.
 */
export type TextSize = 'normal' | 'large' | 'larger'

export const TEXT_SIZES: Array<{ id: TextSize; factor: number }> = [
  { id: 'normal', factor: 1 },
  { id: 'large', factor: 1.1 },
  { id: 'larger', factor: 1.2 },
]

export const TEXT_SIZE_KEY = 'ui.textSize'
export const DEFAULT_TEXT_SIZE: TextSize = 'normal'

export const isTextSize = (value: unknown): value is TextSize => TEXT_SIZES.some((size) => size.id === value)
export const textSizeFactor = (size: TextSize): number => TEXT_SIZES.find((option) => option.id === size)?.factor ?? 1

/** The text size saved on this computer; normal when nothing (or nonsense) is saved. */
export function getTextSize(): TextSize {
  try {
    const saved = globalThis.localStorage?.getItem(TEXT_SIZE_KEY)
    return isTextSize(saved) ? saved : DEFAULT_TEXT_SIZE
  } catch {
    return DEFAULT_TEXT_SIZE
  }
}

type ZoomBridge = { screen?: { setZoom?: (factor: number) => void } }

/** Shows the screen at this size. Returns false where it cannot be done (the page is not inside the app window). */
export function applyTextSize(size: TextSize, bridge: ZoomBridge | undefined = (globalThis as { api?: ZoomBridge }).api): boolean {
  const setZoom = bridge?.screen?.setZoom
  if (typeof setZoom !== 'function') return false
  try {
    setZoom(textSizeFactor(size))
    return true
  } catch {
    return false
  }
}

/** Saves and shows the text size. Returns 'ok', 'notShown' (cannot be changed here) or 'notKept' (shown, but not saved). */
export function chooseTextSize(size: TextSize, bridge?: ZoomBridge): 'ok' | 'notShown' | 'notKept' {
  if (!applyTextSize(size, bridge ?? (globalThis as { api?: ZoomBridge }).api)) return 'notShown'
  try {
    globalThis.localStorage?.setItem(TEXT_SIZE_KEY, size)
    return 'ok'
  } catch {
    return 'notKept'
  }
}
