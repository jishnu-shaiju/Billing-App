import { useState, type FormEvent } from 'react'
import { giveAdvanceToMany, listAdvances, listEmployees, recordAdvance, type Employee, type StaffPayMethod } from '@shop/data'
import { useLang } from '../../lang'
import { NumberInput, Problem, rupees, Screen, Sheet, shortTime, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { ADVANCE_NAMES, PAY_METHOD_NAMES } from './shared'

const METHODS: StaffPayMethod[] = ['cash', 'upi', 'bank']

/** Money given to staff ahead of their salary, and what each still owes. */
export function Advances({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const [sheet, setSheet] = useState<{ kind: 'give' } | { kind: 'person'; person: Employee } | null>(null)
  const people = useLoad(async () => (await listEmployees(shop.ctx, { includeFormer: true })).filter((person) => person.active || person.advanceDue > 0), [shop, sheet])
  const owed = (people.value ?? []).reduce((sum, person) => sum + Math.round(person.advanceDue * 100), 0) / 100
  const sorted = [...(people.value ?? [])].sort((a, b) => b.advanceDue - a.advanceDue || a.name.localeCompare(b.name))

  return (
    <Screen title={t('Advances')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setSheet({ kind: 'give' })}>{t('Give')}</button>}>
      <p className="tile"><span>{t('Staff owe in advances')}</span><strong>{rupees(owed, true)}</strong></p>
      <Problem text={people.error} />
      <div className="list">
        {sorted.map((person) => (
          <button key={person.id} type="button" className={`row ${person.active ? '' : 'off'}`} onClick={() => setSheet({ kind: 'person', person })}>
            <span><strong>{person.name}</strong>{!person.active && <small>{t('Left the shop')}</small>}</span>
            {person.advanceDue > 0 ? <span className="owes">{rupees(person.advanceDue, true)}</span> : <span className="hint">{t('Nothing owed')}</span>}
          </button>
        ))}
        {people.value && sorted.length === 0 && <p className="hint center">{t('Add people first, in Employees, People.')}</p>}
      </div>
      {sheet?.kind === 'give' && <GiveSheet session={session} people={(people.value ?? []).filter((person) => person.active)} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'person' && <PersonAdvances session={session} person={sheet.person} onClose={() => setSheet(null)} />}
    </Screen>
  )
}

function MethodChoice({ method, onChange }: { method: StaffPayMethod; onChange: (method: StaffPayMethod) => void }) {
  const { t } = useLang()
  return (
    <div className="choice" role="group" aria-label={t('How is it paid?')}>
      {METHODS.map((one) => <button key={one} type="button" className={method === one ? 'on' : ''} aria-pressed={method === one} onClick={() => onChange(one)}>{t(PAY_METHOD_NAMES[one])}</button>)}
    </div>
  )
}

function GiveSheet({ session, people, onClose }: { session: Session; people: Employee[]; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [chosen, setChosen] = useState<string[]>([])
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<StaffPayMethod>('cash')
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()
  const toggle = (id: string) => setChosen((now) => (now.includes(id) ? now.filter((one) => one !== id) : [...now, id]))
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await giveAdvanceToMany(shop.ctx, actor, { employeeIds: chosen, amount: toNumber(amount), method, note })
      onClose()
    })
  }
  return (
    <Sheet title={t('Give an advance')} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="hint">{t('Tick one person, or several for the same advance to each (a festival advance).')}</p>
        <div className="list">
          {people.map((person) => (
            <label key={person.id} className="check"><input type="checkbox" checked={chosen.includes(person.id)} onChange={() => toggle(person.id)} /><span>{person.name}{person.advanceDue > 0 ? ` · ${t('owes {amount}', { amount: rupees(person.advanceDue) })}` : ''}</span></label>
          ))}
        </div>
        <NumberInput label={t('Amount for each (₹)')} value={amount} onChange={setAmount} />
        <MethodChoice method={method} onChange={setMethod} />
        {method === 'cash' && <p className="hint">{t('Cash given from the drawer: also enter it as cash out in the cash register, so the drawer count stays right.')}</p>}
        <label>{t('Note (optional)')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {chosen.length > 0 && toNumber(amount) > 0 && <p><strong>{t('{count} people · {amount} in all', { count: chosen.length, amount: rupees(chosen.length * toNumber(amount), true) })}</strong></p>}
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || chosen.length === 0}>{busy ? t('Please wait…') : t('Give the advance')}</button>
      </form>
    </Sheet>
  )
}

function PersonAdvances({ session, person, onClose }: { session: Session; person: Employee; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<StaffPayMethod>('cash')
  const [turn, setTurn] = useState(0)
  const entries = useLoad(() => listAdvances(shop.ctx, person.id), [shop, person.id, turn])
  const { busy, error, run } = useAction()
  const due = entries.value?.[0]?.balance ?? person.advanceDue
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await recordAdvance(shop.ctx, actor, { employeeId: person.id, kind: 'repaid', amount: toNumber(amount), method })
      setAmount('')
      setTurn((n) => n + 1)
    })
  }
  return (
    <Sheet title={person.name} onClose={onClose}>
      <p className="tile"><span>{t('Owes in advances')}</span><strong>{rupees(due, true)}</strong></p>
      {due > 0 && (
        <form onSubmit={submit}>
          <h2>{t('Paid back')}</h2>
          <NumberInput label={t('Amount (₹)')} value={amount} onChange={setAmount} />
          <MethodChoice method={method} onChange={setMethod} />
          <p className="hint">{t('To take it off the salary instead, do that when paying the salary.')}</p>
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
        </form>
      )}
      <Problem text={entries.error} />
      <div className="list">
        {(entries.value ?? []).map((entry) => (
          <div key={entry.id} className="row plain">
            <span><strong>{t(ADVANCE_NAMES[entry.kind])}</strong><small>{shortTime(entry.at)} · {t(PAY_METHOD_NAMES[entry.method] ?? entry.method)}{entry.note ? ` · ${entry.note}` : ''}{entry.by ? ` · ${entry.by}` : ''}</small></span>
            <span className="right"><span className={entry.kind === 'advance' ? 'owes' : 'paid'}>{entry.kind === 'advance' ? '+' : '−'}{rupees(entry.amount, true)}</span><small>{rupees(entry.balance, true)}</small></span>
          </div>
        ))}
        {entries.value && entries.value.length === 0 && <p className="hint">{t('No advances yet.')}</p>}
      </div>
    </Sheet>
  )
}
