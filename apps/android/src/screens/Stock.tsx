import { useState } from 'react'
import { expiryWarnings, getOpenStockCount, stockTableTotals } from '@shop/data'
import { can } from '../can'
import { useLang } from '../lang'
import { Problem, rupees, Screen, useLoad } from '../ui'
import type { Session } from './Main'
import { CountStock } from './stock/Count'
import { Expiry } from './stock/Expiry'
import { Reorder } from './stock/Reorder'
import { Repack } from './stock/Repack'
import { StockTable } from './stock/Table'
import { Wastage } from './stock/Wastage'

type Page = 'menu' | 'table' | 'attention' | 'below' | 'count' | 'wastage' | 'repack' | 'reorder' | 'expiry'

/** Stock: what the shop has, and the jobs that keep the numbers right. */
export function Stock({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [page, setPage] = useState<Page>('menu')
  const back = () => setPage('menu')
  const may = can(user, 'stock')
  const facts = useLoad(async () => ({ totals: await stockTableTotals(shop.ctx), expiry: await expiryWarnings(shop.ctx), count: await getOpenStockCount(shop.ctx) }), [shop, page])

  if (page === 'table') return <StockTable session={session} onBack={back} />
  if (page === 'attention') return <StockTable session={session} onBack={back} state="attention" />
  if (page === 'below') return <StockTable session={session} onBack={back} state="below" />
  if (page === 'count') return <CountStock session={session} onBack={back} />
  if (page === 'wastage') return <Wastage session={session} onBack={back} />
  if (page === 'repack') return <Repack session={session} onBack={back} />
  if (page === 'reorder') return <Reorder session={session} onBack={back} />
  if (page === 'expiry') return <Expiry session={session} onBack={back} />

  const totals = facts.value?.totals
  const expiry = facts.value?.expiry
  return (
    <Screen title={t('Stock')} onBack={onBack}>
      <Problem text={facts.error} />
      {totals && totals.belowZero > 0 && (
        <button type="button" className="alert" onClick={() => setPage('below')}>{t('{count} products show less than zero in stock. Count them.', { count: totals.belowZero })}</button>
      )}
      {expiry && expiry.expired.length > 0 && (
        <button type="button" className="alert" onClick={() => setPage('expiry')}>{t('{count} batches are past their expiry date.', { count: expiry.expired.length })}</button>
      )}
      {totals && (
        <div className="tiles">
          <button type="button" className="tile" onClick={() => setPage('table')}><span>{t('Products with stock')}</span><strong>{totals.inStock + totals.low}</strong><small>{t('of {count}', { count: totals.products })}</small></button>
          <button type="button" className={`tile${totals.low + totals.out + totals.belowZero > 0 ? ' warn-tile' : ''}`} onClick={() => setPage('attention')}><span>{t('Low or out')}</span><strong>{totals.low + totals.out + totals.belowZero}</strong><small>{t('{low} low · {out} out', { low: totals.low, out: totals.out + totals.belowZero })}</small></button>
          <div className="tile"><span>{t('Stock at purchase price')}</span><strong>{rupees(totals.valueAtCost)}</strong>{totals.withoutCost > 0 && <small>{t('{count} products have no purchase price', { count: totals.withoutCost })}</small>}</div>
          <button type="button" className={`tile${expiry && expiry.expiringSoon.length > 0 ? ' warn-tile' : ''}`} onClick={() => setPage('expiry')}><span>{t('Expiring within {days} days', { days: expiry?.withinDays ?? 0 })}</span><strong>{expiry?.expiringSoon.length ?? 0}</strong></button>
        </div>
      )}
      <div className="list menu">
        <button type="button" className="row" onClick={() => setPage('table')}><span>{t('Stock table')}</span><span>›</span></button>
        {may && <button type="button" className="row" onClick={() => setPage('count')}><span>{t('Count stock')}{facts.value?.count ? <small>{t('A count is open')}</small> : null}</span><span>›</span></button>}
        {may && <button type="button" className="row" onClick={() => setPage('wastage')}><span>{t('Wastage')}</span><span>›</span></button>}
        {may && <button type="button" className="row" onClick={() => setPage('repack')}><span>{t('Repack')}</span><span>›</span></button>}
        <button type="button" className="row" onClick={() => setPage('attention')}><span>{t('Low or out')}</span><span>›</span></button>
        <button type="button" className="row" onClick={() => setPage('reorder')}><span>{t('Reorder list')}</span><span>›</span></button>
        <button type="button" className="row" onClick={() => setPage('expiry')}><span>{t('Expiry dates')}</span><span>›</span></button>
      </div>
    </Screen>
  )
}
