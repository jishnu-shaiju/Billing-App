import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ShopError } from '@shop/data'
import { BACK_LEVEL, useBack } from './back'
import { useLang } from './lang'

/** ₹1,23,456.50 — whole rupees lose the paise. */
export function rupees(amount: number, always = false): string {
  const whole = Math.round(amount * 100) % 100 === 0
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: whole && !always ? 0 : 2, maximumFractionDigits: 2 })}`
}

/** 2.5, 3 — at most three decimals, no trailing zeros. */
export const qty = (value: number): string => String(Math.round(value * 1000) / 1000)

/** 29 Dec, 10:15 am from a stored date. */
export function shortTime(stamp: string, withDay = true): string {
  const date = new Date(stamp)
  if (Number.isNaN(date.getTime())) return stamp
  const time = date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
  return withDay ? `${date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}` : time
}

type Translate = (text: string, vars?: Record<string, string | number | null | undefined>) => string

/** A problem as a sentence in the screen language. */
export function sayProblem(t: Translate, problem: unknown): string {
  if (problem instanceof ShopError) return t(problem.template, problem.vars)
  return t(problem instanceof Error ? problem.message : String(problem))
}

/** Loads something when the screen opens and again when `reload` is called. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { value: T | undefined; error: string; reload: () => void; loading: boolean } {
  const { t } = useLang()
  const [value, setValue] = useState<T>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [turn, setTurn] = useState(0)
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    let live = true
    setLoading(true)
    latest.current().then(
      (result) => { if (live) { setValue(result); setError(''); setLoading(false) } },
      (problem) => { if (live) { setError(sayProblem(t, problem)); setLoading(false) } },
    )
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, turn])
  const reload = useCallback(() => setTurn((n) => n + 1), [])
  return { value, error, reload, loading }
}

/** Runs something the person asked for, with a busy flag and the problem as text. */
export function useAction(): { busy: boolean; error: string; setError: (text: string) => void; run: (work: () => Promise<void>) => Promise<void> } {
  const { t } = useLang()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (problem) {
      setError(sayProblem(t, problem))
    } finally {
      setBusy(false)
    }
  }, [t])
  return { busy, error, setError, run }
}

/** A screen with a title bar and a way back. */
export function Screen({ title, onBack, action, children, foot }: { title: string; onBack?: () => void; action?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  const { t } = useLang()
  useBack(onBack)
  return (
    <div className="screen">
      <header className="bar">
        {onBack && <button type="button" className="back" onClick={onBack} aria-label={t('Back')}>‹</button>}
        <h1>{title}</h1>
        {action}
      </header>
      <div className="body">{children}</div>
      {foot && <footer className="foot">{foot}</footer>}
    </div>
  )
}

/** A panel that slides over the screen for one small job. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useLang()
  useBack(onClose, BACK_LEVEL.sheet)
  return (
    <div className="sheet-back" role="dialog" aria-modal="true" aria-label={title}>
      <div className="sheet">
        <header className="bar">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('Close')}>✕</button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  )
}

export function Problem({ text }: { text: string }) {
  return text ? <p className="error" role="alert">{text}</p> : null
}

/** A number field that keeps what was typed (so "12." can become "12.5"). */
export function NumberInput({ value, onChange, label, min, step, autoFocus, placeholder }: { value: string; onChange: (text: string) => void; label: string; min?: number; step?: string; autoFocus?: boolean; placeholder?: string }) {
  return (
    <label>{label}
      <input type="number" inputMode="decimal" value={value} min={min ?? 0} step={step ?? 'any'} autoFocus={autoFocus} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onFocus={(e) => e.target.select()} />
    </label>
  )
}

export const toNumber = (text: string): number => (text.trim() === '' ? 0 : Number(text))

/** A few choices shown as chips to tap, instead of a drop-down. */
export function Chips({ label, value, options, onChange, wrap = true, children }: { label: string; value: string; options: { value: string; label: string; tone?: string }[]; onChange: (value: string) => void; wrap?: boolean; children?: ReactNode }) {
  return (
    <div className="chip-field" role="group" aria-label={label}>
      <span className="chip-label">{label}</span>
      <div className={`chips${wrap ? ' wrap' : ''}`}>
        {options.map((option) => (
          <button key={option.value} type="button" className={`${option.tone ?? ''}${value === option.value ? ' on' : ''}`} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>
        ))}
        {children}
      </div>
    </div>
  )
}

/** One section of a long form: a titled card that holds the fields that belong together. */
export function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="group" aria-label={title}>
      <h3>{title}</h3>
      {hint && <p className="hint">{hint}</p>}
      {children}
    </section>
  )
}
