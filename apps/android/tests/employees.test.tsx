import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { translate } from '@shop/core/i18n'
import { getPayRules, listAdvances, listAttendance, listEmployees, listSalaryPayments, localDay, rosterWeek, saveSettings, type SignedInUser } from '@shop/data'
import { LangProvider } from '../src/lang'
import { openShop, type Shop } from '../src/platform/boot'
import { Employees } from '../src/screens/Employees'
import type { Session } from '../src/screens/Main'
import { fakePhone } from './fakePlatform'
import { APP_ML } from '../src/ml'
import { STAFF_ML } from '../src/ml/staff'
import { ADVANCE_NAMES, ALERT_NAMES, ID_NAMES, JOB_NAMES, LEAVE_NAMES, MARK_NAMES, PAY_METHOD_NAMES } from '../src/screens/employees/shared'
import { phrasesIn, sourceFiles } from './phrases'

const root = join(__dirname, '..')

/** Sentences the rules pass along as an argument, where the search for `new ShopError('…')` does not see them. */
const ARGUMENT_SENTENCES = [
  'Enter a valid wage per day.', 'Enter a valid monthly salary.', 'Enter a valid overtime rate.', 'Enter a valid target.', 'Enter a valid incentive.', 'Enter a valid bonus.',
  'Enter a valid advance to take off.', 'Enter a valid other deduction.', 'Enter the percentage (up to 200).', 'Enter the bonus amount.',
]

describe('Malayalam for employees', () => {
  it('has every phrase the employee screens and their rules can show', () => {
    const phrases = new Set<string>(['Cashier', 'Manager', 'Admin', ...ARGUMENT_SENTENCES])
    for (const names of [ADVANCE_NAMES, ALERT_NAMES, ID_NAMES, JOB_NAMES, LEAVE_NAMES, MARK_NAMES, PAY_METHOD_NAMES]) for (const name of Object.values(names)) phrases.add(name)
    const files = [join(root, 'src/screens/Employees.tsx'), ...sourceFiles(join(root, 'src/screens/employees')), ...sourceFiles(join(root, '../../packages/data/src/employees'))]
    for (const file of files) for (const phrase of phrasesIn(readFileSync(file, 'utf8'))) phrases.add(phrase)
    const known = (phrase: string) => Boolean(STAFF_ML[phrase]) || Boolean(APP_ML[phrase]) || translate('ml', phrase) !== phrase || phrase === 'UPI' || phrase === 'PAN'
    const missing = [...phrases].filter((phrase) => !known(phrase)).sort()
    if (process.env.SHOW_MISSING) console.log(JSON.stringify(missing, null, 1))
    expect(missing).toEqual([])
  })
})

const sessionOf = (shop: Shop, user: SignedInUser): Session => ({ shop, user, actor: { id: user.id, name: user.fullName }, go: () => undefined })

async function start() {
  const phone = fakePhone()
  const shop = await openShop(phone.platform)
  const first = await shop.users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin = sessionOf(shop, first.user)
  await saveSettings(shop.ctx, admin.actor, { storeName: 'Sneha Dresses' })
  const cashierId = await shop.users.createUser(admin.actor, { username: 'binu', fullName: 'Binu', password: 'cashier-pass-1', role: 'Cashier' })
  const cashierUser = (await shop.users.listUsers()).find((user) => user.id === cashierId) as SignedInUser
  return { phone, shop, admin, cashier: sessionOf(shop, cashierUser) }
}

describe('the Employees screen', () => {
  it('adds a person, sets a PIN, clocks in, plans the roster, gives an advance and pays the salary', async () => {
    const user = userEvent.setup()
    const { phone, shop, admin } = await start()
    const today = localDay(shop.ctx.now())
    render(<LangProvider><Employees session={admin} onBack={() => undefined} /></LangProvider>)

    // A new person.
    await user.click(await screen.findByRole('button', { name: /^People/ }))
    await user.click(await screen.findByRole('button', { name: 'Add' }))
    await user.type(await screen.findByLabelText('Name'), 'Anu Nair')
    await user.type(screen.getByLabelText('Phone'), '9847011111')
    await user.type(screen.getByLabelText('Salary a month (₹)'), '60000')
    await user.selectOptions(screen.getByLabelText('ID proof'), 'aadhaar')
    await user.type(screen.getByLabelText('ID number'), '123456789012')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(await screen.findByRole('button', { name: /Anu Nair/ }))
    // Only the last four digits of the Aadhaar number were kept.
    expect(await screen.findByText('Aadhaar XXXX XXXX 9012')).toBeTruthy()
    expect(screen.getByText('A photo and scans of papers are not kept in this app yet.')).toBeTruthy()

    // Their clock-in PIN.
    await user.click(screen.getByRole('button', { name: 'Set a PIN' }))
    await user.type(await screen.findByLabelText('New PIN (4 to 6 digits)'), '1234')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('That PIN is too easy to guess. Choose another.')).toBeTruthy()
    await user.clear(screen.getByLabelText('New PIN (4 to 6 digits)'))
    await user.type(screen.getByLabelText('New PIN (4 to 6 digits)'), '4826')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('A PIN is set. Anu Nair types it on this phone to clock in and out.')).toBeTruthy()
    const anu = (await listEmployees(shop.ctx))[0]
    expect(anu).toMatchObject({ name: 'Anu Nair', payRate: 60000, idNumber: 'XXXX XXXX 9012', hasPin: true, joinedOn: today })

    // Clocking in on the shared phone: the Admin stays signed in.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(await screen.findByRole('button', { name: 'Back' }))
    await user.click(await screen.findByRole('button', { name: 'Clock in or out' }))
    const clock = within(await screen.findByRole('dialog'))
    await user.click(await clock.findByRole('button', { name: /Anu Nair/ }))
    await user.type(clock.getByLabelText('Your clock-in PIN'), '9999')
    await user.click(clock.getByRole('button', { name: 'Clock in' }))
    expect(await clock.findByText('Wrong PIN.')).toBeTruthy()
    await user.type(clock.getByLabelText('Your clock-in PIN'), '4826')
    await user.click(clock.getByRole('button', { name: 'Clock in' }))
    expect(await clock.findByText(/Anu Nair clocked in at/)).toBeTruthy()
    await user.click(clock.getByRole('button', { name: 'Close' }))
    expect(await screen.findByText('1 in now')).toBeTruthy()
    expect(await listAttendance(shop.ctx, today, today)).toMatchObject([{ employeeName: 'Anu Nair', source: 'pin', clockOut: null }])

    // Attendance shows it.
    await user.click(screen.getByRole('button', { name: /^Attendance/ }))
    expect(await screen.findByRole('button', { name: /Anu Nair/ })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Month register' }))
    expect(await screen.findByText(/Present 1 · late 0 · absent 0 · leave 0/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Print or save as PDF' }))
    await waitFor(() => expect(phone.pages).toHaveLength(1))
    expect(phone.pages[0].html).toContain('Attendance register')
    await user.click(screen.getByRole('button', { name: 'Back' }))

    // A shift, and Anu on it today.
    await user.click(await screen.findByRole('button', { name: /^Roster/ }))
    await user.click(await screen.findByRole('button', { name: 'Shifts' }))
    await user.type(await screen.findByLabelText('Name of the shift'), 'Morning')
    await user.click(screen.getByRole('button', { name: 'Add the shift' }))
    await within(screen.getByRole('dialog')).findByText('Morning')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(await screen.findByRole('button', { name: /Anu Nair/ }))
    await user.click(await within(screen.getByRole('dialog')).findByRole('button', { name: /Morning/ }))
    expect(await screen.findByText('Morning 09:00–18:00')).toBeTruthy()
    const week = await rosterWeek(shop.ctx, today)
    expect(week.rows[0].cells[week.days.indexOf(today)].state).toBe('shift')
    await user.click(screen.getByRole('button', { name: 'Share the week' }))
    await waitFor(() => expect(phone.shared).toHaveLength(1))
    expect(phone.shared[0].text).toContain('*Sneha Dresses: duty roster*')
    expect(phone.shared[0].text).toContain('Morning (09:00–18:00): Anu Nair')
    await user.click(screen.getByRole('button', { name: 'Back' }))

    // An advance.
    await user.click(await screen.findByRole('button', { name: /^Advances/ }))
    await user.click(await screen.findByRole('button', { name: 'Give' }))
    await user.click(await screen.findByLabelText('Anu Nair'))
    await user.type(screen.getByLabelText('Amount for each (₹)'), '100')
    await user.click(screen.getByRole('button', { name: 'Give the advance' }))
    await waitFor(async () => expect(await listAdvances(shop.ctx)).toMatchObject([{ employeeName: 'Anu Nair', kind: 'advance', amount: 100, method: 'cash' }]))
    await waitFor(() => expect(screen.getAllByText('₹100.00').length).toBeGreaterThan(0))
    await user.click(screen.getByRole('button', { name: 'Back' }))

    // The salary: a draft until it is paid, with the advance taken off.
    await user.click(await screen.findByRole('button', { name: /^Salary/ }))
    await user.click(await screen.findByRole('button', { name: /Anu Nair/ }))
    const pay = within(await screen.findByRole('dialog'))
    expect(pay.getByText('Draft: not paid yet. The figures can still change.')).toBeTruthy()
    await user.click(pay.getByRole('button', { name: 'Share the draft' }))
    await waitFor(() => expect(phone.shared).toHaveLength(2))
    expect(phone.shared[1].text).toContain('DRAFT')
    await user.type(pay.getByLabelText(/^Advance to take off/), '100')
    await user.click(pay.getByRole('button', { name: 'UPI' }))
    await user.click(pay.getByRole('button', { name: /^Pay ₹/ }))
    await waitFor(async () => expect(await listSalaryPayments(shop.ctx, today.slice(0, 7))).toHaveLength(1))
    const payment = (await listSalaryPayments(shop.ctx, today.slice(0, 7)))[0]
    expect(payment).toMatchObject({ employeeName: 'Anu Nair', advanceDeducted: 100, method: 'upi', by: 'Sneha' })
    expect(Math.round((payment.net + 100) * 100)).toBe(Math.round(payment.basePay * 100))
    expect((await listEmployees(shop.ctx))[0].advanceDue).toBe(0)
    await user.click(await screen.findByRole('button', { name: /Anu Nair/ }))
    const slip = within(await screen.findByRole('dialog'))
    expect(slip.getByText(/^Paid by UPI on/)).toBeTruthy()
    await user.click(slip.getByRole('button', { name: 'Share the payslip' }))
    await waitFor(() => expect(phone.shared).toHaveLength(3))
    expect(phone.shared[2].text).toContain('Net paid')
    expect(phone.shared[2].text).not.toContain('DRAFT')
    await user.click(slip.getByRole('button', { name: 'Print or save as PDF' }))
    await waitFor(() => expect(phone.pages).toHaveLength(2))
    expect(phone.pages[1]).toMatchObject({ jobName: 'Payslip' })
    await user.click(slip.getByRole('button', { name: 'Close' }))

    // The late rule.
    await user.click(screen.getByRole('button', { name: 'Late rule' }))
    const rule = within(await screen.findByRole('dialog'))
    await user.clear(rule.getByLabelText(/^How many late days/))
    await user.type(rule.getByLabelText(/^How many late days/), '3')
    await user.click(rule.getByRole('button', { name: 'One day of pay' }))
    await user.click(rule.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await getPayRules(shop.ctx)).toEqual({ lateEvery: 3, cutDays: 1 }))
  })

  it('shows a Cashier only the clock-in box', async () => {
    const { cashier } = await start()
    render(<LangProvider><Employees session={cashier} onBack={() => undefined} /></LangProvider>)
    expect(await screen.findByRole('button', { name: 'Clock in or out' })).toBeTruthy()
    expect(screen.getByText('Only a Manager, or someone given "Look after staff", can open the rest of this page.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^People/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Salary/ })).toBeNull()
  })
})
