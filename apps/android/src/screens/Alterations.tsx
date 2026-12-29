import { useState, type FormEvent } from 'react'
import {
  alterationCounts, cancelAlteration, COMMON_MEASURES, createAlteration, getAlteration, getSettings, listAlterations, listCustomers, localDay, setAlterationStatus, updateAlteration,
  type Alteration, type AlterationView,
} from '@shop/data'
import { useLang } from '../lang'
import { Group, NumberInput, Problem, rupees, Screen, Sheet, toNumber, useAction, useLoad } from '../ui'
import type { Session } from './Main'

type Translate = (text: string, vars?: Record<string, string | number | null | undefined>) => string

/** 2026-12-31 as 31 Dec (the year only when asked). */
export function orderDay(day: string | null | undefined, year = false): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day ?? ''))
  if (!match) return ''
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' as const } : {}) })
}

const VIEWS: Array<{ id: AlterationView; label: string }> = [
  { id: 'open', label: 'In work' }, { id: 'due', label: 'Due now' }, { id: 'ready', label: 'Ready' }, { id: 'delivered', label: 'Delivered' }, { id: 'all', label: 'All' },
]

/** The slip given to the customer when the garment is taken in. */
export function alterationSlip(t: Translate, order: Alteration, shopName: string): string {
  const lines = [shopName, t('Alteration order {number}', { number: order.number }), [order.customerName, order.customerPhone].filter(Boolean).join(' · '), t('To do: {work}', { work: order.work })]
  if (order.measurements.length > 0) lines.push(t('Measurements: {list}', { list: order.measurements.map((m) => `${m.name} ${m.value}`).join(', ') }))
  if (order.charge > 0) lines.push(t('Charge: {amount}', { amount: rupees(order.charge) }))
  if (order.advanceNoted > 0) lines.push(t('Advance noted: {amount}', { amount: rupees(order.advanceNoted) }))
  lines.push(t('Promised for: {date}', { date: orderDay(order.promisedDay, true) }))
  return lines.filter(Boolean).join('\n')
}

/** The short message that the order can be collected. */
export function alterationReadyMessage(t: Translate, order: Alteration, shopName: string): string {
  const vars = { name: order.customerName, number: order.number, shop: shopName, amount: rupees(order.charge) }
  return order.charge > 0 && !order.billed
    ? t('{name}, your order {number} at {shop} is ready. Please collect it. Charge: {amount}. Thank you.', vars)
    : t('{name}, your order {number} at {shop} is ready. Please collect it. Thank you.', vars)
}

function StatusBadge({ order }: { order: Alteration }) {
  const { t } = useLang()
  if (order.status === 'cancelled') return <span className="badge">{t('Cancelled')}</span>
  if (order.status === 'delivered') return <span className={`badge ${order.billed ? 'good' : 'info'}`}>{order.billed ? t('Billed') : t('Delivered')}</span>
  if (order.status === 'ready') return <span className="badge good">{t('Ready')}</span>
  if (order.late) return <span className="badge bad">{t('Late · {date}', { date: orderDay(order.promisedDay) })}</span>
  if (order.dueToday) return <span className="badge warn-b">{t('Today')}</span>
  return <span className="badge">{orderDay(order.promisedDay)}</span>
}

/** Alteration and stitching orders: what is due, what is ready, what was handed over. */
export function Alterations({ session, onBack, onBill }: { session: Session; onBack: () => void; onBill?: (order: Alteration) => void }) {
  const { t } = useLang()
  const { shop } = session
  const [view, setView] = useState<AlterationView>('open')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const counts = useLoad(() => alterationCounts(shop.ctx), [shop, open])
  const list = useLoad(() => listAlterations(shop.ctx, { view, search, limit: 200 }), [shop, view, search, open])

  if (open === 'new') return <AlterationEdit session={session} order={null} onClose={() => setOpen(null)} onSaved={(order) => setOpen(order.id)} />
  if (open) return <AlterationPage session={session} id={open} onClose={() => setOpen(null)} onBill={onBill} />

  const empty = list.value && list.value.length === 0
  return (
    <Screen title={t('Alteration orders')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setOpen('new')}>{t('New order')}</button>}>
      {counts.value && (
        <section className="tiles order-tiles">
          <button type="button" className={`tile${counts.value.dueToday > 0 ? ' warn-tile' : ''}`} onClick={() => setView('due')}><span>{t('Due today')}</span><strong>{counts.value.dueToday}</strong></button>
          <button type="button" className={`tile${counts.value.late > 0 ? ' bad' : ''}`} onClick={() => setView('due')}><span>{t('Late')}</span><strong>{counts.value.late}</strong></button>
          <button type="button" className={`tile${counts.value.ready > 0 ? ' good' : ''}`} onClick={() => setView('ready')}><span>{t('Ready')}</span><strong>{counts.value.ready}</strong></button>
          <button type="button" className="tile" onClick={() => setView('open')}><span>{t('In work')}</span><strong>{counts.value.open}</strong></button>
        </section>
      )}
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name, phone or order number')} aria-label={t('Find an order')} />
      </div>
      <div className="chips" role="group" aria-label={t('Which orders')}>
        {VIEWS.map((choice) => <button key={choice.id} type="button" className={view === choice.id ? 'on' : ''} aria-pressed={view === choice.id} onClick={() => setView(choice.id)}>{t(choice.label)}</button>)}
      </div>
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((order) => (
          <button key={order.id} type="button" className="row" onClick={() => setOpen(order.id)}>
            <span className="grow-text"><strong>{order.number} · {order.customerName}</strong><small>{order.work}</small>{order.status === 'ready' && <small>{t('Promised for: {date}', { date: orderDay(order.promisedDay) })}</small>}</span>
            <StatusBadge order={order} />
          </button>
        ))}
      </div>
      {empty && (
        <div className="empty">
          <i aria-hidden="true">🧵</i>
          <p>{search ? t('Nothing found.') : view === 'due' ? t('Nothing is due today.') : t('No orders here.')}</p>
          {!search && <button type="button" className="primary" onClick={() => setOpen('new')}>{t('Take a new order')}</button>}
        </div>
      )}
    </Screen>
  )
}

function AlterationPage({ session, id, onClose, onBill }: { session: Session; id: string; onClose: () => void; onBill?: (order: Alteration) => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [editing, setEditing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [turn, setTurn] = useState(0)
  const { busy, error, run } = useAction()
  const data = useLoad(async () => ({ order: await getAlteration(shop.ctx, id), settings: await getSettings(shop.ctx) }), [shop, id, editing, cancelling, turn])
  const order = data.value?.order
  const shopName = data.value?.settings.storeName ?? ''

  if (!order) return <Screen title={t('Order')} onBack={onClose}><Problem text={data.error} /><p className="hint">{data.loading ? t('Please wait…') : t('This order no longer exists.')}</p></Screen>
  if (editing) return <AlterationEdit session={session} order={order} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />

  const step = (status: 'ready' | 'delivered') => void run(async () => { await setAlterationStatus(shop.ctx, actor, order.id, status); setTurn((n) => n + 1) })
  const share = (title: string, text: string) => void shop.platform.files.shareText(title, text).catch(() => undefined)
  const withShop = order.status === 'open' || order.status === 'ready'

  return (
    <Screen title={order.number} onBack={onClose} action={withShop ? <button type="button" className="chip" onClick={() => setEditing(true)}>{t('Change')}</button> : undefined}>
      <div className={`tile across ${order.status === 'ready' ? 'good' : order.late ? 'bad' : order.dueToday ? 'warn-tile' : ''}`}>
        <span>{order.customerName}</span>
        <strong>{order.charge > 0 ? rupees(order.charge) : '—'}</strong>
        <small>{[order.customerPhone, t('Promised for: {date}', { date: orderDay(order.promisedDay, true) })].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="card">
        <div className="order-head"><strong>{t('To do')}</strong><StatusBadge order={order} /></div>
        <p className="order-work">{order.work}</p>
        {order.note && <p className="hint">{order.note}</p>}
      </div>
      {order.measurements.length > 0 && (
        <section>
          <h2>{t('Measurements')}</h2>
          <dl className="sums">{order.measurements.map((m, index) => <div key={index} className="sum-row"><dt>{m.name}</dt><dd>{m.value}</dd></div>)}</dl>
        </section>
      )}
      <dl className="sums">
        <dt>{t('Charge')}</dt><dd>{rupees(order.charge, true)}</dd>
        {order.advanceNoted > 0 && <><dt>{t('Advance noted')}</dt><dd>{rupees(order.advanceNoted, true)}</dd></>}
        {order.readyAt && <><dt>{t('Ready')}</dt><dd>{orderDay(localDay(new Date(order.readyAt)))}{order.readyBy ? ` · ${order.readyBy}` : ''}</dd></>}
        {order.deliveredAt && <><dt>{t('Delivered')}</dt><dd>{orderDay(localDay(new Date(order.deliveredAt)))}{order.deliveredBy ? ` · ${order.deliveredBy}` : ''}</dd></>}
        {order.status === 'cancelled' && <><dt>{t('Cancelled')}</dt><dd>{order.cancelReason}</dd></>}
      </dl>
      <p className="hint">{t('The charge is only a figure here. The money is taken when the bill is made.')}</p>
      <Problem text={error} />
      {order.status === 'open' && <button type="button" className="primary" disabled={busy} onClick={() => step('ready')}>{t('Mark ready')}</button>}
      {order.status === 'ready' && <button type="button" className="primary" disabled={busy} onClick={() => step('delivered')}>{t('Mark delivered')}</button>}
      {order.status === 'delivered' && !order.billed && onBill && <button type="button" className="primary" onClick={() => onBill(order)}>{t('Make the bill')}</button>}
      {order.status === 'delivered' && !order.billed && <p className="warn">{t('Not billed yet.')}</p>}
      {order.status === 'delivered' && order.billed && <p className="paid">{t('The charge is on a bill.')}</p>}
      <div className="acts">
        {order.status === 'ready' && <button type="button" onClick={() => share(t('Order ready'), alterationReadyMessage(t, order, shopName))}>{t('Tell the customer it is ready')}</button>}
        <button type="button" onClick={() => share(order.number, alterationSlip(t, order, shopName))}>{t('Share the slip')}</button>
        {withShop && !order.billed && <button type="button" className="danger" disabled={busy} onClick={() => setCancelling(true)}>{t('Cancel the order')}</button>}
      </div>
      {cancelling && <CancelSheet session={session} order={order} onClose={() => setCancelling(false)} />}
    </Screen>
  )
}

function CancelSheet({ session, order, onClose }: { session: Session; order: Alteration; onClose: () => void }) {
  const { t } = useLang()
  const [reason, setReason] = useState('')
  const { busy, error, run } = useAction()
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => { await cancelAlteration(session.shop.ctx, session.actor, order.id, reason); onClose() })
  }
  return (
    <Sheet title={t('Cancel the order')} onClose={onClose}>
      <p>{order.number} · {order.customerName}</p>
      <form onSubmit={submit}>
        <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus /></label>
        {order.advanceNoted > 0 && <p className="warn">{t('An advance of {amount} is noted. Cancelling does not give it back: pay it back where it was taken.', { amount: rupees(order.advanceNoted) })}</p>}
        <Problem text={error} />
        <button className="danger" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Yes, cancel it')}</button>
      </form>
    </Sheet>
  )
}

interface MeasureRow { key: number; name: string; value: string; custom: boolean }
let measureKey = 0

function AlterationEdit({ session, order, onClose, onSaved }: { session: Session; order: Alteration | null; onClose: () => void; onSaved: (order: Alteration) => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const common = COMMON_MEASURES.map((name) => t(name))
  const [customerId, setCustomerId] = useState<string | null>(order?.customerId ?? null)
  const [name, setName] = useState(order?.customerName ?? '')
  const [phone, setPhone] = useState(order?.customerPhone ?? '')
  const [work, setWork] = useState(order?.work ?? '')
  const [measures, setMeasures] = useState<MeasureRow[]>(() => (order?.measurements ?? []).map((m) => ({ key: (measureKey += 1), name: m.name, value: m.value, custom: !common.includes(m.name) })))
  const [charge, setCharge] = useState(order?.charge ? String(order.charge) : '')
  const [advance, setAdvance] = useState(order?.advanceNoted ? String(order.advanceNoted) : '')
  const [promised, setPromised] = useState(() => {
    if (order) return order.promisedDay
    // Three days is the usual promise; the shopkeeper changes it when it is not.
    const now = shop.ctx.now()
    return localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3, 12))
  })
  const [note, setNote] = useState(order?.note ?? '')
  const [picking, setPicking] = useState(false)
  const { busy, error, run } = useAction()

  function toggleMeasure(label: string) {
    setMeasures((now) => (now.some((m) => m.name === label && !m.custom) ? now.filter((m) => !(m.name === label && !m.custom)) : [...now, { key: (measureKey += 1), name: label, value: '', custom: false }]))
  }
  const setMeasure = (key: number, change: Partial<MeasureRow>) => setMeasures((now) => now.map((m) => (m.key === key ? { ...m, ...change } : m)))

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const input = { customerId, customerName: name, customerPhone: phone, work, measurements: measures.map((m) => ({ name: m.name, value: m.value })), charge: toNumber(charge), advanceNoted: toNumber(advance), promisedDay: promised, note }
      onSaved(order ? await updateAlteration(shop.ctx, actor, order.id, input) : await createAlteration(shop.ctx, actor, input))
    })
  }

  return (
    <Screen title={order ? t('Change the order') : t('New order')} onBack={onClose}>
      <form onSubmit={submit}>
        <Group title={t('Who it is for')}>
          <button type="button" className="dashed" onClick={() => setPicking(true)}>{customerId ? t('Choose another customer') : t('Choose a customer')}</button>
          <label>{t('Customer name')}<input value={name} onChange={(e) => { setName(e.target.value); setCustomerId(null) }} required /></label>
          <label>{t('Phone')}<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
        </Group>
        <Group title={t('The work')}>
          <label>{t('What is to be done')}<textarea value={work} onChange={(e) => setWork(e.target.value)} rows={2} required /></label>
          <div className="chip-field" role="group" aria-label={t('Measurements')}>
            <span className="chip-label">{t('Measurements')}</span>
            <div className="chips wrap">
              {common.map((label) => { const on = measures.some((m) => m.name === label && !m.custom); return <button key={label} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => toggleMeasure(label)}>{label}</button> })}
              <button type="button" className="add" onClick={() => setMeasures((now) => [...now, { key: (measureKey += 1), name: '', value: '', custom: true }])}>{t('Other')}</button>
            </div>
            {measures.map((m) => (
              <div key={m.key} className="measure-row">
                {m.custom ? <input value={m.name} onChange={(e) => setMeasure(m.key, { name: e.target.value })} placeholder={t('Name')} aria-label={t('Name of the measurement')} /> : <span className="measure-name">{m.name}</span>}
                <input value={m.value} onChange={(e) => setMeasure(m.key, { value: e.target.value })} inputMode="decimal" placeholder="38" aria-label={m.custom ? t('Measurement') : m.name} />
                <button type="button" className="icon-btn" aria-label={t('Remove {name}', { name: m.name })} onClick={() => setMeasures((now) => now.filter((other) => other.key !== m.key))}>✕</button>
              </div>
            ))}
          </div>
        </Group>
        <Group title={t('Charge and advance')}>
          <NumberInput label={t('Charge (₹)')} value={charge} onChange={setCharge} placeholder="0" />
          <NumberInput label={t('Advance noted (₹)')} value={advance} onChange={setAdvance} placeholder="0" />
          <p className="hint">{t('Take the advance on a bill or in Customers › Money received so it reaches the cash register.')}</p>
        </Group>
        <Group title={t('When it is due')}>
          <label>{t('Promised for')}<input type="date" value={promised} onChange={(e) => setPromised(e.target.value)} required /></label>
          <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        </Group>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
      {picking && <CustomerPick session={session} onClose={() => setPicking(false)} onPick={(customer) => { setCustomerId(customer.id); setName(customer.name); setPhone(customer.phone ?? ''); setPicking(false) }} />}
    </Screen>
  )
}

function CustomerPick({ session, onClose, onPick }: { session: Session; onClose: () => void; onPick: (customer: { id: string; name: string; phone: string | null }) => void }) {
  const { t } = useLang()
  const [search, setSearch] = useState('')
  const list = useLoad(() => listCustomers(session.shop.ctx, { search, limit: 30 }), [session.shop, search])
  return (
    <Sheet title={t('Choose a customer')} onClose={onClose}>
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or phone')} aria-label={t('Find a customer')} autoFocus />
      <Problem text={list.error} />
      <div className="list">
        {(list.value ?? []).map((customer) => (
          <button key={customer.id} type="button" className="row" onClick={() => onPick(customer)}>
            <i className="face" aria-hidden="true">{customer.name.trim().charAt(0).toUpperCase()}</i>
            <span className="grow-text"><strong>{customer.name}</strong><small>{customer.phone}</small></span>
          </button>
        ))}
        {list.value && list.value.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
      </div>
    </Sheet>
  )
}
