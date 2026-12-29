import type { Lang } from '@shop/core/i18n'
import { MANUAL_EN } from './en'
import { MANUAL_ML } from './ml'

/*
 * The user guide inside the app: one page for each job, in English and
 * Malayalam. A name in [square brackets] is a button or a label on a screen,
 * written as its English phrase; the guide shows it in the language of the
 * screens, so the guide always uses the names the person sees. A test checks
 * that every such name is really on a screen.
 */

export interface ManualPage {
  id: string
  title: string
  /** What to do, in order. */
  steps: string[]
  /** Good to know. */
  notes?: string[]
}

export const MANUAL: Record<Lang, ManualPage[]> = { en: MANUAL_EN, ml: MANUAL_ML }

const MARK = /\[([^\]]+)\]/g

/** The screen names a text mentions. */
export const namesIn = (text: string): string[] => [...text.matchAll(MARK)].map((match) => match[1])

/** A text in pieces: plain words, and screen names to show in the screen language. */
export function pieces(text: string): Array<{ text: string; name: boolean }> {
  const out: Array<{ text: string; name: boolean }> = []
  let at = 0
  for (const match of text.matchAll(MARK)) {
    if (match.index > at) out.push({ text: text.slice(at, match.index), name: false })
    out.push({ text: match[1], name: true })
    at = match.index + match[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at), name: false })
  return out
}

/** Pages that have every word typed, in the title, the steps or the notes. `say` gives a screen name in the screen language. */
export function searchManual(pages: ManualPage[], query: string, say: (name: string) => string): ManualPage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return pages
  return pages.filter((page) => {
    const all = [page.title, ...page.steps, ...(page.notes ?? [])].join(' ')
    const hay = `${all} ${namesIn(all).map(say).join(' ')}`.toLowerCase()
    return words.every((word) => hay.includes(word))
  })
}
