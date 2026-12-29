import { useState, type FormEvent } from 'react'
import { WASTAGE_REASONS, wastageReport, writeOffStock, type StockLine } from '@shop/data'
import { useLang } from '../../lang'
import { NumberInput, Problem, qty, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { dayFromToday, ProductPicker, today } from './bits'

/** Wastage: write stock off, and see what was lost in a range of days. */
export function Wastage({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [from, setFrom] = useState(() => dayFromToday(-29))
  const [to, setTo] = useState(today)
  const [writing, setWriting] = useState(false)
  const [turn, setTurn] = useState(0)
  const report = useLoad(() => wastageReport(shop.ctx, from, to), [shop, from, to, turn])
  const lost = report.value

  return (
    <Screen title={t('Wastage')} onBack={onBack} foot={<button type="button" className="primary" onClick={() => setWriting(true)}>{t('Write off stock')}</button>}>
      <div className="pair">
        <label>{t('From')}<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>{t('To')}<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <Problem text={report.error} />
      {lost && (
        <>
          <div className="tiles">
            <div className="tile"><span>{t('Lost, at purchase price')}</span><strong>{rupees(lost.value)}</strong><small>{t('{count} entries', { count: lost.entries.length })}</small></div>
            <div className="tile"><span>{t('Share of sales')}</span><strong>{lost.percentOfSales === null ? '—' : `${lost.percentOfSales}%`}</strong><small>{t('Sales {amount}', { amount: rupees(lost.sales) })}</small></div>
          </div>
          {lost.withoutCost > 0 && <p className="hint">{t('{count} entries are of products with no purchase price, so their loss shows as ₹0.', { count: lost.withoutCost })}</p>}
          {lost.byReason.length > 0 && (
            <section>
              <h2>{t('By reason')}</h2>
              <div className="list">
                {lost.byReason.map((row) => <div key={row.reason} className="row plain"><span><strong>{t(row.reason)}</strong><small>{t('{count} entries', { count: row.entries })}</small></span><span>{rupees(row.value)}</span></div>)}
              </div>
            </section>
          )}
          {lost.byProduct.length > 0 && (
            <section>
              <h2>{t('By product')}</h2>
              <div className="list">
                {lost.byProduct.slice(0, 20).map((row) => <div key={row.productId} className="row plain"><span><strong>{row.productName}</strong><small>{qty(row.quantity)} {row.unit}</small></span><span>{rupees(row.value)}</span></div>)}
              </div>
            </section>
          )}
          {lost.entries.length > 0 && (
            <section>
              <h2>{t('Entries')}</h2>
              <div className="list">
                {lost.entries.slice(0, 100).map((entry) => (
                  <div key={entry.id} className="row plain">
                    <span><strong>{entry.productName}</strong><small>{shortTime(entry.at)} · {t(entry.reason)}{entry.note ? ` · ${entry.note}` : ''}{entry.userName ? ` · ${entry.userName}` : ''}</small></span>
                    <span className="right">{rupees(entry.value)}<small>{qty(entry.quantity)} {entry.unit}</small></span>
                  </div>
                ))}
              </div>
            </section>
          )}
          {lost.entries.length === 0 && <p className="hint center">{t('Nothing was lost in these days.')}</p>}
        </>
      )}
      {writing && <WriteOffSheet session={session} onClose={() => setWriting(false)} onSaved={() => { setWriting(false); setTurn((n) => n + 1) }} />}
    </Screen>
  )
}

function WriteOffSheet({ session, onClose, onSaved }: { session: Session; onClose: () => void; onSaved: () => void }) {
  const { t } = useLang()
  const [product, setProduct] = useState<StockLine | null>(null)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState(WASTAGE_REASONS[0])
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (!product) throw new Error('Choose a product.')
      await writeOffStock(session.shop.ctx, session.actor, { productId: product.productId, quantity: toNumber(amount), reason, note })
      onSaved()
    })
  }

  return (
    <Sheet title={t('Write off stock')} onClose={onClose}>
      <form onSubmit={submit}>
        <ProductPicker session={session} label={t('Product')} chosen={product} onChoose={setProduct} />
        {product && (
          <>
            <NumberInput label={t('How much was lost ({unit})', { unit: product.unit })} value={amount} onChange={setAmount} />
            {toNumber(amount) > 0 && <p className="hint">{t('Worth {amount} at purchase price', { amount: rupees(Math.round(toNumber(amount) * product.purchasePrice * 100) / 100) })}</p>}
            <div className="choice small" role="group" aria-label={t('Reason')}>
              {WASTAGE_REASONS.map((r) => <button key={r} type="button" className={reason === r ? 'on' : ''} aria-pressed={reason === r} onClick={() => setReason(r)}>{t(r)}</button>)}
            </div>
            <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
          </>
        )}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || !product}>{t('Write off')}</button>
      </form>
    </Sheet>
  )
}
