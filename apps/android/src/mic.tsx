import { useEffect, useState } from 'react'
import { useLang } from './lang'
import type { Session } from './screens/Main'

/* A microphone beside a search box: say the name instead of typing it. Shown only on a phone that can listen. */
export function MicButton({ session, onHeard, onProblem }: { session: Session; onHeard: (text: string) => void; onProblem?: (text: string) => void }) {
  const { t, lang } = useLang()
  const [can, setCan] = useState(false)
  const [busy, setBusy] = useState(false)
  const speech = session.shop.platform.speech
  useEffect(() => {
    let live = true
    void speech.available().then((yes) => { if (live) setCan(yes) }, () => undefined)
    return () => { live = false }
  }, [speech])
  if (!can) return null

  async function listen() {
    setBusy(true)
    try {
      const said = (await speech.listen(lang, t('Say the product name'))).trim()
      if (said) onHeard(said)
    } catch (problem) {
      onProblem?.(t(problem instanceof Error ? problem.message : String(problem)))
    } finally {
      setBusy(false)
    }
  }

  return <button type="button" className="icon-btn" aria-label={t('Say the product name')} disabled={busy} onClick={() => void listen()}>🎤</button>
}
