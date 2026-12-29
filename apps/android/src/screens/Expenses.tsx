import { useState, type FormEvent } from 'react'
import {
  addExpense, DEFAULT_EXPENSE_CATEGORIES, EXPENSE_PAID_FROM, expenseBudgets, expenseTotals, getOpenCashDay, listExpenseCategories, listExpenses, localDay, removeExpense, ShopError, updateExpense,
  updateExpenseCategory,
  type Expense, type ExpenseBudget, type ExpensePaidFrom,
} from '@shop/data'
import { can } from '../can'
import { useLang } from '../lang'
import { NumberInput, Problem, rupees, Screen, Sheet, toNumber, useAction, useLoad } from '../ui'
import type { Session } from './Main'

export const PAID_FROM_NAMES: Record<ExpensePaidFrom, string> = { drawer: 'Cash drawer', owner: 'Owner’s pocket', bank: 'Bank', upi: 'UPI' }

const pad = (n: number) => String(n).padStart(2, '0')
/** The first and last local day of the month a day is in. */
function monthOf(day: string): { from: string; to: string } {
  const [year, month] = day.split('-').map(Number)
  return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}` }
}
/** A day moved by whole days or whole months. */
function moved(day: string, by: number, months: boolean): string {
  const [year, month, date] = day.split('-').map(Number)
  return localDay(months ? new Date(year, month - 1 + by, 1) : new Date(year, month - 1, date + by))
}

/** What the shop spends: rent, electricity, tea. By day or by month, with totals for each category. */
export function Expenses({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t, lang } = useLang()
  const { shop, user } = session
  const senior = can(user, 'approve')
  const today = localDay(shop.ctx.now())
  const [byMonth, setByMonth] = useState(true)
  const [day, setDay] = useState(today)
  const [sheet, setSheet] = useState<'none' | 'add' | { edit: Expense } | { limit: ExpenseBudget | { categoryId: string; category: string; limit: number } }>('none')
  const range = byMonth ? monthOf(day) : { from: day, to: day }
  const data = useLoad(async () => {
    const [list, totals, budgets, categories] = await Promise.all([
      listExpenses(shop.ctx, { ...range, limit: 500 }), expenseTotals(shop.ctx, range.from, range.to), expenseBudgets(shop.ctx, day.slice(0, 7)), listExpenseCategories(shop.ctx),
    ])
    return { list, totals, budgets, categories }
  }, [shop, range.from, range.to, sheet])

  const [year, month, date] = day.split('-').map(Number)
  const locale = lang === 'ml' ? 'ml-IN' : 'en-IN'
  const label = byMonth ? new Date(year, month - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' }) : new Date(year, month - 1, date).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
  const atEnd = byMonth ? day.slice(0, 7) >= today.slice(0, 7) : day >= today
  const budgetOf = (category: string) => data.value?.budgets.find((b) => b.category === category)
  const categoryOf = (name: string) => data.value?.categories.find((c) => c.name === name)

  return (
    <Screen title={t('Expenses')} onBack={onBack} action={<button type="button" className="chip" onClick={() => setSheet('add')}>{t('Add')}</button>}>
      <div className="choice" role="group" aria-label={t('Show')}>
        <button type="button" className={!byMonth ? 'on' : ''} aria-pressed={!byMonth} onClick={() => setByMonth(false)}>{t('One day')}</button>
        <button type="button" className={byMonth ? 'on' : ''} aria-pressed={byMonth} onClick={() => setByMonth(true)}>{t('One month')}</button>
      </div>
      <div className="pair">
        <button type="button" aria-label={t('The one before')} onClick={() => setDay(moved(day, -1, byMonth))}>‹</button>
        <strong className="center">{label}</strong>
        <button type="button" aria-label={t('The one after')} disabled={atEnd} onClick={() => setDay(moved(day, 1, byMonth) > today ? today : moved(day, 1, byMonth))}>›</button>
      </div>
      <Problem text={data.error} />
      {data.value && (
        <>
          <div className="tile"><span>{t('Spent')}</span><strong>{rupees(data.value.totals.total, true)}</strong></div>
          {data.value.totals.byCategory.length > 0 && (
            <div className="list">
              {data.value.totals.byCategory.map((row) => {
                const budget = byMonth ? budgetOf(row.category) : undefined
                const category = categoryOf(row.category)
                const inside = (
                  <>
                    <span>
                      <strong>{t(row.category)}</strong>
                      {budget && <small className={budget.state === 'over' ? 'owes' : ''}>{budget.state === 'over' ? t('Over the monthly limit of {limit}', { limit: rupees(budget.limit) }) : t('Monthly limit {limit}', { limit: rupees(budget.limit) })}</small>}
                    </span>
                    <span>{rupees(row.total, true)}</span>
                  </>
                )
                // A Manager taps a category to set its monthly limit.
                return senior && byMonth && category
                  ? <button key={row.category} type="button" className="row" onClick={() => setSheet({ limit: { categoryId: category.id, category: category.name, limit: category.monthlyLimit } })}>{inside}</button>
                  : <div key={row.category} className="row plain">{inside}</div>
              })}
            </div>
          )}
          <section>
            <h2>{t('Each expense')}</h2>
            <div className="list">
              {data.value.list.map((expense) => {
                const inside = (
                  <>
                    <span>
                      <strong>{t(expense.category)}</strong>
                      <small>{[byMonth ? expense.date.slice(8) + '/' + expense.date.slice(5, 7) : '', t(PAID_FROM_NAMES[expense.paidFrom]), expense.note, expense.userName].filter(Boolean).join(' · ')}</small>
                    </span>
                    <span>{rupees(expense.amount, true)}</span>
                  </>
                )
                return senior
                  ? <button key={expense.id} type="button" className="row" onClick={() => setSheet({ edit: expense })}>{inside}</button>
                  : <div key={expense.id} className="row plain">{inside}</div>
              })}
              {data.value.list.length === 0 && <p className="hint center">{t('No expenses here.')}</p>}
            </div>
          </section>
        </>
      )}
      {sheet === 'add' && <ExpenseSheet session={session} expense={null} day={byMonth || day > today ? today : day} today={today} categories={(data.value?.categories ?? []).map((c) => c.name)} onClose={() => setSheet('none')} />}
      {typeof sheet === 'object' && 'edit' in sheet && <ExpenseSheet session={session} expense={sheet.edit} day={sheet.edit.date} today={today} categories={(data.value?.categories ?? []).map((c) => c.name)} onClose={() => setSheet('none')} />}
      {typeof sheet === 'object' && 'limit' in sheet && <LimitSheet session={session} categoryId={sheet.limit.categoryId} category={sheet.limit.category} limit={sheet.limit.limit} onClose={() => setSheet('none')} />}
    </Screen>
  )
}

function ExpenseSheet({ session, expense, day, today, categories, onClose }: { session: Session; expense: Expense | null; day: string; today: string; categories: string[]; onClose: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [category, setCategory] = useState(expense?.category ?? '')
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '')
  const [chosenFrom, setPaidFrom] = useState<ExpensePaidFrom | null>(expense?.paidFrom ?? null)
  const [date, setDate] = useState(day)
  const [note, setNote] = useState(expense?.note ?? '')
  const [reason, setReason] = useState('')
  const [removing, setRemoving] = useState(false)
  const { busy, error, run } = useAction()
  const open = useLoad(() => getOpenCashDay(shop.ctx), [shop])
  // Until the person chooses: the drawer when the day is open, else the owner's pocket.
  const paidFrom: ExpensePaidFrom = chosenFrom ?? (open.value ? 'drawer' : 'owner')
  // The shop's own categories first, then the usual ones it has not used yet.
  const known = new Set(categories.map((c) => c.toLowerCase()))
  const offered = [...categories, ...DEFAULT_EXPENSE_CATEGORIES.filter((c) => !known.has(c.toLowerCase()))]
  // Its cash came out of a day that is closed: the money part cannot change.
  const frozen = Boolean(expense?.cashSessionId) && open.value !== undefined && open.value?.id !== expense?.cashSessionId

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (!category.trim()) throw new ShopError('Choose what the expense was for.')
      if (!expense) await addExpense(shop.ctx, actor, { category, amount: toNumber(amount), paidFrom, date: paidFrom === 'drawer' ? undefined : date, note })
      else if (removing) await removeExpense(shop.ctx, actor, expense.id, reason)
      else await updateExpense(shop.ctx, actor, expense.id, frozen ? { category, note } : { category, amount: toNumber(amount), paidFrom, date: paidFrom !== 'drawer' ? date : expense.paidFrom === 'drawer' ? undefined : today, note }, reason)
      onClose()
    })
  }

  return (
    <Sheet title={expense ? t('Change the expense') : t('Add an expense')} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="choice small" role="group" aria-label={t('Usual expenses')}>
          {offered.map((name) => <button key={name} type="button" className={category.toLowerCase() === name.toLowerCase() ? 'on' : ''} aria-pressed={category.toLowerCase() === name.toLowerCase()} onClick={() => setCategory(name)}>{t(name)}</button>)}
        </div>
        <label>{t('What was it for?')}<input value={category} onChange={(e) => setCategory(e.target.value)} maxLength={60} required /></label>
        {frozen ? <p className="hint">{t('This expense was paid from the drawer on a day that is now closed. Only its category and note can be changed.')}</p> : (
          <>
            <NumberInput label={t('Amount (₹)')} value={amount} onChange={setAmount} autoFocus={!expense} />
            <div className="choice" role="group" aria-label={t('Paid from')}>
              {EXPENSE_PAID_FROM.map((from) => <button key={from} type="button" className={paidFrom === from ? 'on' : ''} aria-pressed={paidFrom === from} onClick={() => setPaidFrom(from)}>{t(PAID_FROM_NAMES[from])}</button>)}
            </div>
            {paidFrom === 'drawer'
              ? <p className="hint">{open.value === null ? t('The day is not open: open it in Cash register first, or choose another way it was paid.') : t('It comes off today’s cash in the drawer.')}</p>
              : <label>{t('Date')}<input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required /></label>}
          </>
        )}
        <label>{t('Note')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {expense && <label>{removing ? t('Why is it removed?') : t('Why is it changed?')}<input value={reason} onChange={(e) => setReason(e.target.value)} required /></label>}
        <Problem text={error} />
        <button className={removing ? 'danger' : 'primary'} type="submit" disabled={busy}>{busy ? t('Please wait…') : removing ? t('Remove the expense') : t('Save')}</button>
        {expense && !frozen && !removing && <button type="button" className="quiet danger" onClick={() => setRemoving(true)}>{t('Remove this expense…')}</button>}
      </form>
    </Sheet>
  )
}

function LimitSheet({ session, categoryId, category, limit, onClose }: { session: Session; categoryId: string; category: string; limit: number; onClose: () => void }) {
  const { t } = useLang()
  const [amount, setAmount] = useState(limit > 0 ? String(limit) : '')
  const { busy, error, run } = useAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await updateExpenseCategory(session.shop.ctx, session.actor, categoryId, { monthlyLimit: toNumber(amount) })
      onClose()
    })
  }

  return (
    <Sheet title={t(category)} onClose={onClose}>
      <form onSubmit={submit}>
        <NumberInput label={t('Most to spend in a month (₹). Empty: no limit')} value={amount} onChange={setAmount} autoFocus />
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy}>{busy ? t('Please wait…') : t('Save')}</button>
      </form>
    </Sheet>
  )
}
