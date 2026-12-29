import { useMemo, useState } from 'react'
import { calendarBars, daysInMonth } from '@shop/core/offerView'
import { listOffers, localDay, offerResults, toCoreOffers, type ShopOffer } from '@shop/data'
import { useLang } from '../../lang'
import { Problem, qty, rupees, Screen, Sheet, useLoad } from '../../ui'
import type { Session } from '../Main'
import { dealText, shortDay, statusOf, targetText } from './words'

const monthOf = (day: string, add: number): string => {
  const [year, month] = day.split('-').map(Number)
  const date = new Date(year, month - 1 + add, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`
}

/** A month with each offer as a bar from its first to its last day; touch one to see what it brought. */
export function OfferCalendar({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const today = localDay(shop.ctx.now())
  const [month, setMonth] = useState(monthOf(today, 0))
  const [open, setOpen] = useState<ShopOffer | null>(null)
  const list = useLoad(() => listOffers(shop.ctx), [shop])
  const days = daysInMonth(month)
  const bars = useMemo(() => {
    // Offers that are switched off are left out: they do not run, whatever their dates say.
    const { offers, byNumber } = toCoreOffers((list.value ?? []).filter((offer) => offer.active))
    return calendarBars(offers, month).map((bar) => ({ ...bar, shop: byNumber.get(bar.offer.id) as ShopOffer }))
  }, [list.value, month])
  const title = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
  const todayAt = today.slice(0, 7) === month.slice(0, 7) ? Number(today.slice(8, 10)) : 0

  return (
    <Screen title={t('Calendar and results')} onBack={onBack}>
      <div className="pair">
        <button type="button" onClick={() => setMonth(monthOf(month, -1))} aria-label={t('The month before')}>‹</button>
        <strong className="center" style={{ alignSelf: 'center', textAlign: 'center' }}>{title}</strong>
        <button type="button" onClick={() => setMonth(monthOf(month, 1))} aria-label={t('The month after')}>›</button>
      </div>
      <Problem text={list.error} />
      <div className="list">
        {bars.map((bar) => (
          <button key={bar.shop.id} type="button" className="row" style={{ flexDirection: 'column', alignItems: 'stretch' }} onClick={() => setOpen(bar.shop)}>
            <span><strong>{bar.shop.name}</strong><small>{dealText(t, bar.shop)} · {bar.before ? '‹ ' : ''}{bar.from}–{bar.to}{bar.after ? ' ›' : ''} · {statusOf(t, bar.shop, today).text}</small></span>
            <span aria-hidden="true" style={{ position: 'relative', height: 10, background: 'var(--line)', borderRadius: 5 }}>
              <span style={{ position: 'absolute', top: 0, bottom: 0, left: `${((bar.from - 1) / days) * 100}%`, width: `${((bar.to - bar.from + 1) / days) * 100}%`, background: 'var(--go)', borderRadius: 5 }} />
              {todayAt > 0 && <span style={{ position: 'absolute', top: -3, bottom: -3, left: `${((todayAt - 0.5) / days) * 100}%`, width: 2, background: 'var(--stop)' }} />}
            </span>
          </button>
        ))}
        {list.value && bars.length === 0 && <p className="hint center">{t('No offer runs in this month.')}</p>}
      </div>
      {(list.value ?? []).some((offer) => !offer.active) && (
        <>
          <h2>{t('Switched off')}</h2>
          <div className="list">
            {(list.value ?? []).filter((offer) => !offer.active).map((offer) => (
              <button key={offer.id} type="button" className="row off" onClick={() => setOpen(offer)}><span><strong>{offer.name}</strong><small>{dealText(t, offer)}</small></span><span>›</span></button>
            ))}
          </div>
        </>
      )}
      {open && <ResultsSheet session={session} offer={open} onClose={() => setOpen(null)} />}
    </Screen>
  )
}

function ResultsSheet({ session, offer, onClose }: { session: Session; offer: ShopOffer; onClose: () => void }) {
  const { t } = useLang()
  const results = useLoad(() => offerResults(session.shop.ctx, offer.id), [session.shop, offer.id])
  const r = results.value
  const perDay = (span: { quantity: number; sales: number; days: number }) => rupees(Math.round((span.sales / Math.max(span.days, 1)) * 100) / 100)
  return (
    <Sheet title={offer.name} onClose={onClose}>
      <p className="hint">{dealText(t, offer)} · {targetText(t, offer)}</p>
      <Problem text={results.error} />
      {r && r.bills === 0 && <p className="hint">{t('No bill has had this offer yet.')}</p>}
      {r && r.bills > 0 && (
        <dl className="sums">
          <div className="sum-row"><dt>{t('Bills with the offer')}</dt><dd>{r.bills}</dd></div>
          {offer.kind !== 'bill' && <div className="sum-row"><dt>{t('Units sold on those lines')}</dt><dd>{qty(r.unitsSold)}</dd></div>}
          <div className="sum-row"><dt>{t('Sales after the discount')}</dt><dd>{rupees(r.sales, true)}</dd></div>
          <div className="sum-row"><dt>{t('Discount given')}</dt><dd>{rupees(r.discount, true)}</dd></div>
          {r.profit !== null && <div className="sum-row"><dt>{t('Profit on those lines (from purchase prices)')}</dt><dd>{rupees(r.profit, true)}</dd></div>}
          {r.firstDay && r.lastDay && <div className="sum-row"><dt>{t('First and last bill')}</dt><dd>{shortDay(r.firstDay)} – {shortDay(r.lastDay)}</dd></div>}
        </dl>
      )}
      {r?.during && r.before && (
        <>
          <h3>{t('What it covers sold, a day')}</h3>
          <dl className="sums">
            <div className="sum-row"><dt>{t('During the offer ({from} – {to})', { from: shortDay(r.during.from), to: shortDay(r.during.to) })}</dt><dd>{perDay(r.during)}</dd></div>
            <div className="sum-row"><dt>{t('The {days} days before', { days: r.before.days })}</dt><dd>{perDay(r.before)}</dd></div>
          </dl>
          <p className="hint">{t('Cancelled bills are left out. Returns are not taken off.')}</p>
        </>
      )}
    </Sheet>
  )
}
