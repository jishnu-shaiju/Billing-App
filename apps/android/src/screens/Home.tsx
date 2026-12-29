import { useState } from 'react'
import {
  bestSellers, cashCloseReminder, countProducts, customerTiles, customerTotals, expiryWarnings, getSettings, localDay, openCashDaySummary, pendingPrintJobs, returnTotals, salesByDay, salesTotals, setupList,
  stockTableTotals, supplierTotals,
} from '@shop/data'
import { can, isAdmin } from '../can'
import { backupState } from '../flows/backup'
import { LanguageSwitch, useLang } from '../lang'
import { Problem, qty, rupees, shortTime, useLoad } from '../ui'
import type { Session, Tab } from './Main'

type Level = 'bad' | 'warn' | 'info'
interface Attention { id: string; level: Level; text: string; to: Tab }

const ORDER: Record<Level, number> = { bad: 0, warn: 1, info: 2 }

/** Today at a glance, and what needs attention: backups, receipts that did not print, the register day, stock, money owed. */
export function Home({ session, onLock }: { session: Session; onLock: () => void }) {
  const { t } = useLang()
  const { shop, user, go } = session
  const seesReports = can(user, 'reports')
  const seesSuppliers = can(user, 'suppliers')
  const [allAttention, setAllAttention] = useState(false)
  const [chart, setChart] = useState<'week' | 'best'>('week')
  const [picked, setPicked] = useState<string | null>(null)
  const { value, error } = useLoad(async () => {
    const today = localDay(shop.ctx.now())
    const settings = await getSettings(shop.ctx)
    const [sales, returns, products, customers, tiles, backup, prints, stock, expiry, drawer, close] = await Promise.all([
      salesTotals(shop.ctx, today, today), returnTotals(shop.ctx, today, today), countProducts(shop.ctx), customerTotals(shop.ctx), customerTiles(shop.ctx), backupState(shop), pendingPrintJobs(shop.ctx),
      stockTableTotals(shop.ctx), expiryWarnings(shop.ctx), openCashDaySummary(shop.ctx), cashCloseReminder(shop.ctx),
    ])
    const suppliers = seesSuppliers ? await supplierTotals(shop.ctx) : null
    const week = seesReports ? await salesByDay(shop.ctx, 7) : []
    const best = seesReports ? await bestSellers(shop.ctx, today, today, 5) : []
    const setup = isAdmin(user) ? await setupList(shop.ctx) : null
    return { settings, sales, returns, products, customers, tiles, backup, prints: prints.length, stock, expiry, drawer, close, suppliers, week, best, setup }
  }, [shop])

  const attention: Attention[] = []
  if (value) {
    const add = (id: string, level: Level, text: string, to: Tab) => attention.push({ id, level, text, to })
    if (!value.backup.hasPassword && user.role === 'Admin') add('backup-password', 'bad', t('No backup password is set, so no backups are being made. Set it in More › Backup.'), 'more')
    if (value.backup.hasPassword && value.backup.remind) {
      add('backup-sent', value.backup.daysSinceSent === null ? 'bad' : 'warn', value.backup.daysSinceSent === null
        ? t('No backup has left this phone yet. If the phone is lost, the shop’s data is lost. Send one now from More › Backup.')
        : t('No backup has left this phone for {days} days. Send one now from More › Backup.', { days: value.backup.daysSinceSent }), 'more')
    }
    if (value.prints > 0) add('prints', 'warn', t('{count} receipts are waiting to print. Open More › Printer.', { count: value.prints }), 'more')
    if (value.close.due) add('close', 'warn', t('The register day opened on {when} is still open. Close it in More › Cash register.', { when: shortTime(value.close.openedAt ?? '') }), 'more')
    if (!value.close.openedAt) add('open', 'info', t('The register day is not open. Open it in More › Cash register.'), 'more')
    if (value.expiry.expired.length > 0) add('expired', 'bad', t('{count} batches are past their expiry date. See More › Stock › Expiry dates.', { count: value.expiry.expired.length }), 'more')
    if (value.stock.belowZero > 0) add('below', 'warn', t('{count} products show less than zero in stock. Count them in More › Stock.', { count: value.stock.belowZero }), 'more')
    if (value.tiles.overLimit.length > 0) add('limit', 'warn', t('{count} customers owe more than their credit limit.', { count: value.tiles.overLimit.length }), 'customers')
    if (value.suppliers && value.suppliers.overdueCount > 0) add('suppliers', 'warn', t('{amount} is overdue to {count} suppliers. See More › Suppliers.', { amount: rupees(value.suppliers.overdue), count: value.suppliers.overdueCount }), 'more')
    if (value.setup && !value.setup.complete) add('setup', 'info', t('Setting up the shop: {done} of {total} done. See More › Settings.', { done: value.setup.done, total: value.setup.total }), 'more')
    attention.sort((a, b) => ORDER[a.level] - ORDER[b.level])
  }
  const week = value?.week ?? []
  const most = Math.max(1, ...week.map((day) => day.total))
  const dayName = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short' })
  const weekday = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  const shownDay = week.find((day) => day.day === picked) ?? week[week.length - 1]
  const shownAttention = allAttention ? attention : attention.slice(0, 1)
  const lowOrOut = value ? value.stock.low + value.stock.out : 0

  return (
    <div className="screen">
      <header className="bar">
        <h1>{value?.settings.storeName || t('Shop Billing')}</h1>
        <LanguageSwitch />
        <button type="button" className="icon-btn" aria-label={t('Lock')} onClick={onLock}>🔒</button>
      </header>
      <div className="body">
        <Problem text={error} />
        {value && (
          <>
            <div className="hero">
              <button type="button" className="hero-sales" onClick={() => go('bills')}>
                <span>{t('Sales today')}</span>
                <strong>{rupees(value.sales.total)}</strong>
                <small>{t('{count} bills', { count: value.sales.bills })} · {t('Cash')} {rupees(value.sales.byMethod.cash ?? 0)} · {t('UPI')} {rupees(value.sales.byMethod.upi ?? 0)} · {t('Card')} {rupees(value.sales.byMethod.card ?? 0)}</small>
              </button>
              <button type="button" className="hero-go" onClick={() => go('sale')}>{t('New bill')}</button>
            </div>
            {attention.length > 0 && (
              <section aria-label={t('Needs attention')} className="list tight">
                {shownAttention.map((item) => <button key={item.id} type="button" className={`alert${item.level === 'warn' ? '' : ` ${item.level}`}`} onClick={() => go(item.to)}>{item.text}</button>)}
                {attention.length > 1 && (
                  <button type="button" className="more-link" aria-expanded={allAttention} onClick={() => setAllAttention(!allAttention)}>
                    {allAttention ? t('Show less') : t('{count} more to look at', { count: attention.length - 1 })}
                  </button>
                )}
              </section>
            )}
            <section className="tiles three">
              <button type="button" className={`tile${value.drawer ? ' good' : ''}`} onClick={() => go('more')}><span>{t('Cash in drawer')}</span><strong>{value.drawer ? rupees(value.drawer.expectedCash) : '—'}</strong><small>{value.drawer ? t('since {when}', { when: shortTime(value.drawer.session.openedAt) }) : t('The day is not open')}</small></button>
              <button type="button" className={`tile${value.customers.owed > 0 ? ' info' : ''}`} onClick={() => go('customers')}><span>{t('Customers owe')}</span><strong>{rupees(value.customers.owed)}</strong><small>{t('{count} customers', { count: value.customers.owing })}</small></button>
              {value.suppliers && <button type="button" className={`tile${value.suppliers.owed > 0 ? ' violet' : ''}`} onClick={() => go('more')}><span>{t('The shop owes')}</span><strong>{rupees(value.suppliers.owed)}</strong><small>{t('{count} suppliers', { count: value.suppliers.owing })}</small></button>}
              <button type="button" className="tile" onClick={() => go('more')}><span>{t('Returns today')}</span><strong>{rupees(value.returns.value)}</strong><small>{t('{count} returns', { count: value.returns.count })}</small></button>
              <button type="button" className={`tile${value.stock.out > 0 ? ' bad' : lowOrOut > 0 ? ' warn-tile' : ''}`} onClick={() => go('products')}><span>{t('Low or out')}</span><strong>{lowOrOut}</strong><small>{t('{low} low · {out} out', { low: value.stock.low, out: value.stock.out })}</small></button>
              <button type="button" className={`tile${value.expiry.expired.length > 0 ? ' bad' : value.expiry.expiringSoon.length > 0 ? ' warn-tile' : ''}`} onClick={() => go('more')}><span>{t('Expiring within {days} days', { days: value.expiry.withinDays })}</span><strong>{value.expiry.expiringSoon.length}</strong><small>{t('{count} past the date', { count: value.expiry.expired.length })}</small></button>
            </section>
            {(week.length > 0 || value.best.length > 0) && (
              <section className="card">
                <div className="seg" role="group">
                  <button type="button" className={chart === 'week' ? 'on' : ''} aria-pressed={chart === 'week'} onClick={() => setChart('week')}>{t('Last 7 days')}</button>
                  <button type="button" className={chart === 'best' ? 'on' : ''} aria-pressed={chart === 'best'} onClick={() => setChart('best')}>{t('Best sellers today')}</button>
                </div>
                {chart === 'week' && week.length > 0 && (
                  <>
                    <div className="bars">
                      {week.map((day, index) => (
                        <button key={day.day} type="button" className={`${index === week.length - 1 ? 'today' : ''}${shownDay?.day === day.day ? ' on' : ''}`} aria-label={`${weekday(day.day)} ${rupees(day.total)}`} aria-pressed={shownDay?.day === day.day} onClick={() => setPicked(day.day)}>
                          <i style={{ height: `${Math.max(4, Math.round((day.total / most) * 100))}%` }} />
                          <span>{dayName(day.day)}</span>
                        </button>
                      ))}
                    </div>
                    {shownDay && <p className="bars-note"><span>{weekday(shownDay.day)}</span><strong>{rupees(shownDay.total)}</strong></p>}
                  </>
                )}
                {chart === 'best' && (value.best.length > 0
                  ? <dl className="sums flat">{value.best.map((item) => <div key={item.productId ?? item.name} className="sum-row"><dt>{item.name} × {qty(item.quantity)}</dt><dd>{rupees(item.total)}</dd></div>)}</dl>
                  : <p className="hint center">{t('Nothing sold yet today.')}</p>)}
              </section>
            )}
          </>
        )}
        <p className="hint center">{t('Signed in as {name}', { name: user.fullName })} · {t(user.role)}</p>
      </div>
    </div>
  )
}
