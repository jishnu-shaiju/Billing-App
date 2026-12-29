/* Light or dark. "system" follows the phone's own setting. Kept on this phone only. */
export type Theme = 'system' | 'light' | 'dark'
const KEY = 'ui.theme'

export function savedTheme(): Theme {
  const found = localStorage.getItem(KEY)
  return found === 'light' || found === 'dark' ? found : 'system'
}

export function applyTheme(theme: Theme = savedTheme()): void {
  const dark = theme === 'dark' || (theme === 'system' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f172a' : '#ffffff')
}

export function setTheme(theme: Theme): void {
  if (theme === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, theme)
  applyTheme(theme)
}

/** Call once at start: applies the saved choice and follows the phone when it changes. */
export function startTheme(): void {
  applyTheme()
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme())
}
