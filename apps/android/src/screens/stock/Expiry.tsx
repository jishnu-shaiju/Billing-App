import { useState, type FormEvent } from 'react'
import { expiryReport, getSettings, getShelfExpiry, noteShelfExpiry, type ExpiryRow, type StockLine } from '@shop/data'
import { can } from '../../can'
import { useLang } from '../../lang'
import { Problem, qty, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { dayText, ProductPicker } from './bits'

/** Expiry: what is past its date, what is close, and the shelf check. */
export function Expiry({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const may = can(user, 'stock')
  /** 0: the shop's own alert window. */
  const [days, setDays] = useState(0)
  const [checking, setChecking] = useState(false)
  const [turn, setTurn] = useState(0)
  const loaded = useLoad(async () => {
    const alertDays = (await getSettings(shop.ctx)).expiryAlertDays
    return { alertDays, rows: await expiryReport(shop.ctx, days || alertDays) }
  }, [shop, days, turn])
  const rows = loaded.value?.rows ?? []
  const expired = rows.filter((row) => row.daysLeft < 0)
  const soon = rows.filter((row) => row.daysLeft >= 0)

  const line = (row: ExpiryRow) => (
    <div key={`${row.productId} ${row.batch} ${row.expiryDate}`} className="row plain">
      <span>
        <strong>{row.productName}</strong>
        <small>{row.fromShelf ? t('Shelf check') : row.batch ? t('Batch {batch}', { batch: row.batch }) : t('No batch number')} · {dayText(row.expiryDate)} · {qty(row.quantity)} {row.unit}</small>
      </span>
      <span className={`right${row.daysLeft < 0 ? ' owes' : ''}`}>
        {row.daysLeft < 0 ? t('Expired {days} days ago', { days: -row.daysLeft }) : row.daysLeft === 0 ? t('Expires today') : t('{days} days left', { days: row.daysLeft })}
        <small>{rupees(row.valueAtCost)}</small>
      </span>
    </div>
  )

  return (
    <Screen title={t('Expiry dates')} onBack={onBack} foot={may ? <button type="button" className="primary" onClick={() => setChecking(true)}>{t('Check a shelf')}</button> : undefined}>
      <div className="choice small" role="group">
        <button type="button" className={days === 0 ? 'on' : ''} aria-pressed={days === 0} onClick={() => setDays(0)}>{t('Within {days} days', { days: loaded.value?.alertDays ?? 30 })}</button>
        <button type="button" className={days === 90 ? 'on' : ''} aria-pressed={days === 90} onClick={() => setDays(90)}>{t('Within {days} days', { days: 90 })}</button>
        <button type="button" className={days === 3650 ? 'on' : ''} aria-pressed={days === 3650} onClick={() => setDays(3650)}>{t('All')}</button>
      </div>
      <Problem text={loaded.error} />
      {expired.length > 0 && (
        <section>
          <h2 className="owes">{t('Past the date ({count})', { count: expired.length })}</h2>
          <p className="warn">{t('Take these off the shelf and write them off in Wastage.')}</p>
          <div className="list">{expired.map(line)}</div>
        </section>
      )}
      {soon.length > 0 && (
        <section>
          <h2>{t('Expiring soon ({count})', { count: soon.length })}</h2>
          <div className="list">{soon.map(line)}</div>
        </section>
      )}
      {loaded.value && rows.length === 0 && <p className="hint center">{t('Nothing is close to its expiry date.')}</p>}
      <p className="hint">{t('The quantities are an estimate: the oldest stock is taken to be sold first. A shelf check gives the real dates.')}</p>
      {checking && <ShelfCheckSheet session={session} onClose={() => { setChecking(false); setTurn((n) => n + 1) }} />}
    </Screen>
  )
}

interface DateLine { expiryDate: string; quantity: string }

/** The shelf check: read the dates off the packs of one product and note them. */
function ShelfCheckSheet({ session, onClose }: { session: Session; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [product, setProduct] = useState<StockLine | null>(null)
  const [dates, setDates] = useState<DateLine[]>([{ expiryDate: '', quantity: '' }])
  const { busy, error, run } = useAction()
  const known = useLoad(async () => {
    if (!product) return null
    const found = await getShelfExpiry(shop.ctx, product.productId)
    setDates(found.dates.length > 0 ? found.dates.map((date) => ({ expiryDate: date.expiryDate, quantity: date.quantity === null ? '' : String(date.quantity) })) : [{ expiryDate: '', quantity: '' }])
    return found
  }, [shop, product])
  const set = (index: number, change: Partial<DateLine>) => setDates((now) => now.map((date, i) => (i === index ? { ...date, ...change } : date)))

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (!product) throw new Error('Choose a product.')
      const filled = dates.filter((date) => date.expiryDate !== '')
      await noteShelfExpiry(shop.ctx, actor, product.productId, filled.map((date) => ({ expiryDate: date.expiryDate, quantity: date.quantity.trim() === '' ? null : toNumber(date.quantity) })))
      onClose()
    })
  }

  return (
    <Sheet title={t('Check a shelf')} onClose={onClose}>
      <form onSubmit={submit}>
        <ProductPicker session={session} label={t('Product')} chosen={product} onChoose={setProduct} />
        <Problem text={known.error} />
        {product && known.value && (
          <>
            {known.value.notedAt && <p className="hint">{t('Last checked {when} by {name}', { when: shortTime(known.value.notedAt), name: known.value.notedBy ?? '—' })}</p>}
            {known.value.fromBatches.length > 0 && (
              <p className="hint">{t('From purchases')}: {known.value.fromBatches.map((batch) => `${dayText(batch.expiryDate)} (${qty(batch.quantity)})`).join(', ')}</p>
            )}
            <p>{t('Read the dates on the packs. Leave the number empty if you did not count them.')}</p>
            {dates.map((date, index) => (
              <div key={index} className="pair">
                <label>{t('Expiry date {n}', { n: index + 1 })}<input type="date" value={date.expiryDate} onChange={(e) => set(index, { expiryDate: e.target.value })} /></label>
                <label>{t('How many ({unit})', { unit: product.unit })}<input type="number" inputMode="decimal" min={0} step="any" value={date.quantity} onChange={(e) => set(index, { quantity: e.target.value })} /></label>
              </div>
            ))}
            <button type="button" onClick={() => setDates((now) => [...now, { expiryDate: '', quantity: '' }])}>{t('Another date')}</button>
          </>
        )}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || !product}>{t('Save the dates')}</button>
      </form>
    </Sheet>
  )
}
