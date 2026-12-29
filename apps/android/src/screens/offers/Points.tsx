import { useState, type FormEvent } from 'react'
import { loyaltyConfigFromSettings, loyaltyExample, LOYALTY_GENEROUS_PERCENT } from '@shop/core/loyalty'
import { customerPoints, customersWithPoints, getSettings, pointsHistory, saveSettings, type PointsEntry } from '@shop/data'
import { isAdmin } from '../../can'
import { useLang } from '../../lang'
import { NumberInput, Problem, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'

const KIND: Record<PointsEntry['kind'], string> = { earn: 'Earned on a bill', redeem: 'Used on a bill', reverse: 'Bill cancelled', return: 'Items returned' }

/** One customer's points, row by row. Also shown from other screens (it needs only the customer). */
export function PointsHistory({ session, customerId, name, onClose }: { session: Session; customerId: string; name: string; onClose: () => void }) {
  const { t } = useLang()
  const data = useLoad(async () => ({ points: await customerPoints(session.shop.ctx, customerId), rows: await pointsHistory(session.shop.ctx, customerId, 200) }), [session.shop, customerId])
  return (
    <Sheet title={t('Points of {name}', { name })} onClose={onClose}>
      <Problem text={data.error} />
      {data.value && <p className="pay-total">{t('{points} points', { points: data.value.points })}</p>}
      <div className="list">
        {(data.value?.rows ?? []).map((row) => (
          <div key={row.id} className="row plain">
            <span><strong>{t(KIND[row.kind] ?? row.kind)}</strong><small>{[row.billNumber, shortTime(row.at)].filter(Boolean).join(' · ')}</small></span>
            <span className={row.points < 0 ? 'owes' : 'paid'}>{row.points > 0 ? '+' : '−'}{Math.abs(row.points)}</span>
          </div>
        ))}
        {data.value && data.value.rows.length === 0 && <p className="hint center">{t('No points yet.')}</p>}
      </div>
    </Sheet>
  )
}

/** Loyalty points: the shop's rule (the owner sets it) and the customers who have points. */
export function Points({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null)
  const [saved, setSaved] = useState(0)
  const settings = useLoad(() => getSettings(shop.ctx), [shop, saved])
  const holders = useLoad(() => customersWithPoints(shop.ctx), [shop])
  const [form, setForm] = useState<{ enabled: boolean; earn: string; value: string; least: string } | null>(null)
  const { busy, error, run } = useAction()
  const now = form ?? (settings.value ? { enabled: settings.value.loyaltyEnabled, earn: String(settings.value.loyaltyEarnPer100), value: String(settings.value.loyaltyPointValue), least: String(settings.value.loyaltyMinRedeem) } : null)
  const owner = isAdmin(user)
  const example = now ? loyaltyExample(loyaltyConfigFromSettings({ loyaltyEnabled: true, loyaltyEarnPer100: toNumber(now.earn), loyaltyPointValue: toNumber(now.value), loyaltyMinRedeem: toNumber(now.least) })) : null

  function save(event: FormEvent) {
    event.preventDefault()
    if (!now) return
    void run(async () => {
      if (!(toNumber(now.earn) >= 0) || !(toNumber(now.value) > 0) || !(toNumber(now.least) >= 0) || !Number.isInteger(toNumber(now.least))) throw new Error('Enter the points for ₹100, what a point is worth, and the fewest points to use.')
      await saveSettings(shop.ctx, actor, { loyaltyEnabled: now.enabled, loyaltyEarnPer100: toNumber(now.earn), loyaltyPointValue: toNumber(now.value), loyaltyMinRedeem: toNumber(now.least) })
      setForm(null)
      setSaved((n) => n + 1)
    })
  }

  return (
    <Screen title={t('Loyalty points')} onBack={onBack}>
      <Problem text={settings.error || holders.error} />
      {now && (
        <form onSubmit={save}>
          <label className="check"><input type="checkbox" checked={now.enabled} disabled={!owner} onChange={(e) => setForm({ ...now, enabled: e.target.checked })} /><span>{t('Customers earn and use points')}</span></label>
          {owner ? (
            <>
              <NumberInput label={t('Points earned per ₹100')} value={now.earn} onChange={(earn) => setForm({ ...now, earn })} />
              <NumberInput label={t('One point is worth (₹)')} value={now.value} onChange={(value) => setForm({ ...now, value })} />
              <NumberInput label={t('Fewest points that can be used at a time')} value={now.least} onChange={(least) => setForm({ ...now, least })} step="1" />
            </>
          ) : (
            <p className="hint">{t('{earn} points for every ₹100. One point is worth {value}. At least {least} points at a time.', { earn: now.earn, value: rupees(toNumber(now.value), true), least: now.least })}</p>
          )}
          {example && (
            <p className={example.percentBack > LOYALTY_GENEROUS_PERCENT ? 'warn' : 'hint'}>
              {t('A bill of {bill} earns {points} points, worth {value}: {percent}% of the bill comes back.', { bill: rupees(example.billAmount), points: example.points, value: rupees(example.value, true), percent: example.percentBack })}
            </p>
          )}
          <Problem text={error} />
          {owner && form && <button className="primary" type="submit" disabled={busy}>{t('Save')}</button>}
          {!owner && <p className="hint">{t('Only the owner can change this.')}</p>}
        </form>
      )}
      <h2>{t('Customers with points')}</h2>
      <div className="list">
        {(holders.value ?? []).map((holder) => (
          <button key={holder.customerId} type="button" className="row" onClick={() => setOpen({ id: holder.customerId, name: holder.name })}>
            <span><strong>{holder.name}</strong><small>{holder.phone ?? ''}</small></span><span className="paid">{holder.points}</span>
          </button>
        ))}
        {holders.value && holders.value.length === 0 && <p className="hint center">{t('No customer has points yet.')}</p>}
      </div>
      {open && <PointsHistory session={session} customerId={open.id} name={open.name} onClose={() => setOpen(null)} />}
    </Screen>
  )
}
