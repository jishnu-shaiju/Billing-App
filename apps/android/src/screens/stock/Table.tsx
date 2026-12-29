import { useState, type FormEvent } from 'react'
import { ADD_REASONS, REMOVE_REASONS } from '@shop/core/wastage'
import { parseCell, qtyEditError } from '@shop/core/stockEdits'
import { adjustStock, listCategories, listStockTable, saveStockEdits, type StockLine, type StockState } from '@shop/data'
import { can } from '../../can'
import { useLang } from '../../lang'
import { NumberInput, Problem, qty, Screen, Sheet, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'

const PAGE = 50
/** Reasons for a number typed straight into the table. */
export const EDIT_REASONS = ['Counted on the shelf', 'Damaged', 'Expired', 'Lost or stolen', 'Used in the shop', 'Found during count', 'Other']

type Filter = '' | StockState | 'attention'

/** The stock table. A number typed over the stock is kept until "Save changes", then all are saved together. */
export function StockTable({ session, onBack, state = '' }: { session: Session; onBack: () => void; state?: Filter }) {
  const { t } = useLang()
  const { shop, user } = session
  const may = can(user, 'stock')
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [filter, setFilter] = useState<Filter>(state)
  const [limit, setLimit] = useState(PAGE)
  const [typed, setTyped] = useState<Record<string, { text: string; line: StockLine }>>({})
  const [saving, setSaving] = useState(false)
  const [adjusting, setAdjusting] = useState<StockLine | null>(null)
  const [turn, setTurn] = useState(0)
  const categories = useLoad(() => listCategories(shop.ctx), [shop])
  const list = useLoad(() => listStockTable(shop.ctx, { search, categoryId: categoryId || undefined, state: filter || undefined, limit }), [shop, search, categoryId, filter, limit, turn])

  const changes = Object.values(typed).filter((edit) => edit.text.trim() !== '' && parseCell(edit.text) !== edit.line.stock)
  const wrong = changes.some((edit) => qtyEditError(parseCell(edit.text)) !== null)

  function type(line: StockLine, text: string) {
    setTyped((now) => {
      const next = { ...now }
      if (text.trim() === '') delete next[line.productId]
      else next[line.productId] = { text, line: now[line.productId]?.line ?? line }
      return next
    })
  }

  const FILTERS: Array<[Filter, string]> = [['', t('All')], ['attention', t('Low or out')], ['below', t('Below zero')]]

  return (
    <Screen
      title={t('Stock table')}
      onBack={onBack}
      foot={changes.length > 0 ? <button type="button" className="primary" disabled={wrong} onClick={() => setSaving(true)}>{t('Save {count} changes', { count: changes.length })}</button> : undefined}
    >
      <div className="find">
        <input value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE) }} placeholder={t('Name or code')} aria-label={t('Find a product')} autoCapitalize="none" autoCorrect="off" />
      </div>
      <div className="filters">
        <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label={t('Category')}>
          <option value="">{t('All categories')}</option>
          {(categories.value ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div className="choice small" role="group">
        {FILTERS.map(([key, label]) => <button key={key} type="button" className={filter === key ? 'on' : ''} aria-pressed={filter === key} onClick={() => { setFilter(key); setLimit(PAGE) }}>{label}</button>)}
      </div>
      {filter === 'below' && <p className="warn">{t('The records show less than zero for these. They were sold while the count was wrong. Count them and type what is there.')}</p>}
      {may && <p className="hint">{t('Type the number that is really there. Nothing is saved until you press Save.')}</p>}
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((line) => {
          const edit = typed[line.productId]
          const bad = edit ? qtyEditError(parseCell(edit.text)) : null
          return (
            <div key={line.productId} className={`row plain${edit ? ' on' : ''}`}>
              <button type="button" className="grow" disabled={!may} onClick={() => setAdjusting(line)}>
                <strong>{line.name}</strong>
                <small>{[line.categoryName, line.shelf].filter(Boolean).join(' · ')}</small>
                <small className={line.state === 'in' ? '' : 'owes'}>
                  {line.state === 'below' ? t('Below zero') : line.state === 'out' ? t('Out of stock') : line.state === 'low' ? t('Low: at or below {level}', { level: qty(line.lowLevel) }) : t('In stock')}
                  {bad ? ` · ${t(bad)}` : ''}
                </small>
              </button>
              {may
                ? <input type="number" inputMode="decimal" style={{ width: '6em' }} aria-label={t('Stock of {name}', { name: line.name })} value={edit?.text ?? ''} placeholder={qty(line.stock)} onChange={(e) => type(line, e.target.value)} onFocus={(e) => e.target.select()} />
                : <span className={line.state === 'in' ? '' : 'owes'}>{qty(line.stock)}</span>}
              <small>{line.unit}</small>
            </div>
          )
        })}
        {list.value && list.value.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
        {list.value && list.value.length >= limit && <button type="button" onClick={() => setLimit(limit + PAGE)}>{t('Show more')}</button>}
      </div>
      {saving && <SaveSheet session={session} changes={changes} onClose={() => setSaving(false)} onSaved={() => { setSaving(false); setTyped({}); setTurn((n) => n + 1) }} />}
      {adjusting && <AdjustSheet session={session} line={adjusting} onClose={() => setAdjusting(null)} onSaved={() => { setAdjusting(null); type(adjusting, ''); setTurn((n) => n + 1) }} />}
    </Screen>
  )
}

function SaveSheet({ session, changes, onClose, onSaved }: { session: Session; changes: Array<{ text: string; line: StockLine }>; onClose: () => void; onSaved: () => void }) {
  const { t } = useLang()
  const [reason, setReason] = useState(EDIT_REASONS[0])
  const { busy, error, run } = useAction()

  function save() {
    void run(async () => {
      await saveStockEdits(session.shop.ctx, session.actor, changes.map((edit) => ({ productId: edit.line.productId, quantity: parseCell(edit.text), expected: edit.line.stock })), reason)
      onSaved()
    })
  }

  return (
    <Sheet title={t('Save the stock changes')} onClose={onClose}>
      <div className="list">
        {changes.map((edit) => {
          const difference = parseCell(edit.text) - edit.line.stock
          return (
            <div key={edit.line.productId} className="row plain">
              <span><strong>{edit.line.name}</strong><small>{qty(edit.line.stock)} → {qty(parseCell(edit.text))} {edit.line.unit}</small></span>
              <span className={difference < 0 ? 'owes' : 'paid'}>{difference > 0 ? '+' : ''}{qty(difference)}</span>
            </div>
          )
        })}
      </div>
      <label>{t('Reason')}<select value={reason} onChange={(e) => setReason(e.target.value)}>{EDIT_REASONS.map((r) => <option key={r} value={r}>{t(r)}</option>)}</select></label>
      <Problem text={error} />
      <button type="button" className="primary" disabled={busy} onClick={save}>{busy ? t('Please wait…') : t('Save')}</button>
    </Sheet>
  )
}

/** Add or remove stock of one product, with a reason. */
function AdjustSheet({ session, line, onClose, onSaved }: { session: Session; line: StockLine; onClose: () => void; onSaved: () => void }) {
  const { t } = useLang()
  const [direction, setDirection] = useState<'in' | 'out'>('out')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState(REMOVE_REASONS[0])
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()
  const reasons = direction === 'in' ? ADD_REASONS : REMOVE_REASONS

  function turnTo(next: 'in' | 'out') {
    setDirection(next)
    setReason((next === 'in' ? ADD_REASONS : REMOVE_REASONS)[0])
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const quantity = toNumber(amount)
      if (!(quantity > 0)) throw new Error('Enter how many.')
      await adjustStock(session.shop.ctx, session.actor, line.productId, direction === 'in' ? quantity : -quantity, reason, note)
      onSaved()
    })
  }

  return (
    <Sheet title={t('Add or remove stock')} onClose={onClose}>
      <p>{line.name} · {t('In stock')} {qty(line.stock)} {line.unit}</p>
      <form onSubmit={submit}>
        <div className="choice" role="group">
          <button type="button" className={direction === 'in' ? 'on' : ''} aria-pressed={direction === 'in'} onClick={() => turnTo('in')}>{t('Add stock')}</button>
          <button type="button" className={direction === 'out' ? 'on' : ''} aria-pressed={direction === 'out'} onClick={() => turnTo('out')}>{t('Take stock out')}</button>
        </div>
        <NumberInput label={t('How many ({unit})', { unit: line.unit })} value={amount} onChange={setAmount} autoFocus />
        <label>{t('Reason')}<select value={reason} onChange={(e) => setReason(e.target.value)}>{reasons.map((r) => <option key={r} value={r}>{t(r)}</option>)}</select></label>
        <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{t('Save')}</button>
      </form>
    </Sheet>
  )
}
