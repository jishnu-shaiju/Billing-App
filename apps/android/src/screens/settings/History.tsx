import { useState } from 'react'
import { putSettingBack, settingsHistory } from '@shop/data'
import { useLang } from '../../lang'
import { Problem, Screen, shortTime, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { SETTING_LABELS, valueWords } from './words'

/** Who changed which setting, with the value before and after, and a way to put the old one back. */
export function SettingsHistory({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [said, setSaid] = useState('')
  const { busy, error, run } = useAction()
  const list = useLoad(() => settingsHistory(shop.ctx, { limit: 200 }), [shop])

  return (
    <Screen title={t('Settings history')} onBack={onBack}>
      <p className="hint">{t('Every change to a setting, newest first. "Put back" sets the value it had before that change.')}</p>
      <Problem text={list.error || error} />
      {said && <p role="status" className="paid">{said}</p>}
      <div className="list">
        {(list.value ?? []).map((row) => (
          <div key={`${row.entryId}:${row.key}`} className="row plain">
            <span>
              <strong>{t(SETTING_LABELS[row.key])}</strong>
              <small>{valueWords(t, row.key, row.from)} → {valueWords(t, row.key, row.to)}</small>
              <small>{shortTime(row.at)} · {row.userName ?? ''}</small>
            </span>
            {row.current && (
              <button type="button" disabled={busy} aria-label={t('Put back {name}', { name: t(SETTING_LABELS[row.key]) })} onClick={() => void run(async () => {
                setSaid('')
                await putSettingBack(shop.ctx, actor, row.entryId, row.key)
                setSaid(t('{name} is put back to {value}.', { name: t(SETTING_LABELS[row.key]), value: valueWords(t, row.key, row.from) }))
                list.reload()
              })}>{t('Put back')}</button>
            )}
          </div>
        ))}
        {list.value && list.value.length === 0 && <p className="hint">{t('No setting has been changed yet.')}</p>}
      </div>
    </Screen>
  )
}
