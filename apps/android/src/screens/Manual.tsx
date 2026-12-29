import { useState } from 'react'
import { MANUAL, pieces, searchManual, type ManualPage } from '../manual'
import { useLang } from '../lang'
import { Screen } from '../ui'

/** A line of the guide, with the names of buttons shown as the screens show them. */
function Line({ text }: { text: string }) {
  const { t } = useLang()
  return <>{pieces(text).map((piece, index) => (piece.name ? <strong key={index}>{t(piece.text)}</strong> : <span key={index}>{piece.text}</span>))}</>
}

/** The user guide: one page for each job, searchable, in the language of the screens. */
export function Manual({ onBack }: { onBack: () => void }) {
  const { t, lang } = useLang()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const pages = MANUAL[lang]
  const page: ManualPage | undefined = pages.find((each) => each.id === open)

  if (page) {
    return (
      <Screen title={page.title} onBack={() => setOpen(null)}>
        <ol className="manual-steps">
          {page.steps.map((step, index) => <li key={index}><Line text={step} /></li>)}
        </ol>
        {page.notes && page.notes.length > 0 && (
          <>
            <h2>{t('Good to know')}</h2>
            <ul>
              {page.notes.map((note, index) => <li key={index}><Line text={note} /></li>)}
            </ul>
          </>
        )}
      </Screen>
    )
  }

  const found = searchManual(pages, query, t)
  return (
    <Screen title={t('User guide')} onBack={onBack}>
      <label className="find">{t('Search the guide')}
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Type a word, e.g. printer')} autoCorrect="off" />
      </label>
      <div className="list menu">
        {found.map((each) => (
          <button key={each.id} type="button" className="row" onClick={() => setOpen(each.id)}><span>{each.title}</span><span>›</span></button>
        ))}
        {found.length === 0 && <p className="hint">{t('Nothing found.')}</p>}
      </div>
    </Screen>
  )
}
