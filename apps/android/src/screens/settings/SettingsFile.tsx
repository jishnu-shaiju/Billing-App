import { useState } from 'react'
import { getSettings, loadSettingsFile, readSettingsFile, settingsFileText, type ReadSettingsFile, type SettingKey, type ShopSettings } from '@shop/data'
import { useLang } from '../../lang'
import type { PickedFile } from '../../platform/types'
import { Problem, Screen, useAction } from '../../ui'
import type { Session } from '../Main'
import { SETTING_LABELS, valueWords } from './words'

const FILE_NAME = 'shop-settings.json'
const MOST_BYTES = 200_000

/** The whole of a small picked file as text. A file that is too large is given up on. */
async function textOf(file: PickedFile): Promise<string> {
  try {
    const parts: Uint8Array[] = []
    let size = 0
    for (;;) {
      const part = await file.source.read(65_536)
      parts.push(part)
      size += part.length
      if (size > MOST_BYTES) throw new Error('This file is too big to be a settings file.')
      if (part.length < 65_536) break
    }
    const all = new Uint8Array(size)
    let at = 0
    for (const part of parts) { all.set(part, at); at += part.length }
    return new TextDecoder().decode(all)
  } finally {
    await file.release().catch(() => undefined)
  }
}

/** Send the shop's settings as a file, or load such a file from another phone. */
export function SettingsFilePage({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [said, setSaid] = useState('')
  const [picked, setPicked] = useState<{ text: string; read: ReadSettingsFile; now: ShopSettings } | null>(null)
  const { busy, error, run } = useAction()

  const send = () => void run(async () => {
    setSaid('')
    const text = await settingsFileText(shop.ctx, actor)
    await shop.platform.files.writeTemp(FILE_NAME, new TextEncoder().encode(text))
    await shop.platform.files.shareFile({ tempName: FILE_NAME, mimeType: 'application/json', title: t('Shop settings') })
    setSaid(t('The settings file was handed to the share screen.'))
  })

  const choose = () => void run(async () => {
    setSaid('')
    setPicked(null)
    const file = await shop.platform.files.pickFile(['application/json', 'text/plain', 'application/octet-stream'])
    if (!file) return
    const text = await textOf(file)
    setPicked({ text, read: readSettingsFile(text), now: await getSettings(shop.ctx) })
  })

  const load = () => void run(async () => {
    if (!picked) return
    const done = await loadSettingsFile(shop.ctx, actor, picked.text)
    setPicked(null)
    setSaid(t('{count} settings were changed.', { count: done.changes.length }))
  })

  const changes = picked ? (Object.entries(picked.read.settings) as Array<[SettingKey, unknown]>).filter(([key, value]) => picked.now[key] !== value) : []

  return (
    <Screen title={t('Settings file')} onBack={onBack}>
      <p className="hint">{t('A settings file sets up another phone the same way. It holds the settings only: no logins, no passwords, no bills, and not the printers paired with this phone.')}</p>
      <button type="button" className="primary" disabled={busy} onClick={send}>{t('Send the settings file')}</button>
      <button type="button" disabled={busy} onClick={choose}>{t('Load a settings file')}</button>
      {said && <p role="status" className="paid">{said}</p>}
      <Problem text={error} />
      {picked && (
        <>
          <h2>{t('In this file')}</h2>
          {picked.read.storeName && <p className="hint">{t('From the shop "{name}"', { name: picked.read.storeName })}</p>}
          {picked.read.problems.length > 0 && (
            <>
              <p className="warn">{t('This file cannot be loaded. These values are not allowed:')}</p>
              <div className="list">
                {picked.read.problems.map((p) => (
                  <div key={p.key} className="row plain"><span><strong>{t(SETTING_LABELS[p.key as SettingKey] ?? p.key)}</strong><small>{t(p.problem, p.vars)}</small></span></div>
                ))}
              </div>
            </>
          )}
          {picked.read.problems.length === 0 && (
            <>
              <div className="list">
                {changes.map(([key, value]) => (
                  <div key={key} className="row plain"><span><strong>{t(SETTING_LABELS[key])}</strong><small>{valueWords(t, key, picked.now[key])} → {valueWords(t, key, value)}</small></span></div>
                ))}
              </div>
              {changes.length === 0 && <p className="hint">{t('This phone already has the same settings.')}</p>}
              {picked.read.skipped.length > 0 && <p className="hint">{t('Left out, because this app does not know them: {names}', { names: picked.read.skipped.join(', ') })}</p>}
              {changes.length > 0 && <button type="button" className="primary" disabled={busy} onClick={load}>{t('Change these {count} settings', { count: changes.length })}</button>}
            </>
          )}
          <button type="button" className="quiet" disabled={busy} onClick={() => setPicked(null)}>{t('Cancel')}</button>
        </>
      )}
    </Screen>
  )
}
