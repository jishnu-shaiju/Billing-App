import { useState, type FormEvent } from 'react'
import { addDays } from '@shop/core/employeeView'
import { listAlertReviews, localDay, monthEnd, reviewStaffAlert, staffAlerts, staffScorecard, type StaffAlert } from '@shop/data'
import { useLang } from '../../lang'
import { Problem, rupees, Screen, Sheet, shortTime, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { ALERT_NAMES, alertValue, JOB_NAMES, shiftMonth } from './shared'

type Period = 'month' | 'last' | 'days'

/** Each person's attendance and sales side by side, and what stands out. */
export function Scorecard({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const today = localDay(shop.ctx.now())
  const [period, setPeriod] = useState<Period>('month')
  const [review, setReview] = useState<StaffAlert | null>(null)
  const lastMonth = shiftMonth(today.slice(0, 7), -1)
  const range = period === 'month' ? [`${today.slice(0, 7)}-01`, today] : period === 'last' ? [`${lastMonth}-01`, monthEnd(lastMonth)] : [addDays(today, -29), today]
  const data = useLoad(async () => {
    const [scores, alerts, reviews] = await Promise.all([staffScorecard(shop.ctx, range[0], range[1]), staffAlerts(shop.ctx), listAlertReviews(shop.ctx)])
    return { scores, alerts, reviews }
  }, [shop, period, review])

  return (
    <Screen title={t('Scorecard and alerts')} onBack={onBack}>
      <Problem text={data.error} />
      {(data.value?.alerts.length ?? 0) > 0 && (
        <section>
          <h2>{t('To look into (last 30 days)')}</h2>
          <div className="list">
            {data.value?.alerts.map((alert) => (
              <button key={alert.key} type="button" className="row" onClick={() => setReview(alert)}>
                <span><strong>{alert.name}</strong><small className={alert.level === 'high' ? 'owes' : ''}>{t(ALERT_NAMES[alert.kind], { value: alertValue(alert.kind, alert.value) })}</small></span>
                <span className="hint">{t('Looked into')}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="choice small" role="group" aria-label={t('Period')}>
        <button type="button" className={period === 'month' ? 'on' : ''} aria-pressed={period === 'month'} onClick={() => setPeriod('month')}>{t('This month')}</button>
        <button type="button" className={period === 'last' ? 'on' : ''} aria-pressed={period === 'last'} onClick={() => setPeriod('last')}>{t('Last month')}</button>
        <button type="button" className={period === 'days' ? 'on' : ''} aria-pressed={period === 'days'} onClick={() => setPeriod('days')}>{t('Last 30 days')}</button>
      </div>
      <div className="list">
        {(data.value?.scores ?? []).map((score) => (
          <div key={score.employeeId} className="row plain">
            <span>
              <strong>{score.name}</strong>
              <small>{t(JOB_NAMES[score.job])} · {t('{days} days · {hours} h', { days: score.daysPresent, hours: score.hoursWorked })}{score.lateDays > 0 ? ` · ${t('late {days}', { days: score.lateDays })}` : ''}{score.missingClockOuts > 0 ? ` · ${t('no clock-out {count}', { count: score.missingClockOuts })}` : ''}</small>
              {score.bills > 0 && <small>{t('{count} bills · discount {discount} · cancelled {cancelled}', { count: score.bills, discount: rupees(score.discounts), cancelled: score.cancelledBills })}</small>}
              {score.flags.map((flag) => <small key={flag.kind} className="owes">{t(ALERT_NAMES[flag.kind], { value: alertValue(flag.kind, flag.value) })}</small>)}
            </span>
            <span className="right">{score.bills > 0 && <span>{rupees(score.sales)}</span>}{score.advanceDue > 0 && <small>{t('advance {amount}', { amount: rupees(score.advanceDue) })}</small>}</span>
          </div>
        ))}
        {data.value && data.value.scores.length === 0 && <p className="hint center">{t('Add people first, in Employees, People.')}</p>}
      </div>
      <p className="hint">{t('Sales are the bills made with the person’s own login. Compared with others at the till who made at least 20 bills.')}</p>
      {(data.value?.reviews.length ?? 0) > 0 && (
        <section>
          <h2>{t('Looked into before')}</h2>
          <div className="list">
            {data.value?.reviews.slice(0, 20).map((entry) => (
              <div key={`${entry.key}-${entry.at}`} className="row plain">
                <span><strong>{entry.name}</strong><small>{entry.note}</small><small>{shortTime(entry.at)}{entry.by ? ` · ${entry.by}` : ''}</small></span>
              </div>
            ))}
          </div>
        </section>
      )}
      {review && <ReviewSheet session={session} alert={review} onClose={() => setReview(null)} />}
    </Screen>
  )
}

function ReviewSheet({ session, alert, onClose }: { session: Session; alert: StaffAlert; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await reviewStaffAlert(shop.ctx, actor, alert.key, note)
      onClose()
    })
  }
  return (
    <Sheet title={alert.name} onClose={onClose}>
      <p className="warn">{t(ALERT_NAMES[alert.kind], { value: alertValue(alert.kind, alert.value) })}</p>
      <form onSubmit={submit}>
        <label>{t('What did you find or do?')}<input value={note} onChange={(e) => setNote(e.target.value)} autoFocus required /></label>
        <p className="hint">{t('The alert is then hidden for 30 days. It comes back if it goes on.')}</p>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Looked into')}</button>
      </form>
    </Sheet>
  )
}
