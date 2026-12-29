import { useState, type FormEvent } from 'react'
import { getVoucher, issueVouchers, listVouchers, voidVoucher, voucherHistory, ShopError, type Customer, type Voucher, type VoucherPaidMethod } from '@shop/data'
import { isSeniorUser } from '../../can'
import { printVoucher } from '../../flows/print'
import { useLang } from '../../lang'
import { NumberInput, Problem, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { CustomerSheet } from '../Sale'
import { shortDay } from './words'

const STATUS: Record<Voucher['status'], string> = { active: 'Active', used: 'Used up', expired: 'Expired', void: 'Cancelled' }
const PAID: Record<VoucherPaidMethod, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', free: 'Free' }
const HISTORY: Record<string, string> = { issue: 'Issued', use: 'Used on a bill', put_back: 'Put back: bill cancelled' }

/** Gift vouchers: issue, look one up, print, cancel. */
export function Vouchers({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [search, setSearch] = useState('')
  const [issuing, setIssuing] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [made, setMade] = useState<Voucher[]>([])
  const list = useLoad(() => listVouchers(shop.ctx, 500), [shop, issuing, open])
  const wanted = search.replace(/[^a-z0-9]/gi, '').toUpperCase()
  const shown = (list.value ?? []).filter((voucher) => !wanted || voucher.code.replace(/-/g, '').includes(wanted) || (voucher.customerName ?? '').toUpperCase().includes(search.trim().toUpperCase()))

  if (issuing) return <IssueVouchers session={session} onClose={(vouchers) => { setMade(vouchers); setIssuing(false) }} />

  return (
    <Screen title={t('Gift vouchers')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setIssuing(true)}>{t('Issue')}</button>}>
      {made.length > 0 && <MadeNote session={session} vouchers={made} onDone={() => setMade([])} />}
      <div className="find"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Code or customer')} aria-label={t('Find a voucher')} autoCapitalize="characters" autoCorrect="off" /></div>
      <Problem text={list.error} />
      <div className="list">
        {shown.map((voucher) => (
          <button key={voucher.id} type="button" className={`row${voucher.status === 'active' ? '' : ' off'}`} onClick={() => setOpen(voucher.id)}>
            <span>
              <strong>{voucher.code}</strong>
              <small>{[voucher.customerName, voucher.expiresOn ? t('till {day}', { day: shortDay(voucher.expiresOn) }) : '', t(STATUS[voucher.status])].filter(Boolean).join(' · ')}</small>
            </span>
            <span className="right"><strong>{rupees(voucher.balance)}</strong>{voucher.balance !== voucher.amount && <small>{t('of {amount}', { amount: rupees(voucher.amount) })}</small>}</span>
          </button>
        ))}
        {list.value && shown.length === 0 && <p className="hint center">{list.value.length === 0 ? t('No vouchers yet.') : t('Nothing found.')}</p>}
      </div>
      {open && <VoucherSheet session={session} id={open} onClose={() => setOpen(null)} />}
    </Screen>
  )
}

/** After issuing: the new codes, with a way to print them all. */
function MadeNote({ session, vouchers, onDone }: { session: Session; vouchers: Voucher[]; onDone: () => void }) {
  const { t } = useLang()
  const { busy, error, run } = useAction()
  return (
    <div className="tile" role="status">
      <strong>{t('{count} vouchers of {amount} issued', { count: vouchers.length, amount: rupees(vouchers[0].amount) })}</strong>
      <small>{vouchers.map((voucher) => voucher.code).join(', ')}</small>
      <Problem text={error} />
      <div className="pair">
        <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => { for (const voucher of vouchers) await printVoucher(session.shop, voucher) })}>{busy ? t('Printing…') : t('Print them')}</button>
        <button type="button" onClick={onDone}>{t('OK')}</button>
      </div>
    </div>
  )
}

function IssueVouchers({ session, onClose }: { session: Session; onClose: (made: Voucher[]) => void }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [amount, setAmount] = useState('')
  const [count, setCount] = useState('1')
  const [paid, setPaid] = useState<VoucherPaidMethod>('cash')
  const [expiresOn, setExpiresOn] = useState('')
  const [note, setNote] = useState('')
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [choosing, setChoosing] = useState(false)
  const { busy, error, run } = useAction()
  // Giving a voucher away is for a Manager or the owner.
  const methods: VoucherPaidMethod[] = isSeniorUser(user) ? ['cash', 'upi', 'card', 'free'] : ['cash', 'upi', 'card']
  const total = Math.round(toNumber(amount) * Math.max(Math.floor(toNumber(count)) || 0, 0) * 100) / 100

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      onClose(await issueVouchers(shop.ctx, actor, { amount: toNumber(amount), count: toNumber(count), paidMethod: paid, expiresOn: expiresOn || null, customerId: customer?.id ?? null, note }))
    })
  }

  return (
    <Screen title={t('Issue vouchers')} onBack={() => onClose([])}>
      <form onSubmit={submit}>
        <div className="pair">
          <NumberInput label={t('Value of each (₹)')} value={amount} onChange={setAmount} autoFocus />
          <NumberInput label={t('How many')} value={count} onChange={setCount} min={1} step="1" />
        </div>
        <div className="choice" role="group" aria-label={t('Paid by')}>
          {methods.map((m) => <button key={m} type="button" className={paid === m ? 'on' : ''} aria-pressed={paid === m} onClick={() => setPaid(m)}>{t(PAID[m])}</button>)}
        </div>
        {total > 0 && <p className="hint">{paid === 'free' ? t('Given free: no money is taken.') : t('Take {amount} by {method}. It is counted in today’s register.', { amount: rupees(total, true), method: t(PAID[paid]) })}</p>}
        <label>{t('Valid till (empty: no last day)')}<input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} /></label>
        <button type="button" onClick={() => setChoosing(true)}>{customer ? t('For {name}', { name: customer.name }) : t('For a customer (optional)')}</button>
        <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={100} /></label>
        <Problem text={error} />
        <button className="primary big" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Issue vouchers')}</button>
      </form>
      {choosing && <CustomerSheet session={session} chosen={customer?.id ?? null} onClose={() => setChoosing(false)} onChoose={(chosen) => { setCustomer(chosen); setChoosing(false) }} />}
    </Screen>
  )
}

function VoucherSheet({ session, id, onClose }: { session: Session; id: string; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [turn, setTurn] = useState(0)
  const [voiding, setVoiding] = useState(false)
  const [reason, setReason] = useState('')
  const [approver, setApprover] = useState<{ username: string; password: string } | null>(null)
  const [printed, setPrinted] = useState(false)
  const data = useLoad(async () => ({ voucher: await getVoucher(shop.ctx, id), history: await voucherHistory(shop.ctx, id) }), [shop, id, turn])
  const { busy, error, run } = useAction()
  const voucher = data.value?.voucher

  function cancel(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      try {
        const by = approver ? await shop.users.approve(approver.username, approver.password, 'voucher') : null
        await voidVoucher(shop.ctx, actor, id, reason, by?.id)
        setVoiding(false)
        setApprover(null)
        setTurn((n) => n + 1)
      } catch (problem) {
        // Only a Manager may cancel a voucher: ask for one, then try again with their approval.
        if (problem instanceof ShopError && /Manager/.test(problem.template) && !approver) return setApprover({ username: '', password: '' })
        throw problem
      }
    })
  }

  return (
    <Sheet title={voucher?.code ?? t('Gift voucher')} onClose={onClose}>
      <Problem text={data.error} />
      {voucher && (
        <>
          <p className="pay-total">{rupees(voucher.balance, true)}</p>
          <p className="hint center">{t(STATUS[voucher.status])}{voucher.balance !== voucher.amount ? ` · ${t('of {amount}', { amount: rupees(voucher.amount) })}` : ''}</p>
          <dl className="sums">
            <div className="sum-row"><dt>{t('Paid by')}</dt><dd>{t(PAID[voucher.paidMethod])}</dd></div>
            <div className="sum-row"><dt>{t('Valid till')}</dt><dd>{voucher.expiresOn ? shortDay(voucher.expiresOn) : t('No last day')}</dd></div>
            {voucher.customerName && <div className="sum-row"><dt>{t('Customer')}</dt><dd>{voucher.customerName}</dd></div>}
            {voucher.note && <div className="sum-row"><dt>{t('Note')}</dt><dd>{voucher.note}</dd></div>}
            {voucher.voidReason && <div className="sum-row"><dt>{t('Why it was cancelled')}</dt><dd>{voucher.voidReason}</dd></div>}
            <div className="sum-row"><dt>{t('Issued by')}</dt><dd>{voucher.issuedBy ?? ''} · {shortTime(voucher.issuedAt)}</dd></div>
          </dl>
          <div className="list">
            {(data.value?.history ?? []).map((row) => (
              <div key={row.id} className="row plain"><span><strong>{t(HISTORY[row.kind] ?? row.kind)}</strong><small>{[row.billNumber, shortTime(row.at)].filter(Boolean).join(' · ')}</small></span><span className={row.amount < 0 ? 'owes' : 'paid'}>{row.amount < 0 ? '−' : '+'}{rupees(Math.abs(row.amount), true)}</span></div>
            ))}
          </div>
          <Problem text={error} />
          {printed && <p className="hint" role="status">{t('The voucher is printed.')}</p>}
          {voiding ? (
            <form onSubmit={cancel}>
              <p className="warn">{t('What is left on the voucher can no longer be used. Money taken for it is not handed back by this: give it back from the drawer as "Cash out" if you must.')}</p>
              <label>{t('Reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={100} required autoFocus /></label>
              {approver && (
                <>
                  <p className="hint">{t('A Manager must approve')}</p>
                  <label>{t('Manager’s username')}<input value={approver.username} onChange={(e) => setApprover({ ...approver, username: e.target.value })} autoCapitalize="none" autoCorrect="off" required /></label>
                  <label>{t('Manager’s password')}<input type="password" value={approver.password} onChange={(e) => setApprover({ ...approver, password: e.target.value })} required /></label>
                </>
              )}
              <button className="danger" type="submit" disabled={busy}>{t('Cancel voucher')}</button>
            </form>
          ) : (
            <>
              {voucher.status === 'active' && <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => { setPrinted(false); await printVoucher(shop, voucher); setPrinted(true) })}>{busy ? t('Printing…') : t('Print the voucher')}</button>}
              {voucher.status !== 'void' && <button type="button" className="danger" onClick={() => setVoiding(true)}>{t('Cancel voucher')}</button>}
            </>
          )}
        </>
      )}
    </Sheet>
  )
}
