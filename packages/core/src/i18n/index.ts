import { ML } from './ml'

/*
 * The screen language. English is the source: every phrase is written in
 * English in the code and looked up here, so a phrase without a translation
 * simply stays in English. Placeholders are written {name}.
 *
 * The language is a choice for this computer (kept in the browser's storage),
 * read once when the app starts; changing it reloads the window.
 */

export type Lang = 'en' | 'ml'

export const LANGS: Array<{ id: Lang; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'ml', label: 'മലയാളം' },
]

export const LANG_KEY = 'ui.lang'

const DICTIONARIES: Record<Lang, Record<string, string> | null> = { en: null, ml: ML }

export const isLang = (value: unknown): value is Lang => value === 'en' || value === 'ml'

/** Values for the {placeholders}; a missing one (null) leaves nothing in its place. */
export type Vars = Record<string, string | number | null | undefined>

function fill(text: string, vars?: Vars): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name] ?? '') : whole))
}

/** `text` in `lang`, with {placeholders} filled; the English text when there is no translation. */
export function translate(lang: Lang, text: string, vars?: Vars): string {
  const found = DICTIONARIES[lang]?.[text]
  return fill(found || text, vars)
}

function storedLang(): Lang {
  try {
    const saved = globalThis.localStorage?.getItem(LANG_KEY)
    return isLang(saved) ? saved : 'en'
  } catch {
    return 'en'
  }
}

let current: Lang = storedLang()

export const getLang = (): Lang => current

/** For tests and the first paint; the app itself changes language with `chooseLang`. */
export function setLangForNow(lang: Lang): void {
  current = lang
}

/** Saves the choice. Returns false if it could not be kept (the caller then does not reload). */
export function saveLang(lang: Lang): boolean {
  try {
    globalThis.localStorage?.setItem(LANG_KEY, lang)
    return true
  } catch {
    return false
  }
}

/** The phrase in the language of this computer. */
export function t(text: string, vars?: Vars): string {
  return translate(current, text, vars)
}
