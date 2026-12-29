import { useState, type FormEvent } from 'react'
import { cancelEstimate, getEstimate, getSettings, listEstimates, localDay, type Estimate, type EstimateView } from '@shop/data'
import { useLang } from '../lang'
import { Problem, qty, rupees, Screen, Sheet, useAction, useLoad } from '../ui'
import { orderDay } from './Alterations'
import type { Session } from './Main'

type Translate = (text: string, vars?: Record<string, string | number | null | undefined>) => string

export interface EstimateLine { name: string; unit: string | null; unitPrice: number; quantity: number; discount: number; amount: number }

const num = (value: unknown): number => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

/** The lines of an estimate for showing. The bill screen wrote them; anything missing shows as empty or 0. */
export function estimateLines(payload: unknown): EstimateLine[] {
  const lines = (payload as { lines?: unknown } | null)?.lines
  if (!Array.isArray(lines)) return []
  return (lines as Array<Record<string, unknown> | null>).map((line) => {
    const unitPrice = num(line?.unitPrice)
    const quantity = num(line?.quantity)
    const discount = num(line?.discount)
    return { name: String(line?.name ?? ''), unit: typeof line?.unit === 'string' ? line.unit : null, unitPrice, quantity, discount, amount: Math.round((unitPrice * quantity - discount) * 100) / 100 }
  })
}
const billDiscount = (payload: unknown): number => Math.max(0, num((payload as { discount?: unknown } | null)?.discount))

/** The estimate as a message for the customer. */
export function estimateAsText(t: Translate, estimate: Estimate, shopName: string): string {
  const out = [shopName, t('Estimate {number}', { number: estimate.number }), t('Date: {date}', { date: orderDay(localDay(new Date(estimate.createdAt)), true) })]
  if (estimate.validUntil) out.push(t('Valid until: {date}', { date: orderDay(estimate.validUntil, true) }))
  if (estimate.customerName) out.push(t('For: {name}', { name: estimate.customerName }))
  out.push('')
  estimateLines(estimate.payload).forEach((line, index) => {
    out.push(`${index + 1}. ${line.name} — ${qty(line.quantity)}${line.unit ? ` ${line.unit}` : ''} × ${rupees(line.unitPrice)} = ${rupees(line.amount)}`)
  })
  const discount = billDiscount(estimate.payload)
  if (discount > 0) out.push(t('Discount: {amount}', { amount: rupees(discount) }))
  out.push(t('Total: {amount}', { amount: rupees(estimate.total, true) }))
  if (estimate.note) out.push(estimate.note)
  out.push('', t('This is an estimate, not a bill.'))
  return out.filter((line, index) => line !== '' || index > 0).join('\n')
}

const VIEWS: Array<{ id: EstimateView; label: string }> = [{ id: 'open', label: 'Not billed' }, { id: 'billed', label: 'Billed' }, { id: 'all', label: 'All' }]

function ValidBadge({ estimate }: { estimate: Estimate }) {
  const { t } = useLang()
  if (estimate.status === 'cancelled') return <span className="badge">{t('Cancelled')}</span>
  if (estimate.status === 'billed') return <span className="badge good">{t('Billed')}</span>
  if (estimate.expired) return <span className="badge bad">{t('Expired · {date}', { date: orderDay(estimate.validUntil) })}</span>
  if (estimate.validUntil) return <span className="badge">{t('till {date}', { date: orderDay(estimate.validUntil) })}</span>
  return null
}

/** Estimates (quotations): saved from the Bill screen, shown, shared and made into bills here. */
export function Estimates({ session, onBack, onUse }: { session: Session; onBack: () => void; onUse: (estimate: Estimate) => void }) {
  const { t } = useLang()
  const { shop } = session
  const [view, setView] = useState<EstimateView>('open')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const list = useLoad(() => listEstimates(shop.ctx, { view, search, limit: 200 }), [shop, view, search, open])

  if (open) return <EstimatePage session={session} id={open} onClose={() => setOpen(null)} onUse={onUse} />

  const empty = list.value && list.value.length === 0
  return (
    <Screen title={t('Estimates')} onBack={onBack}>
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name, phone or estimate number')} aria-label={t('Find an estimate')} />
      </div>
      <div className="chips" role="group" aria-label={t('Which estimates')}>
        {VIEWS.map((choice) => <button key={choice.id} type="button" className={view === choice.id ? 'on' : ''} aria-pressed={view === choice.id} onClick={() => setView(choice.id)}>{t(choice.label)}</button>)}
      </div>
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((estimate) => (
          <button key={estimate.id} type="button" className="row" onClick={() => setOpen(estimate.id)}>
            <span className="grow-text"><strong>{estimate.number}{estimate.customerName ? ` · ${estimate.customerName}` : ''}</strong><small>{t('{count} items', { count: estimate.itemCount })} · {orderDay(localDay(new Date(estimate.createdAt)))}</small></span>
            <span className="right"><span>{rupees(estimate.total)}</span><ValidBadge estimate={estimate} /></span>
          </button>
        ))}
      </div>
      {empty && (
        <div className="empty">
          <i aria-hidden="true">📝</i>
          <p>{search ? t('Nothing found.') : t('No estimates here.')}</p>
          {!search && <p className="hint">{t('To make an estimate, add the items on the Bill screen and choose "Save as estimate".')}</p>}
        </div>
      )}
    </Screen>
  )
}

function EstimatePage({ session, id, onClose, onUse }: { session: Session; id: string; onClose: () => void; onUse: (estimate: Estimate) => void }) {
  const { t } = useLang()
  const { shop } = session
  const [cancelling, setCancelling] = useState(false)
  const data = useLoad(async () => ({ estimate: await getEstimate(shop.ctx, id), settings: await getSettings(shop.ctx) }), [shop, id, cancelling])
  const estimate = data.value?.estimate

  if (!estimate) return <Screen title={t('Estimate')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : t('This estimate no longer exists.')}</p></Screen>

  const lines = estimateLines(estimate.payload)
  const discount = billDiscount(estimate.payload)
  const share = () => void shop.platform.files.shareText(t('Estimate {number}', { number: estimate.number }), estimateAsText(t, estimate, data.value?.settings.storeName ?? '')).catch(() => undefined)

  return (
    <Screen title={estimate.number} onBack={onClose}>
      <div className={`tile across ${estimate.expired ? 'bad' : estimate.status === 'billed' ? 'good' : ''}`}>
        <span>{estimate.customerName ?? t('No customer')}</span>
        <strong>{rupees(estimate.total, true)}</strong>
        <small>{[estimate.customerPhone, orderDay(localDay(new Date(estimate.createdAt)), true), estimate.userName].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="order-head"><span className="hint">{t('This is an estimate, not a bill.')}</span><ValidBadge estimate={estimate} /></div>
      {estimate.expired && <p className="warn">{t('The last day of this estimate has passed. Check the prices before making the bill.')}</p>}
      <div className="list">
        {lines.map((line, index) => (
          <div key={index} className="row plain">
            <span><strong>{line.name}</strong><small>{qty(line.quantity)}{line.unit ? ` ${line.unit}` : ''} × {rupees(line.unitPrice)}{line.discount > 0 ? ` · ${t('less {amount}', { amount: rupees(line.discount) })}` : ''}</small></span>
            <span className="right">{rupees(line.amount, true)}</span>
          </div>
        ))}
        {lines.length === 0 && <p className="hint">{t('The items of this estimate cannot be shown.')}</p>}
      </div>
      <dl className="sums">
        {discount > 0 && <><dt>{t('Discount')}</dt><dd>−{rupees(discount, true)}</dd></>}
        <dt>{t('Total')}</dt><dd><strong>{rupees(estimate.total, true)}</strong></dd>
        {estimate.status === 'cancelled' && estimate.cancelReason && <><dt>{t('Cancelled')}</dt><dd>{estimate.cancelReason}</dd></>}
      </dl>
      {estimate.note && <p className="hint">{estimate.note}</p>}
      {estimate.status === 'open' && <button type="button" className="primary" onClick={() => onUse(estimate)}>{t('Make the bill')}</button>}
      <div className="acts">
        <button type="button" onClick={share}>{t('Share the estimate')}</button>
        {estimate.status === 'open' && <button type="button" className="danger" onClick={() => setCancelling(true)}>{t('Cancel the estimate')}</button>}
      </div>
      {cancelling && <CancelSheet session={session} estimate={estimate} onClose={() => setCancelling(false)} />}
    </Screen>
  )
}

function CancelSheet({ session, estimate, onClose }: { session: Session; estimate: Estimate; onClose: () => void }) {
  const { t } = useLang()
  const [reason, setReason] = useState('')
  const { busy, error, run } = useAction()
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => { await cancelEstimate(session.shop.ctx, session.actor, estimate.id, reason); onClose() })
  }
  return (
    <Sheet title={t('Cancel the estimate')} onClose={onClose}>
      <p>{estimate.number} · {rupees(estimate.total, true)}</p>
      <form onSubmit={submit}>
        <label>{t('Reason (optional)')}<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <Problem text={error} />
        <button className="danger" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Yes, cancel it')}</button>
      </form>
    </Sheet>
  )
}
