import { useState } from 'react'
import { listEmployees, staffAlerts } from '@shop/data'
import { can } from '../can'
import { useLang } from '../lang'
import { Problem, Screen, useLoad } from '../ui'
import type { Session } from './Main'
import { Advances } from './employees/Advances'
import { Attendance } from './employees/Attendance'
import { ClockSheet } from './employees/Clock'
import { LeaveAndHolidays } from './employees/Leave'
import { People } from './employees/People'
import { Roster } from './employees/Roster'
import { Salary } from './employees/Salary'
import { Scorecard } from './employees/Scorecard'

export { ClockSheet } from './employees/Clock'

type View = 'menu' | 'people' | 'attendance' | 'roster' | 'leave' | 'advances' | 'salary' | 'scorecard'

/**
 * Employees: people, attendance, roster, leave, advances and salary.
 * Someone who may not look after staff sees only the clock-in box.
 * Pay and salary are for a Manager or an Admin.
 */
export function Employees({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, user } = session
  const [view, setView] = useState<View>('menu')
  const [clock, setClock] = useState(false)
  const mayStaff = can(user, 'employees')
  const mayPay = user.role !== 'Cashier'
  const summary = useLoad(async () => {
    if (!mayStaff) return null
    const [people, alerts] = await Promise.all([listEmployees(shop.ctx), staffAlerts(shop.ctx)])
    return { working: people.length, inNow: people.filter((person) => person.clockedInAt).length, alerts: alerts.length }
  }, [shop, view, clock, mayStaff])
  const back = () => setView('menu')

  if (mayStaff) {
    if (view === 'people') return <People session={session} onBack={back} />
    if (view === 'attendance') return <Attendance session={session} onBack={back} />
    if (view === 'roster') return <Roster session={session} onBack={back} />
    if (view === 'leave') return <LeaveAndHolidays session={session} onBack={back} />
    if (view === 'advances') return <Advances session={session} onBack={back} />
    if (view === 'scorecard') return <Scorecard session={session} onBack={back} />
    if (view === 'salary' && mayPay) return <Salary session={session} onBack={back} />
  }

  const items: Array<{ id: View; label: string; hint: string }> = [
    { id: 'people', label: t('People'), hint: t('Details, clock-in PIN, login') },
    { id: 'attendance', label: t('Attendance'), hint: t('Who came, fix a time, month register') },
    { id: 'roster', label: t('Roster'), hint: t('Shifts for the week') },
    { id: 'leave', label: t('Leave and holidays'), hint: t('Leave taken and left, shop holidays') },
    { id: 'advances', label: t('Advances'), hint: t('Money given ahead of salary') },
    ...(mayPay ? [{ id: 'salary' as const, label: t('Salary'), hint: t('Salary sheet, pay, payslip, bonus') }] : []),
    { id: 'scorecard', label: t('Scorecard and alerts'), hint: t('Sales and attendance of each person') },
  ]

  return (
    <Screen title={t('Employees')} onBack={onBack}>
      <Problem text={summary.error} />
      {summary.value && (
        <p className="tile">
          <strong>{t('{count} working', { count: summary.value.working })}</strong>
          <span>{t('{count} in now', { count: summary.value.inNow })}{summary.value.alerts > 0 ? ` · ${t('{count} alerts', { count: summary.value.alerts })}` : ''}</span>
        </p>
      )}
      <button type="button" className="primary" onClick={() => setClock(true)}>{t('Clock in or out')}</button>
      {mayStaff
        ? (
          <div className="list menu">
            {items.map((item) => (
              <button key={item.id} type="button" className="row" onClick={() => setView(item.id)}>
                <span><strong>{item.label}</strong><small>{item.hint}</small></span><span aria-hidden="true">›</span>
              </button>
            ))}
          </div>
        )
        : <p className="hint">{t('Only a Manager, or someone given "Look after staff", can open the rest of this page.')}</p>}
      {clock && <ClockSheet session={session} onClose={() => setClock(false)} />}
    </Screen>
  )
}
