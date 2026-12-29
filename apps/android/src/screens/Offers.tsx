import { useState } from 'react'
import { listOffers, localDay, vouchersOutstanding } from '@shop/data'
import { useLang } from '../lang'
import { Problem, rupees, Screen, useLoad } from '../ui'
import type { Session } from './Main'
import { OfferCalendar } from './offers/Calendar'
import { OfferList } from './offers/OfferList'
import { Points } from './offers/Points'
import { Vouchers } from './offers/Vouchers'
import { statusOf } from './offers/words'

/** Offers, gift vouchers and loyalty points. */
export function Offers({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [open, setOpen] = useState<'menu' | 'offers' | 'calendar' | 'vouchers' | 'points'>('menu')
  const facts = useLoad(async () => {
    const today = localDay(shop.ctx.now())
    const offers = (await listOffers(shop.ctx)).map((offer) => ({ offer, status: statusOf(t, offer, today) }))
    return { running: offers.filter((o) => o.status.key === 'running').length, ending: offers.filter((o) => o.status.endsSoon), vouchers: await vouchersOutstanding(shop.ctx) }
  }, [shop, open])

  if (open === 'offers') return <OfferList session={session} onBack={() => setOpen('menu')} />
  if (open === 'calendar') return <OfferCalendar session={session} onBack={() => setOpen('menu')} />
  if (open === 'vouchers') return <Vouchers session={session} onBack={() => setOpen('menu')} />
  if (open === 'points') return <Points session={session} onBack={() => setOpen('menu')} />

  return (
    <Screen title={t('Offers and vouchers')} onBack={onBack}>
      <Problem text={facts.error} />
      {(facts.value?.ending.length ?? 0) > 0 && (
        <button type="button" className="alert" onClick={() => setOpen('offers')}>
          {t('{count} offers end soon: {names}', { count: facts.value?.ending.length ?? 0, names: (facts.value?.ending ?? []).map((o) => `${o.offer.name} (${o.status.text})`).join(', ') })}
        </button>
      )}
      <div className="list">
        <button type="button" className="row" onClick={() => setOpen('offers')}>
          <span><strong>{t('Offers')}</strong><small>{t('{count} running now', { count: facts.value?.running ?? 0 })}</small></span><span>›</span>
        </button>
        <button type="button" className="row" onClick={() => setOpen('calendar')}>
          <span><strong>{t('Calendar and results')}</strong><small>{t('Which offer runs when, and what each one brought')}</small></span><span>›</span>
        </button>
        <button type="button" className="row" onClick={() => setOpen('vouchers')}>
          <span><strong>{t('Gift vouchers')}</strong><small>{t('{count} can still be used, worth {amount}', { count: facts.value?.vouchers.count ?? 0, amount: rupees(facts.value?.vouchers.value ?? 0) })}</small></span><span>›</span>
        </button>
        <button type="button" className="row" onClick={() => setOpen('points')}>
          <span><strong>{t('Loyalty points')}</strong><small>{t('How points are earned and used, and who has them')}</small></span><span>›</span>
        </button>
      </div>
    </Screen>
  )
}
