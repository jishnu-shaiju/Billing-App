import { useState } from 'react'
import { parseCell } from '@shop/core/stockEdits'
import {
  cancelStockCount, countSheet, countSheetHtml, finishStockCount, getOpenStockCount, getStockCount, listCategories, listShelves, listStockCounts, markCountSame, setCountLine, startStockCount,
  type CountScope, type StockCount, type StockCountLine,
} from '@shop/data'
import { useLang } from '../../lang'
import { Problem, qty, rupees, Screen, shortTime, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { dayText, today } from './bits'

/** Count stock: start a count, or carry on with the one that is open. */
export function CountStock({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [kind, setKind] = useState<CountScope['kind']>('all')
  const [categoryId, setCategoryId] = useState('')
  const [shelf, setShelf] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const loaded = useLoad(async () => {
    const [open, categories, shelves, past] = await Promise.all([getOpenStockCount(shop.ctx), listCategories(shop.ctx), listShelves(shop.ctx), listStockCounts(shop.ctx, 10)])
    return { open, categories, shelves, past: past.filter((count) => count.status !== 'open') }
  }, [shop, openId])

  const scopeWords = (count: StockCount) => (count.scope === 'all' ? t('Everything') : count.scope === 'category' ? t('Category: {name}', { name: count.scopeName ?? '' }) : t('Shelf: {name}', { name: count.scopeName ?? '' }))

  if (openId) return <CountLines session={session} countId={openId} scopeWords={scopeWords} onBack={() => setOpenId(null)} />

  function scope(): CountScope {
    if (kind === 'category') {
      if (!categoryId) throw new Error('Choose a category.')
      return { kind, categoryId }
    }
    if (kind === 'shelf') {
      if (!shelf) throw new Error('Choose a shelf.')
      return { kind, shelf }
    }
    return { kind: 'all' }
  }

  const start = () => void run(async () => setOpenId(await startStockCount(shop.ctx, actor, scope())))

  const print = () => void run(async () => {
    const sheet = await countSheet(shop.ctx, scope())
    const html = countSheetHtml(sheet, {
      title: t('Stock count sheet'), day: dayText(today()), product: t('Product'), code: t('Code'), shelf: t('Shelf'), unit: t('Unit'), counted: t('Counted'), countedBy: t('Counted by'),
    })
    await shop.platform.files.printHtml(html, t('Stock count sheet'))
  })

  const open = loaded.value?.open
  const shelves = loaded.value?.shelves ?? []
  return (
    <Screen title={t('Count stock')} onBack={onBack}>
      <Problem text={loaded.error} />
      {open && (
        <button type="button" className="alert" onClick={() => setOpenId(open.id)}>
          {t('A count is open: {scope}. Carry on.', { scope: scopeWords(open) })}
        </button>
      )}
      {loaded.value && !open && (
        <>
          <p>{t('What do you want to count?')}</p>
          <div className="choice" role="group">
            <button type="button" className={kind === 'all' ? 'on' : ''} aria-pressed={kind === 'all'} onClick={() => setKind('all')}>{t('Everything')}</button>
            <button type="button" className={kind === 'category' ? 'on' : ''} aria-pressed={kind === 'category'} onClick={() => setKind('category')}>{t('One category')}</button>
            {shelves.length > 0 && <button type="button" className={kind === 'shelf' ? 'on' : ''} aria-pressed={kind === 'shelf'} onClick={() => setKind('shelf')}>{t('One shelf')}</button>}
          </div>
          {kind === 'category' && (
            <label>{t('Category')}
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">{t('Choose…')}</option>
                {loaded.value.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          {kind === 'shelf' && (
            <label>{t('Shelf')}
              <select value={shelf} onChange={(e) => setShelf(e.target.value)}>
                <option value="">{t('Choose…')}</option>
                {shelves.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          )}
          <Problem text={error} />
          <button type="button" className="primary" disabled={busy} onClick={start}>{t('Start counting')}</button>
          <button type="button" disabled={busy} onClick={print}>{t('Print a blank count sheet')}</button>
          <p className="hint">{t('Counting changes nothing until you finish the count.')}</p>
        </>
      )}
      {(loaded.value?.past.length ?? 0) > 0 && (
        <section>
          <h2>{t('Earlier counts')}</h2>
          <div className="list">
            {loaded.value?.past.map((count) => (
              <button key={count.id} type="button" className="row" onClick={() => setOpenId(count.id)}>
                <span>
                  <strong>{scopeWords(count)}</strong>
                  <small>{shortTime(count.startedAt)} · {count.userName ?? ''}{count.status === 'cancelled' ? ` · ${t('Cancelled')}` : ''}</small>
                </span>
                {count.status === 'finished' && (
                  <span className="right">
                    <small className={count.shortValue > 0 ? 'owes' : ''}>{t('Short {amount}', { amount: rupees(count.shortValue) })}</small>
                    <small>{t('Over {amount}', { amount: rupees(count.overValue) })}</small>
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>
      )}
    </Screen>
  )
}

type Show = 'todo' | 'done' | 'all'

function CountLines({ session, countId, scopeWords, onBack }: { session: Session; countId: string; scopeWords: (count: StockCount) => string; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [show, setShow] = useState<Show>('todo')
  const [search, setSearch] = useState('')
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [turn, setTurn] = useState(0)
  const [done, setDone] = useState('')
  const { busy, error, run } = useAction()
  const count = useLoad(() => getStockCount(shop.ctx, countId), [shop, countId, turn])
  const reload = () => setTurn((n) => n + 1)
  const detail = count.value
  const open = detail?.status === 'open'

  function keep(line: StockCountLine) {
    const text = typed[line.productId]
    if (text === undefined) return
    void run(async () => {
      await setCountLine(shop.ctx, actor, countId, line.productId, text.trim() === '' ? null : parseCell(text))
      setTyped((now) => { const next = { ...now }; delete next[line.productId]; return next })
      reload()
    })
  }

  const same = (line: StockCountLine) => void run(async () => {
    await markCountSame(shop.ctx, actor, countId, [line.productId])
    setTyped((now) => { const next = { ...now }; delete next[line.productId]; return next })
    reload()
  })

  function finish() {
    if (!detail || !window.confirm(t('Finish the count? The stock of {count} counted products is set to what you counted.', { count: detail.summary.counted }))) return
    void run(async () => {
      const result = await finishStockCount(shop.ctx, actor, countId)
      setDone(t('Count finished. {changed} products corrected. Short {short}, over {over}.', { changed: result.changed, short: rupees(result.shortValue), over: rupees(result.overValue) }))
      reload()
    })
  }

  function cancel() {
    if (!window.confirm(t('Cancel this count? The stock stays as it is.'))) return
    void run(async () => {
      await cancelStockCount(shop.ctx, actor, countId)
      onBack()
    })
  }

  const wanted = search.trim().toLowerCase()
  const lines = (detail?.lines ?? []).filter((line) => {
    if (wanted && !line.name.toLowerCase().includes(wanted) && line.barcode.toLowerCase() !== wanted) return false
    if (!open || show === 'all') return true
    // A line typed into stays in view until it is kept, so it does not jump away under the finger.
    if (typed[line.productId] !== undefined) return true
    return show === 'todo' ? line.counted === null || line.recount : line.counted !== null
  })
  const summary = detail?.summary

  return (
    <Screen
      title={detail ? scopeWords(detail) : t('Count stock')}
      onBack={onBack}
      foot={open ? (
        <div className="pair">
          <button type="button" className="danger" disabled={busy} onClick={cancel}>{t('Cancel count')}</button>
          <button type="button" className="primary" disabled={busy || !summary || summary.counted === 0} onClick={finish}>{t('Finish count')}</button>
        </div>
      ) : undefined}
    >
      <Problem text={count.error} />
      {done && <p className="paid" role="status">{done}</p>}
      {detail && summary && (
        <dl className="sums">
          <div className="sum-row"><dt>{t('Counted')}</dt><dd>{t('{counted} of {total}', { counted: summary.counted, total: summary.total })}</dd></div>
          <div className="sum-row"><dt>{t('Short ({count})', { count: summary.short })}</dt><dd className={summary.shortValue > 0 ? 'owes' : ''}>{rupees(summary.shortValue)}</dd></div>
          <div className="sum-row"><dt>{t('Over ({count})', { count: summary.over })}</dt><dd>{rupees(summary.overValue)}</dd></div>
        </dl>
      )}
      {open && summary && summary.recount > 0 && <p className="warn">{t('{count} products were sold or received after you counted them. Count them again.', { count: summary.recount })}</p>}
      {open && (
        <>
          <div className="find">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or code')} aria-label={t('Find a product')} autoCapitalize="none" autoCorrect="off" />
          </div>
          <div className="choice small" role="group">
            <button type="button" className={show === 'todo' ? 'on' : ''} aria-pressed={show === 'todo'} onClick={() => setShow('todo')}>{t('To count')}</button>
            <button type="button" className={show === 'done' ? 'on' : ''} aria-pressed={show === 'done'} onClick={() => setShow('done')}>{t('Counted')}</button>
            <button type="button" className={show === 'all' ? 'on' : ''} aria-pressed={show === 'all'} onClick={() => setShow('all')}>{t('All')}</button>
          </div>
        </>
      )}
      <Problem text={error} />
      <div className="list">
        {lines.map((line) => (
          <div key={line.productId} className={`row plain${line.counted !== null && !line.recount ? ' on' : ''}`}>
            <span>
              <strong>{line.name}</strong>
              <small>{[line.shelf, t('On record {qty} {unit}', { qty: qty(line.stock), unit: line.unit })].filter(Boolean).join(' · ')}</small>
              {line.recount && <small className="owes">{t('Sold or received after you counted. Count again.')}</small>}
              {!line.recount && line.difference !== null && line.difference !== 0 && (
                <small className={line.difference < 0 ? 'owes' : ''}>{line.difference < 0 ? t('Short {qty}', { qty: qty(-line.difference) }) : t('Over {qty}', { qty: qty(line.difference) })} · {rupees(Math.abs(line.value))}</small>
              )}
            </span>
            {open ? (
              <>
                <input
                  type="number" inputMode="decimal" style={{ width: '5.5em' }} aria-label={t('Counted of {name}', { name: line.name })}
                  value={typed[line.productId] ?? (line.counted === null ? '' : qty(line.counted))}
                  onChange={(e) => setTyped((now) => ({ ...now, [line.productId]: e.target.value }))} onBlur={() => keep(line)} onFocus={(e) => e.target.select()}
                />
                <button type="button" className="chip" disabled={busy} aria-label={t('Same: {name}', { name: line.name })} onClick={() => same(line)}>{t('Same')}</button>
              </>
            ) : <span>{line.counted === null ? '' : qty(line.counted)}</span>}
          </div>
        ))}
        {detail && lines.length === 0 && <p className="hint center">{open && show === 'todo' && !wanted ? t('Everything here is counted.') : t('Nothing found.')}</p>}
      </div>
    </Screen>
  )
}
