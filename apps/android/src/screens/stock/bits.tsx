import { useState } from 'react'
import { listStockTable, localDay, type StockLine } from '@shop/data'
import { useLang } from '../../lang'
import { Problem, qty, useLoad } from '../../ui'
import type { Session } from '../Main'

/* Small pieces the stock screens share. */

/** 29/12/2026 from 2026-12-29. */
export const dayText = (day: string): string => day.split('-').reverse().join('/')

export const today = (): string => localDay(new Date())

/** The day `add` days from today, YYYY-MM-DD. */
export function dayFromToday(add: number): string {
  const now = new Date()
  return localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + add))
}

/** Find one product that keeps a stock count. Shows the one chosen with a way to change it. */
export function ProductPicker({ session, label, chosen, onChoose }: { session: Session; label: string; chosen: StockLine | null; onChoose: (product: StockLine | null) => void }) {
  const { t } = useLang()
  const [search, setSearch] = useState('')
  const found = useLoad(() => (search.trim() ? listStockTable(session.shop.ctx, { search, limit: 8 }) : Promise.resolve([])), [session.shop, search])
  if (chosen) {
    return (
      <div className="row plain">
        <span><small>{label}</small><strong>{chosen.name}</strong><small>{t('In stock')} {qty(chosen.stock)} {chosen.unit}</small></span>
        <button type="button" className="chip" onClick={() => onChoose(null)}>{t('Change')}</button>
      </div>
    )
  }
  return (
    <div className="list">
      <label>{label}<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or code')} autoCapitalize="none" autoCorrect="off" /></label>
      <Problem text={found.error} />
      {(found.value ?? []).map((product) => (
        <button key={product.productId} type="button" className="row" onClick={() => { setSearch(''); onChoose(product) }}>
          <span><strong>{product.name}</strong><small>{[product.categoryName, product.shelf].filter(Boolean).join(' · ')}</small></span>
          <span>{qty(product.stock)} {product.unit}</span>
        </button>
      ))}
      {search.trim() !== '' && found.value && found.value.length === 0 && <p className="hint">{t('Nothing found.')}</p>}
    </div>
  )
}
