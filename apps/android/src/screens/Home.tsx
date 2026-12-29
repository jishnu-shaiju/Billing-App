import type { CSSProperties } from 'react'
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

// Red for what must be put right now, blue for what is only good to know; amber is the app's own "alert" look.
const LOOK: Record<Level, CSSProperties | undefined> = {
  bad: { background: '#fee2e2', borderColor: '#ef4444', color: '#7f1d1d' },
  warn: undefined,
  info: { background: '#dbeafe', borderColor: '#3b82f6', color: '#1e3a8a' },
}
const ORDER: Record<Level, number> = { bad: 0, warn: 1, info: 2 }

/** Today at a glance, and what needs attention: backups, receipts that did not print, the register day, stock, money owed. */
export function Home({ session, onLock }: { session: Session; onLock: () => void }) {
  const { t } = useLang()
  const { shop, user, go } = session
  const seesReports = can(user, 'reports')
  const seesSuppliers = can(user, 'suppliers')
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
  const most = Math.max(1, ...(value?.week ?? []).map((day) => day.total))
  const weekday = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })

  return (
    <div className="screen">
      <header className="bar">
        <h1>{value?.settings.storeName || t('Shop Billing')}</h1>
        <LanguageSwitch />
      </header>
      <div className="body">
        <p className="hint">{t('Signed in as {name}', { name: user.fullName })} · {t(user.role)}</p>
        <Problem text={error} />
        {value && (
          <>
            {attention.length > 0 && (
              <section aria-label={t('Needs attention')} className="list">
                {attention.map((item) => <button key={item.id} type="button" className="alert" style={LOOK[item.level]} onClick={() => go(item.to)}>{item.text}</button>)}
              </section>
            )}
            <button type="button" className="primary big" onClick={() => go('sale')}>{t('New bill')}</button>
            <section className="tiles">
              <button type="button" className="tile" onClick={() => go('bills')}><span>{t('Sales today')}</span><strong>{rupees(value.sales.total)}</strong><small>{t('{count} bills', { count: value.sales.bills })}</small></button>
              <div className="tile"><span>{t('Cash')}</span><strong>{rupees(value.sales.byMethod.cash ?? 0)}</strong><small>{t('UPI')} {rupees(value.sales.byMethod.upi ?? 0)} · {t('Card')} {rupees(value.sales.byMethod.card ?? 0)}</small></div>
              <button type="button" className="tile" onClick={() => go('more')}><span>{t('Cash in drawer')}</span><strong>{value.drawer ? rupees(value.drawer.expectedCash) : '—'}</strong><small>{value.drawer ? t('since {when}', { when: shortTime(value.drawer.session.openedAt) }) : t('The day is not open')}</small></button>
              <button type="button" className="tile" onClick={() => go('more')}><span>{t('Returns today')}</span><strong>{rupees(value.returns.value)}</strong><small>{t('{count} returns', { count: value.returns.count })}</small></button>
              <button type="button" className="tile" onClick={() => go('customers')}><span>{t('Customers owe')}</span><strong>{rupees(value.customers.owed)}</strong><small>{t('{count} customers', { count: value.customers.owing })}</small></button>
              {value.suppliers && <button type="button" className="tile" onClick={() => go('more')}><span>{t('The shop owes')}</span><strong>{rupees(value.suppliers.owed)}</strong><small>{t('{count} suppliers', { count: value.suppliers.owing })}</small></button>}
              <button type="button" className={`tile${value.stock.low + value.stock.out > 0 ? ' warn-tile' : ''}`} onClick={() => go('products')}><span>{t('Low or out')}</span><strong>{value.stock.low + value.stock.out}</strong><small>{t('{low} low · {out} out', { low: value.stock.low, out: value.stock.out })} · {t('{count} products', { count: value.products.active })}</small></button>
              <button type="button" className={`tile${value.expiry.expired.length > 0 ? ' warn-tile' : ''}`} onClick={() => go('more')}><span>{t('Expiring within {days} days', { days: value.expiry.withinDays })}</span><strong>{value.expiry.expiringSoon.length}</strong><small>{t('{count} past the date', { count: value.expiry.expired.length })}</small></button>
            </section>
            {value.best.length > 0 && (
              <>
                <h2>{t('Best sellers today')}</h2>
                <dl className="sums">
                  {value.best.map((item) => <div key={item.productId ?? item.name} className="sum-row"><dt>{item.name} × {qty(item.quantity)}</dt><dd>{rupees(item.total)}</dd></div>)}
                </dl>
              </>
            )}
            {value.week.length > 0 && (
              <>
                <h2>{t('Last 7 days')}</h2>
                <dl className="sums">
                  {value.week.map((day) => (
                    <div key={day.day} className="sum-row">
                      <dt>{weekday(day.day)} <span aria-hidden="true" style={{ display: 'inline-block', verticalAlign: 'middle', height: 8, borderRadius: 4, background: '#93c5fd', width: `${Math.round((day.total / most) * 45)}vw` }} /></dt>
                      <dd>{rupees(day.total)}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            <h2>{t('Quick actions')}</h2>
            <div className="pair">
              <button type="button" onClick={() => go('bills')}>{t('Bills')}</button>
              <button type="button" onClick={() => go('products')}>{t('Find a product')}</button>
              <button type="button" onClick={() => go('customers')}>{t('Find a customer')}</button>
            </div>
          </>
        )}
        <button type="button" className="quiet" onClick={onLock}>{t('Lock')}</button>
      </div>
    </div>
  )
}
