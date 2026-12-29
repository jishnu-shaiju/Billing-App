import { countProducts, customerTotals, getSettings, listProducts, localDay, pendingPrintJobs, salesTotals } from '@shop/data'
import { backupState } from '../flows/backup'
import { LanguageSwitch, useLang } from '../lang'
import { Problem, rupees, useLoad } from '../ui'
import type { Session } from './Main'

/** Today at a glance, and what needs attention: a backup that has not left the phone, receipts that did not print, low stock. */
export function Home({ session, onLock }: { session: Session; onLock: () => void }) {
  const { t } = useLang()
  const { shop, user, go } = session
  const { value, error } = useLoad(async () => {
    const today = localDay(shop.ctx.now())
    const settings = await getSettings(shop.ctx)
    const [sales, products, customers, backup, prints, low] = await Promise.all([
      salesTotals(shop.ctx, today, today), countProducts(shop.ctx), customerTotals(shop.ctx), backupState(shop), pendingPrintJobs(shop.ctx),
      listProducts(shop.ctx, { lowOnly: true, shopLowStock: settings.lowStockDefault, limit: 200 }),
    ])
    return { settings, sales, products, customers, backup, prints: prints.length, low: low.length }
  }, [shop])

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
            {!value.backup.hasPassword && user.role === 'Admin' && (
              <button type="button" className="alert" onClick={() => go('more')}>{t('No backup password is set, so no backups are being made. Set it in More › Backup.')}</button>
            )}
            {value.backup.hasPassword && value.backup.remind && (
              <button type="button" className="alert" onClick={() => go('more')}>
                {value.backup.daysSinceSent === null
                  ? t('No backup has left this phone yet. If the phone is lost, the shop’s data is lost. Send one now from More › Backup.')
                  : t('No backup has left this phone for {days} days. Send one now from More › Backup.', { days: value.backup.daysSinceSent })}
              </button>
            )}
            {value.prints > 0 && <button type="button" className="alert" onClick={() => go('more')}>{t('{count} receipts are waiting to print. Open More › Printer.', { count: value.prints })}</button>}
            <button type="button" className="primary big" onClick={() => go('sale')}>{t('New bill')}</button>
            <section className="tiles">
              <button type="button" className="tile" onClick={() => go('bills')}><span>{t('Sales today')}</span><strong>{rupees(value.sales.total)}</strong><small>{t('{count} bills', { count: value.sales.bills })}</small></button>
              <div className="tile"><span>{t('Cash')}</span><strong>{rupees(value.sales.byMethod.cash ?? 0)}</strong><small>{t('UPI')} {rupees(value.sales.byMethod.upi ?? 0)} · {t('Card')} {rupees(value.sales.byMethod.card ?? 0)}</small></div>
              <button type="button" className="tile" onClick={() => go('customers')}><span>{t('Customers owe')}</span><strong>{rupees(value.customers.owed)}</strong><small>{t('{count} customers', { count: value.customers.owing })}</small></button>
              <button type="button" className={`tile${value.low > 0 ? ' warn-tile' : ''}`} onClick={() => go('products')}><span>{t('Low stock')}</span><strong>{value.low}</strong><small>{t('{count} products', { count: value.products.active })}</small></button>
            </section>
            <button type="button" onClick={() => go('bills')}>{t('Bills')}</button>
          </>
        )}
        <button type="button" className="quiet" onClick={onLock}>{t('Lock')}</button>
      </div>
    </div>
  )
}
