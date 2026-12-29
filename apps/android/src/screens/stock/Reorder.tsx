import { useState, type FormEvent } from 'react'
import {
  deleteSeason, listCategories, listSeasons, markShelvesRefilled, reorderList, saveSeason, supplierOrderText,
  type FestivalSeason, type ReorderGroup, type ReorderLine,
} from '@shop/data'
import { can } from '../../can'
import { useLang } from '../../lang'
import { NumberInput, Problem, qty, rupees, Screen, Sheet, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { dayText, today } from './bits'

type Translate = ReturnType<typeof useLang>['t']

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * A note from the reorder rule, in the screen language. The rule writes its
 * notes as English sentences with the numbers inside, so they are taken apart here.
 */
export function whyNote(t: Translate, note: string): string {
  const lastYearMore = /^Last year these weeks sold ([\d.]+)× usual$/.exec(note)
  if (lastYearMore) return t('Last year these weeks sold {times} times the usual', { times: lastYearMore[1] })
  const lastYearLess = /^Last year these weeks sold (\d+)% less than usual$/.exec(note)
  if (lastYearLess) return t('Last year these weeks sold {percent}% less than usual', { percent: lastYearLess[1] })
  const busy = /^(.+) sell (\d+)% more$/.exec(note)
  if (busy) {
    const days = WEEKDAYS.filter((day) => busy[1].includes(`${day}s`)).map((day) => t(day))
    if (days.length > 0) return t('{days} sell {percent}% more', { days: days.join(', '), percent: busy[2] })
  }
  // A season's own name and percent: "Onam: +40%".
  return note
}

/** Why a product is on the list, in a few words. */
export function whyText(t: Translate, line: ReorderLine): string {
  const first = line.reason === 'flagged' ? t('Shelf marked empty by {name}', { name: line.flaggedBy ?? '—' })
    : line.reason === 'out' ? t('Out of stock')
      : line.reason === 'low' ? t('Low: {stock} left, low at {level}', { stock: qty(line.stock), level: qty(line.lowLevel) })
        : t('Will run out within a week: {stock} left', { stock: qty(line.stock) })
  const sold = line.sold30 > 0 ? [t('Sold {qty} in 30 days', { qty: qty(line.sold30) })] : []
  return [first, ...sold, ...line.notes.map((note) => whyNote(t, note))].join(' · ')
}

/** The reorder list: what to buy now, by supplier, and the order to send. */
export function Reorder({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const may = can(user, 'stock')
  const [seasons, setSeasons] = useState(false)
  const [turn, setTurn] = useState(0)
  /** Quantities typed over the suggestion, and lines left out of the order. */
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [skipped, setSkipped] = useState<Record<string, boolean>>({})
  const [done, setDone] = useState('')
  const { busy, error, run } = useAction()
  const list = useLoad(() => reorderList(shop.ctx), [shop, turn, seasons])

  if (seasons) return <Seasons session={session} onBack={() => setSeasons(false)} />

  const quantity = (line: ReorderLine) => (typed[line.productId] === undefined ? line.suggestedQty : toNumber(typed[line.productId]))
  const chosen = (group: ReorderGroup) => group.lines.filter((line) => !skipped[line.productId]).map((line) => ({ productId: line.productId, quantity: quantity(line) }))

  const share = (group: ReorderGroup) => void run(async () => {
    const order = await supplierOrderText(shop.ctx, group.supplierId, chosen(group))
    await shop.platform.files.shareText(t('Order for {name}', { name: order.supplierName ?? t('No supplier') }), order.text)
    setDone('')
  })

  const copy = (group: ReorderGroup) => void run(async () => {
    const order = await supplierOrderText(shop.ctx, group.supplierId, chosen(group))
    if (!navigator.clipboard) throw new Error('This phone cannot copy. Use Share.')
    await navigator.clipboard.writeText(order.text)
    setDone(t('The order is copied. Paste it where you want.'))
  })

  const refilled = (line: ReorderLine) => void run(async () => {
    await markShelvesRefilled(shop.ctx, actor, [line.productId])
    setTurn((n) => n + 1)
  })

  return (
    <Screen title={t('Reorder list')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setSeasons(true)}>{t('Festival seasons')}</button>}>
      <Problem text={list.error} />
      <Problem text={error} />
      {done && <p className="paid" role="status">{done}</p>}
      {list.value && list.value.length === 0 && <p className="hint center">{t('Nothing needs ordering now.')}</p>}
      {(list.value ?? []).map((group) => {
        const lines = chosen(group)
        const estimate = group.lines.filter((line) => !skipped[line.productId]).reduce((sum, line) => sum + quantity(line) * line.lastCost, 0)
        return (
          <section key={group.supplierId ?? 'none'} aria-label={group.supplierName ?? t('No supplier')}>
            <h2>{group.supplierName ?? t('No supplier')}{group.supplierPhone ? ` · ${group.supplierPhone}` : ''}</h2>
            <div className="list">
              {group.lines.map((line) => (
                <div key={line.productId} className={`row plain${skipped[line.productId] ? ' off' : ''}`}>
                  <label className="check" aria-label={t('Order {name}', { name: line.name })}><input type="checkbox" checked={!skipped[line.productId]} onChange={(e) => setSkipped((now) => ({ ...now, [line.productId]: !e.target.checked }))} /></label>
                  <span className="grow">
                    <strong>{line.name}</strong>
                    <small><b>{t('Why')}:</b> {whyText(t, line)}</small>
                    {line.flaggedAt && may && <button type="button" className="chip" disabled={busy} onClick={() => refilled(line)}>{t('Shelf refilled')}</button>}
                  </span>
                  <input type="number" inputMode="decimal" style={{ width: '5em' }} aria-label={t('Quantity of {name}', { name: line.name })} value={typed[line.productId] ?? String(line.suggestedQty)} onChange={(e) => setTyped((now) => ({ ...now, [line.productId]: e.target.value }))} onFocus={(e) => e.target.select()} />
                  <small>{line.unit}</small>
                </div>
              ))}
            </div>
            <p className="hint">{t('{count} products · about {amount} at purchase price', { count: lines.length, amount: rupees(Math.round(estimate * 100) / 100) })}</p>
            <div className="pair">
              <button type="button" disabled={busy || lines.length === 0} onClick={() => share(group)}>{t('Share the order')}</button>
              <button type="button" disabled={busy || lines.length === 0} onClick={() => copy(group)}>{t('Copy the order')}</button>
            </div>
          </section>
        )
      })}
    </Screen>
  )
}

/** Festival and busy seasons: days in which the shop expects to sell more (or less). */
function Seasons({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const may = can(user, 'stock')
  const [editing, setEditing] = useState<FestivalSeason | 'new' | null>(null)
  const list = useLoad(() => listSeasons(shop.ctx), [shop, editing])
  const now = today()

  return (
    <Screen title={t('Festival seasons')} onBack={onBack} action={may ? <button type="button" className="chip" onClick={() => setEditing('new')}>{t('Add')}</button> : undefined}>
      <p className="hint">{t('Tell the app when you expect to sell more, like Onam or Christmas. The reorder list then suggests more for those days.')}</p>
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((season) => (
          <button key={season.id} type="button" className={`row${season.endDate < now ? ' off' : ''}`} disabled={!may} onClick={() => setEditing(season)}>
            <span><strong>{season.name}</strong><small>{dayText(season.startDate)} – {dayText(season.endDate)} · {season.categoryName ?? t('Every product')}</small></span>
            <span>{season.extraPercent > 0 ? '+' : ''}{season.extraPercent}%</span>
          </button>
        ))}
        {list.value && list.value.length === 0 && <p className="hint center">{t('No seasons yet.')}</p>}
      </div>
      {editing && <SeasonSheet session={session} season={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Screen>
  )
}

function SeasonSheet({ session, season, onClose }: { session: Session; season: FestivalSeason | null; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [name, setName] = useState(season?.name ?? '')
  const [startDate, setStartDate] = useState(season?.startDate ?? '')
  const [endDate, setEndDate] = useState(season?.endDate ?? '')
  const [less, setLess] = useState((season?.extraPercent ?? 1) < 0)
  const [percent, setPercent] = useState(season ? String(Math.abs(season.extraPercent)) : '')
  const [categoryId, setCategoryId] = useState(season?.categoryId ?? '')
  const categories = useLoad(() => listCategories(shop.ctx), [shop])
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveSeason(shop.ctx, actor, season?.id ?? null, { name, startDate, endDate, extraPercent: (less ? -1 : 1) * toNumber(percent), categoryId: categoryId || null })
      onClose()
    })
  }

  function remove() {
    if (!season || !window.confirm(t('Delete this season?'))) return
    void run(async () => {
      await deleteSeason(shop.ctx, actor, season.id)
      onClose()
    })
  }

  return (
    <Sheet title={season ? t('Season') : t('New season')} onClose={onClose}>
      <form onSubmit={submit}>
        <label>{t('Name of the season')}<input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Onam')} /></label>
        <div className="pair">
          <label>{t('First day')}<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
          <label>{t('Last day')}<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
        </div>
        <div className="choice" role="group">
          <button type="button" className={less ? '' : 'on'} aria-pressed={!less} onClick={() => setLess(false)}>{t('Sells more')}</button>
          <button type="button" className={less ? 'on' : ''} aria-pressed={less} onClick={() => setLess(true)}>{t('Sells less')}</button>
        </div>
        <NumberInput label={t('By how much (%)')} value={percent} onChange={setPercent} step="1" />
        <label>{t('For')}
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{t('Every product')}</option>
            {(categories.value ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{t('Save')}</button>
        {season && <button type="button" className="danger" disabled={busy} onClick={remove}>{t('Delete this season')}</button>}
      </form>
    </Sheet>
  )
}
