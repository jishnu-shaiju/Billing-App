import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { isLang, LANG_KEY, LANGS, setLangForNow, translate, type Lang, type Vars } from '@shop/core/i18n'
import { APP_ML } from './ml'

/*
 * The screen language. English is written in the code; Malayalam is looked
 * up. Changing it redraws the screens at once, without starting again.
 */
interface LangState {
  lang: Lang
  setLang: (lang: Lang) => void
  t: (text: string, vars?: Vars) => string
}

const LangContext = createContext<LangState | null>(null)

function saved(): Lang {
  try {
    const value = localStorage.getItem(LANG_KEY)
    return isLang(value) ? value : 'en'
  } catch {
    return 'en'
  }
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    const first = saved()
    setLangForNow(first)
    return first
  })
  const setLang = useCallback((next: Lang) => {
    try {
      localStorage.setItem(LANG_KEY, next)
    } catch {
      /* the choice then lasts until the app is closed */
    }
    setLangForNow(next)
    document.documentElement.lang = next
    setLangState(next)
  }, [])
  const value = useMemo<LangState>(() => ({
    lang,
    setLang,
    t: (text, vars) => (lang === 'ml' && APP_ML[text] ? translate('en', APP_ML[text], vars) : translate(lang, text, vars)),
  }), [lang, setLang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}

export function useLang(): LangState {
  const state = useContext(LangContext)
  if (!state) throw new Error('useLang needs LangProvider')
  return state
}

export function LanguageSwitch() {
  const { lang, setLang } = useLang()
  return (
    <div className="lang-switch" role="group" aria-label="Language">
      {LANGS.map((l) => (
        <button key={l.id} type="button" className={l.id === lang ? 'on' : ''} onClick={() => setLang(l.id)}>
          {l.label}
        </button>
      ))}
    </div>
  )
}
