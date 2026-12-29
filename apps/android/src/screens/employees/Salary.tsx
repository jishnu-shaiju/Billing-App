import { useState, type FormEvent } from 'react'
import {
  cancelSalaryPayment, getPayRules, giveBonusToMany, listBonuses, localDay, paySalary, payslipFigures, payslipHtml, payslipText, removeBonus, salarySheet, savePayRules,
  type SalaryLine, type StaffBonus, type StaffPayMethod, type StaffPayRules,
} from '@shop/data'
import { useLang } from '../../lang'
import { NumberInput, Problem, rupees, Screen, Sheet, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { monthLabel, PAY_METHOD_NAMES, sheetShop } from './shared'

const METHODS: StaffPayMethod[] = ['cash', 'upi', 'bank']

/** The month's salary sheet: what each person is due, paying it, the payslip, the late rule and bonuses. */
export function Salary({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop } = session
  const thisMonth = localDay(shop.ctx.now()).slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const [sheet, setSheet] = useState<{ kind: 'line'; employeeId: string } | { kind: 'rule' } | { kind: 'bonus' } | null>(null)
  const data = useLoad(async () => {
    const [lines, rules, bonuses] = await Promise.all([salarySheet(shop.ctx, month), getPayRules(shop.ctx), listBonuses(shop.ctx, month)])
    return { lines, rules, bonuses }
  }, [shop, month, sheet])
  const lines = data.value?.lines ?? []
  const sum = (pick: (line: SalaryLine) => number) => lines.reduce((total, line) => total + Math.round(pick(line) * 100), 0) / 100
  const open = sheet?.kind === 'line' ? lines.find((line) => line.employeeId === sheet.employeeId) : undefined

  return (
    <Screen title={t('Salary')} onBack={onBack}>
      <input type="month" value={month} max={thisMonth} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t('Month')} />
      <Problem text={data.error} />
      <div className="tiles">
        <p className="tile"><span>{t('Still to pay')}</span><strong>{rupees(sum((line) => (line.paid ? 0 : line.due)))}</strong></p>
        <p className="tile"><span>{t('Paid')}</span><strong>{rupees(sum((line) => line.paid?.net ?? 0))}</strong></p>
      </div>
      {month === thisMonth && <p className="hint">{t('This month is not over: the figures change with each day’s attendance.')}</p>}
      <div className="list">
        {lines.map((line) => (
          <button key={line.employeeId} type="button" className="row" onClick={() => setSheet({ kind: 'line', employeeId: line.employeeId })}>
            <span>
              <strong>{line.name}</strong>
              <small>{t('Present {present} · absent {absent} · unpaid leave {unpaid}', { present: line.daysPresent, absent: line.absent, unpaid: line.unpaidLeave })}{line.lateDays > 0 ? ` · ${t('late {days}', { days: line.lateDays })}` : ''}</small>
            </span>
            <span className="right">
              <span className={line.paid ? 'paid' : ''}>{rupees(line.paid ? line.paid.net : line.due)}</span>
              <small>{line.paid ? t('Paid') : t('Draft')}</small>
            </span>
          </button>
        ))}
        {data.value && lines.length === 0 && <p className="hint center">{t('Nobody worked here in this month.')}</p>}
      </div>
      <div className="pair">
        <button type="button" onClick={() => setSheet({ kind: 'bonus' })}>{t('Bonus for many')}</button>
        <button type="button" onClick={() => setSheet({ kind: 'rule' })}>{t('Late rule')}</button>
      </div>
      {open && <LineSheet session={session} line={open} month={month} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'rule' && data.value && <RuleSheet session={session} rules={data.value.rules} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'bonus' && data.value && <BonusSheet session={session} month={month} lines={lines} bonuses={data.value.bonuses} onClose={() => setSheet(null)} />}
    </Screen>
  )
}

function LineSheet({ session, line, month, onClose }: { session: Session; line: SalaryLine; month: string; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [bonus, setBonus] = useState('')
  const [advance, setAdvance] = useState('')
  const [other, setOther] = useState('')
  const [note, setNote] = useState('')
  const [method, setMethod] = useState<StaffPayMethod>('cash')
  const [reason, setReason] = useState('')
  const { busy, error, run } = useAction()
  const paid = line.paid
  const figures = payslipFigures(line)
  const net = Math.round((line.due + toNumber(bonus) - toNumber(advance) - toNumber(other)) * 100) / 100

  function pay(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await paySalary(shop.ctx, actor, { month, employeeId: line.employeeId, method, bonus: toNumber(bonus), advanceDeducted: toNumber(advance), otherDeducted: toNumber(other), note })
      onClose()
    })
  }
  const share = () => void run(async () => shop.platform.files.shareText(t('Payslip'), payslipText(line, month, (await sheetShop(shop.ctx)).name)))
  const print = () => void run(async () => shop.platform.files.printHtml(payslipHtml(line, month, await sheetShop(shop.ctx)), t('Payslip')))
  const takeBack = () => void run(async () => {
    if (!paid) return
    await cancelSalaryPayment(shop.ctx, actor, paid.id, reason)
    onClose()
  })

  return (
    <Sheet title={`${line.name} · ${monthLabel(month)}`} onClose={onClose}>
      {!paid && <p className="warn">{t('Draft: not paid yet. The figures can still change.')}</p>}
      <p className="hint">
        {t('Days employed {employed} · present {present} · paid leave {paidLeave} · unpaid leave {unpaid} · absent {absent} · holidays {holidays}', { employed: line.employedDays, present: line.daysPresent, paidLeave: line.paidLeave, unpaid: line.unpaidLeave, absent: line.absent, holidays: line.holidays })}
      </p>
      <dl className="sums">
        <div className="sum-row"><dt>{line.payType === 'daily' ? t('Wages ({days} days × {rate})', { days: line.daysPresent + line.paidLeave, rate: rupees(line.payRate) }) : t('Salary for the month')}</dt><dd>{rupees(paid?.basePay ?? line.basePay, true)}</dd></div>
        {(paid?.overtimePay ?? line.overtimePay) > 0 && <div className="sum-row"><dt>{t('Overtime ({hours} h)', { hours: line.overtimeHours })}</dt><dd>{rupees(paid?.overtimePay ?? line.overtimePay, true)}</dd></div>}
        {(paid ? paid.runBonus : line.runBonus) > 0 && <div className="sum-row"><dt>{t('Bonus')}{line.bonusNames.length ? `: ${line.bonusNames.join(', ')}` : ''}</dt><dd>{rupees(paid ? paid.runBonus : line.runBonus, true)}</dd></div>}
        {paid && paid.bonus > 0 && <div className="sum-row"><dt>{t('Other bonus')}</dt><dd>{rupees(paid.bonus, true)}</dd></div>}
        {(paid ? paid.incentive : line.incentive) > 0 && <div className="sum-row"><dt>{t('Target incentive')}</dt><dd>{rupees(paid ? paid.incentive : line.incentive, true)}</dd></div>}
        {(paid ? paid.lateCut : line.lateCut) > 0 && <div className="sum-row"><dt>{t('Late on {days} days: {cut} days of pay cut', { days: line.lateDays, cut: line.lateCutDays })}</dt><dd>−{rupees(paid ? paid.lateCut : line.lateCut, true)}</dd></div>}
        {paid && paid.advanceDeducted > 0 && <div className="sum-row"><dt>{t('Advance taken off')}</dt><dd>−{rupees(paid.advanceDeducted, true)}</dd></div>}
        {paid && paid.otherDeducted > 0 && <div className="sum-row"><dt>{t('Other taken off')}</dt><dd>−{rupees(paid.otherDeducted, true)}</dd></div>}
        <div className="sum-row"><dt><strong>{paid ? t('Net paid') : t('Due for the month')}</strong></dt><dd><strong>{rupees(paid ? figures.net : line.due, true)}</strong></dd></div>
      </dl>
      {line.target && <p className="hint">{t('Sales target: {done} of {goal}. Reaching it adds {incentive}.', { done: rupees(line.target.done), goal: rupees(line.target.goal), incentive: rupees(line.target.offered) })}</p>}
      {paid && <p className="paid">{t('Paid by {method} on {day}', { method: t(PAY_METHOD_NAMES[paid.method]), day: paid.paidOn })}{paid.note ? ` · ${paid.note}` : ''}</p>}
      <div className="pair">
        <button type="button" disabled={busy} onClick={share}>{paid ? t('Share the payslip') : t('Share the draft')}</button>
        <button type="button" disabled={busy} onClick={print}>{t('Print or save as PDF')}</button>
      </div>
      {!paid && (
        <form onSubmit={pay}>
          <h2>{t('Salary')}</h2>
          <NumberInput label={t('Extra bonus for this person (₹)')} value={bonus} onChange={setBonus} placeholder="0" />
          {line.advanceDue > 0 && <NumberInput label={t('Advance to take off (₹, owes {amount})', { amount: rupees(line.advanceDue) })} value={advance} onChange={setAdvance} placeholder="0" />}
          <NumberInput label={t('Anything else to take off (₹)')} value={other} onChange={setOther} placeholder="0" />
          {(toNumber(bonus) > 0 || toNumber(other) > 0) && <label>{t('What is it for?')}<input value={note} onChange={(e) => setNote(e.target.value)} required /></label>}
          <div className="choice" role="group" aria-label={t('How is it paid?')}>
            {METHODS.map((one) => <button key={one} type="button" className={method === one ? 'on' : ''} aria-pressed={method === one} onClick={() => setMethod(one)}>{t(PAY_METHOD_NAMES[one])}</button>)}
          </div>
          {method === 'cash' && <p className="hint">{t('Cash given from the drawer: also enter it as cash out in the cash register, so the drawer count stays right.')}</p>}
          <p className="pay-total">{rupees(net, true)}</p>
          <Problem text={error} />
          <button className="primary" type="submit" disabled={busy || net < 0}>{busy ? t('Please wait…') : t('Pay {amount}', { amount: rupees(net, true) })}</button>
        </form>
      )}
      {paid && (
        <section>
          <h2>{t('Paid by mistake?')}</h2>
          <label>{t('Why is the payment taken back?')}<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <Problem text={error} />
          <button type="button" className="danger" disabled={busy || !reason.trim()} onClick={takeBack}>{t('Take the payment back')}</button>
        </section>
      )}
    </Sheet>
  )
}

function RuleSheet({ session, rules, onClose }: { session: Session; rules: StaffPayRules; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [lateEvery, setLateEvery] = useState(String(rules.lateEvery))
  const [cutDays, setCutDays] = useState(rules.cutDays)
  const { busy, error, run } = useAction()
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await savePayRules(shop.ctx, actor, { lateEvery: toNumber(lateEvery), cutDays })
      onClose()
    })
  }
  return (
    <Sheet title={t('Late rule')} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="hint">{t('Coming more than 10 minutes after the start of the day or shift is a late day.')}</p>
        <NumberInput label={t('How many late days in a month cost a cut? (0 = no cut)')} value={lateEvery} onChange={setLateEvery} step="1" />
        <div className="choice" role="group" aria-label={t('One cut is')}>
          <button type="button" className={cutDays === 0.5 ? 'on' : ''} aria-pressed={cutDays === 0.5} onClick={() => setCutDays(0.5)}>{t('Half a day of pay')}</button>
          <button type="button" className={cutDays === 1 ? 'on' : ''} aria-pressed={cutDays === 1} onClick={() => setCutDays(1)}>{t('One day of pay')}</button>
        </div>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}

function BonusSheet({ session, month, lines, bonuses, onClose }: { session: Session; month: string; lines: SalaryLine[]; bonuses: StaffBonus[]; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const unpaid = lines.filter((line) => !line.paid)
  const [chosen, setChosen] = useState<string[]>(unpaid.map((line) => line.employeeId))
  const [name, setName] = useState('')
  const [mode, setMode] = useState<'amount' | 'percent'>('amount')
  const [value, setValue] = useState('')
  const [given, setGiven] = useState(bonuses)
  const { busy, error, run } = useAction()
  const toggle = (id: string) => setChosen((now) => (now.includes(id) ? now.filter((one) => one !== id) : [...now, id]))
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await giveBonusToMany(shop.ctx, actor, { month, name, mode, value: toNumber(value), employeeIds: chosen })
      onClose()
    })
  }
  const drop = (bonus: StaffBonus) => void run(async () => {
    await removeBonus(shop.ctx, actor, bonus.id)
    setGiven((now) => now.filter((one) => one.id !== bonus.id))
  })
  return (
    <Sheet title={t('Bonus for many')} onClose={onClose}>
      <p className="hint">{t('The bonus is paid with the salary of {month}.', { month: monthLabel(month) })}</p>
      <form onSubmit={submit}>
        <label>{t('Name of the bonus')}<input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Onam bonus')} required /></label>
        <div className="choice" role="group" aria-label={t('How much?')}>
          <button type="button" className={mode === 'amount' ? 'on' : ''} aria-pressed={mode === 'amount'} onClick={() => setMode('amount')}>{t('The same amount each')}</button>
          <button type="button" className={mode === 'percent' ? 'on' : ''} aria-pressed={mode === 'percent'} onClick={() => setMode('percent')}>{t('A share of their pay')}</button>
        </div>
        <NumberInput label={mode === 'amount' ? t('Amount for each (₹)') : t('Percent of a month’s pay')} value={value} onChange={setValue} />
        <div className="list">
          {unpaid.map((line) => <label key={line.employeeId} className="check"><input type="checkbox" checked={chosen.includes(line.employeeId)} onChange={() => toggle(line.employeeId)} /><span>{line.name}</span></label>)}
          {unpaid.length === 0 && <p className="hint">{t('Everyone is already paid for this month.')}</p>}
        </div>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || chosen.length === 0}>{busy ? t('Please wait…') : t('Give the bonus')}</button>
      </form>
      {given.length > 0 && (
        <section>
          <h2>{t('Given for this month')}</h2>
          <div className="list">
            {given.map((bonus) => (
              <div key={bonus.id} className="row plain">
                <span><strong>{bonus.employeeName}</strong><small>{bonus.name}</small></span>
                <span className="right"><span>{rupees(bonus.amount, true)}</span><button type="button" className="quiet" disabled={busy} onClick={() => drop(bonus)}>{t('Take back')}</button></span>
              </div>
            ))}
          </div>
        </section>
      )}
    </Sheet>
  )
}
