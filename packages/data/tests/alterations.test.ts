import { describe, expect, it } from 'vitest'
import {
  alterationCounts, cancelAlteration, createAlteration, createCategory, createCustomer, createProduct, getAlteration, listAlterations, markAlterationBilled, saveBill, searchActivity,
  setAlterationStatus, shopContext, updateAlteration, Users, localDay,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

async function shop() {
  // Noon, so the local day is the same in any time zone the tests run in.
  let clock = new Date(2026, 11, 29, 12, 0, 0).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '98470 12345' })
  return { ctx, admin, latha, wait: (ms: number) => { clock += ms } }
}

const DAY_MS = 24 * 60 * 60 * 1000
/** Rows that hold stock or money. An order must never add to them. */
async function moneyRows(ctx: Ctx): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const table of ['stock_movements', 'customer_ledger', 'cash_movements', 'invoices', 'invoice_payments', 'bill_sequences']) out[table] = (await ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0
  return out
}

describe('alteration orders', () => {
  it('takes in a garment with a number, the customer, measurements, charge and promised day', async () => {
    const s = await shop()
    const order = await createAlteration(s.ctx, s.admin, {
      customerName: ' Mini ', customerPhone: '+91 94470 11111', work: 'Shorten the churidar top', promisedDay: '2026-12-31', charge: 150, advanceNoted: 50, note: 'Blue one',
      measurements: [{ name: 'Length', value: '38' }, { name: ' Sleeve ', value: ' 15.5 ' }, { name: 'Waist', value: '' }, { name: '', value: '4' }],
    })
    expect(order).toMatchObject({
      number: 'A-0001', customerId: null, customerName: 'Mini', customerPhone: '9447011111', work: 'Shorten the churidar top', charge: 150, advanceNoted: 50, promisedDay: '2026-12-31', note: 'Blue one',
      status: 'open', billed: false, invoiceId: null, dueToday: false, late: false, userName: 'Sneha',
    })
    // A chip that was never filled in is dropped.
    expect(order.measurements).toEqual([{ name: 'Length', value: '38' }, { name: 'Sleeve', value: '15.5' }])
    expect(await getAlteration(s.ctx, order.id)).toEqual(order)
    const stored = await s.ctx.db.get<{ charge_paise: number; advance_noted_paise: number; seq: number }>('SELECT charge_paise, advance_noted_paise, seq FROM alteration_orders WHERE id = ?', [order.id])
    expect(stored).toEqual({ charge_paise: 15000, advance_noted_paise: 5000, seq: 1 })
    expect((await searchActivity(s.ctx, { area: 'alteration' })).map((a) => a.action)).toEqual(['alteration:create'])
  })

  it('takes the name and phone from a customer in the list', async () => {
    const s = await shop()
    const order = await createAlteration(s.ctx, s.admin, { customerId: s.latha, work: 'Stitch a blouse', promisedDay: '2027-01-05' })
    expect(order).toMatchObject({ customerId: s.latha, customerName: 'Latha', customerPhone: '9847012345', charge: 0, advanceNoted: 0 })
    await expect(createAlteration(s.ctx, s.admin, { customerId: 'nobody', work: 'x', promisedDay: '2027-01-05' })).rejects.toThrow('This customer no longer exists.')
  })

  it('refuses what cannot be an order', async () => {
    const s = await shop()
    const good = { customerName: 'Mini', work: 'Hem', promisedDay: '2026-12-31' }
    await expect(createAlteration(s.ctx, s.admin, { ...good, customerName: ' ' })).rejects.toThrow('Enter the name of the customer.')
    await expect(createAlteration(s.ctx, s.admin, { ...good, customerPhone: '12345' })).rejects.toThrow('A phone number has 10 digits.')
    await expect(createAlteration(s.ctx, s.admin, { ...good, work: '  ' })).rejects.toThrow('Write what is to be done.')
    await expect(createAlteration(s.ctx, s.admin, { ...good, charge: -1 })).rejects.toThrow('The charge cannot be below zero.')
    await expect(createAlteration(s.ctx, s.admin, { ...good, advanceNoted: -1 })).rejects.toThrow('The advance cannot be below zero.')
    await expect(createAlteration(s.ctx, s.admin, { ...good, charge: 100, advanceNoted: 150 })).rejects.toThrow('The advance cannot be more than the charge.')
    await expect(createAlteration(s.ctx, s.admin, { ...good, promisedDay: 'tomorrow' })).rejects.toThrow('Choose the day it is promised for.')
    await expect(createAlteration(s.ctx, s.admin, { ...good, promisedDay: '' })).rejects.toThrow('Choose the day it is promised for.')
    // A refused order uses no number.
    expect((await createAlteration(s.ctx, s.admin, good)).number).toBe('A-0001')
    // A charge not decided yet does not limit the advance.
    expect((await createAlteration(s.ctx, s.admin, { ...good, charge: 0, advanceNoted: 100 })).advanceNoted).toBe(100)
  })

  it('counts the numbers up, and a cancelled order keeps its number', async () => {
    const s = await shop()
    const make = () => createAlteration(s.ctx, s.admin, { customerName: 'Mini', work: 'Hem', promisedDay: '2026-12-31' })
    const one = await make()
    const two = await make()
    await cancelAlteration(s.ctx, s.admin, two.id, 'Customer took it back')
    const three = await make()
    expect([one.number, two.number, three.number]).toEqual(['A-0001', 'A-0002', 'A-0003'])
    // Even a row put aside does not give its number to another.
    await s.ctx.db.run('UPDATE alteration_orders SET deleted_at = ? WHERE id = ?', ['2026-12-29T12:00:00.000Z', three.id])
    expect((await make()).number).toBe('A-0004')
    // Bill numbers are a different series and are not touched.
    expect(await s.ctx.db.all('SELECT id FROM bill_sequences')).toEqual([])
  })

  it('goes open, ready, delivered in that order only, noting when and who', async () => {
    const s = await shop()
    const order = await createAlteration(s.ctx, s.admin, { customerName: 'Mini', work: 'Hem', promisedDay: '2026-12-31' })
    await expect(setAlterationStatus(s.ctx, s.admin, order.id, 'delivered')).rejects.toThrow('Mark the order ready before it is delivered.')
    const ready = await setAlterationStatus(s.ctx, s.admin, order.id, 'ready')
    expect(ready).toMatchObject({ status: 'ready', readyBy: 'Sneha', deliveredAt: null })
    expect(ready.readyAt).toMatch(/^2026-12-/)
    await expect(setAlterationStatus(s.ctx, s.admin, order.id, 'ready')).rejects.toThrow('Only an open order can be marked ready.')
    const delivered = await setAlterationStatus(s.ctx, { id: null, name: 'Anu' }, order.id, 'delivered')
    expect(delivered).toMatchObject({ status: 'delivered', readyBy: 'Sneha', deliveredBy: 'Anu', billed: false })
    expect(delivered.deliveredAt).toMatch(/^2026-12-/)
    await expect(setAlterationStatus(s.ctx, s.admin, order.id, 'ready')).rejects.toThrow('Only an open order can be marked ready.')
    await expect(setAlterationStatus(s.ctx, s.admin, order.id, 'delivered')).rejects.toThrow('Mark the order ready before it is delivered.')
    await expect(setAlterationStatus(s.ctx, s.admin, 'nothing', 'ready')).rejects.toThrow('This order no longer exists.')
    expect((await searchActivity(s.ctx, { area: 'alteration' })).map((a) => a.action).sort()).toEqual(['alteration:create', 'alteration:delivered', 'alteration:ready'])
  })

  it('changes an order only while it is with the shop', async () => {
    const s = await shop()
    const order = await createAlteration(s.ctx, s.admin, { customerName: 'Mini', work: 'Hem', promisedDay: '2026-12-31', charge: 100 })
    const changed = await updateAlteration(s.ctx, s.admin, order.id, { customerName: 'Mini K', work: 'Hem and side stitch', promisedDay: '2027-01-02', charge: 180, measurements: [{ name: 'Waist', value: '32' }] })
    expect(changed).toMatchObject({ number: 'A-0001', customerName: 'Mini K', work: 'Hem and side stitch', promisedDay: '2027-01-02', charge: 180, measurements: [{ name: 'Waist', value: '32' }], status: 'open' })
    await setAlterationStatus(s.ctx, s.admin, order.id, 'ready')
    expect((await updateAlteration(s.ctx, s.admin, order.id, { customerName: 'Mini K', work: 'Hem', promisedDay: '2027-01-02', charge: 200 })).charge).toBe(200)
    await expect(updateAlteration(s.ctx, s.admin, order.id, { customerName: '', work: 'Hem', promisedDay: '2027-01-02' })).rejects.toThrow('Enter the name of the customer.')
    await setAlterationStatus(s.ctx, s.admin, order.id, 'delivered')
    await expect(updateAlteration(s.ctx, s.admin, order.id, { customerName: 'Mini', work: 'Hem', promisedDay: '2027-01-02' })).rejects.toThrow('This order is already delivered or cancelled. It cannot be changed.')
  })

  it('cancels with a reason and never deletes the row', async () => {
    const s = await shop()
    const order = await createAlteration(s.ctx, s.admin, { customerName: 'Mini', work: 'Hem', promisedDay: '2026-12-31', advanceNoted: 50 })
    await expect(cancelAlteration(s.ctx, s.admin, order.id, '  ')).rejects.toThrow('Write why the order is cancelled.')
    const cancelled = await cancelAlteration(s.ctx, s.admin, order.id, 'Cloth was damaged')
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReason: 'Cloth was damaged', dueToday: false, late: false })
    expect(cancelled.cancelledAt).toMatch(/^2026-12-/)
    const rows = await s.ctx.db.all<{ status: string; deleted_at: string | null }>('SELECT status, deleted_at FROM alteration_orders')
    expect(rows).toEqual([{ status: 'cancelled', deleted_at: null }])
    await expect(cancelAlteration(s.ctx, s.admin, order.id, 'again')).rejects.toThrow('This order is already cancelled.')
    await expect(setAlterationStatus(s.ctx, s.admin, order.id, 'ready')).rejects.toThrow('Only an open order can be marked ready.')
    await expect(updateAlteration(s.ctx, s.admin, order.id, { customerName: 'Mini', work: 'Hem', promisedDay: '2026-12-31' })).rejects.toThrow('This order is already delivered or cancelled. It cannot be changed.')
    await expect(markAlterationBilled(s.ctx, s.admin, order.id, null)).rejects.toThrow('A cancelled order cannot be billed.')
    const log = await searchActivity(s.ctx, { area: 'alteration:cancel' })
    expect(log[0]).toMatchObject({ important: true, details: { number: 'A-0001', reason: 'Cloth was damaged', advanceNoted: 50 } })
    // A delivered order cannot be cancelled.
    const other = await createAlteration(s.ctx, s.admin, { customerName: 'Mini', work: 'Hem', promisedDay: '2026-12-31' })
    await setAlterationStatus(s.ctx, s.admin, other.id, 'ready')
    await setAlterationStatus(s.ctx, s.admin, other.id, 'delivered')
    await expect(cancelAlteration(s.ctx, s.admin, other.id, 'no')).rejects.toThrow('A delivered or billed order cannot be cancelled.')
  })

  it('shows what is due today and late by the local day, and counts them', async () => {
    const s = await shop()
    const today = localDay(s.ctx.now())
    expect(today).toBe('2026-12-29')
    const make = (customerName: string, promisedDay: string) => createAlteration(s.ctx, s.admin, { customerName, work: 'Hem', promisedDay })
    const late = await make('Late Leela', '2026-12-27')
    const lateReady = await make('Ready Rema', '2026-12-28')
    const todayOne = await make('Today Tara', '2026-12-29')
    const coming = await make('Coming Kala', '2026-12-30')
    const done = await make('Done Devi', '2026-12-20')
    const gone = await make('Gone Gita', '2026-12-20')
    await setAlterationStatus(s.ctx, s.admin, lateReady.id, 'ready')
    await setAlterationStatus(s.ctx, s.admin, done.id, 'ready')
    await setAlterationStatus(s.ctx, s.admin, done.id, 'delivered')
    await cancelAlteration(s.ctx, s.admin, gone.id, 'Not needed')

    expect(await alterationCounts(s.ctx)).toEqual({ dueToday: 1, late: 2, open: 3, ready: 1 })
    const names = async (view: 'due' | 'open' | 'ready' | 'delivered' | 'all') => (await listAlterations(s.ctx, { view })).map((o) => o.customerName)
    // The oldest promise first.
    expect(await names('due')).toEqual(['Late Leela', 'Ready Rema', 'Today Tara'])
    expect(await names('open')).toEqual(['Late Leela', 'Today Tara', 'Coming Kala'])
    expect(await names('ready')).toEqual(['Ready Rema'])
    expect(await names('delivered')).toEqual(['Done Devi'])
    // Everything, newest first, the cancelled one too.
    expect(await names('all')).toEqual(['Gone Gita', 'Done Devi', 'Coming Kala', 'Today Tara', 'Ready Rema', 'Late Leela'])
    expect((await listAlterations(s.ctx)).length).toBe(6)
    const due = await listAlterations(s.ctx, { view: 'due' })
    expect(due.map((o) => [o.late, o.dueToday])).toEqual([[true, false], [true, false], [false, true]])
    expect((await getAlteration(s.ctx, coming.id))).toMatchObject({ late: false, dueToday: false })
    expect((await getAlteration(s.ctx, done.id))).toMatchObject({ late: false, dueToday: false })

    // The next day: today's order is late, tomorrow's is due.
    s.wait(DAY_MS)
    expect(await alterationCounts(s.ctx)).toEqual({ dueToday: 1, late: 3, open: 3, ready: 1 })
    expect((await getAlteration(s.ctx, todayOne.id))).toMatchObject({ late: true, dueToday: false })
    expect((await getAlteration(s.ctx, coming.id))).toMatchObject({ late: false, dueToday: true })
    expect((await getAlteration(s.ctx, late.id))?.late).toBe(true)
    // An empty shop counts zero, not null.
    expect(await alterationCounts((await shop()).ctx)).toEqual({ dueToday: 0, late: 0, open: 0, ready: 0 })
  })

  it('finds orders by name, phone, number and the work', async () => {
    const s = await shop()
    await createAlteration(s.ctx, s.admin, { customerName: 'Mini', customerPhone: '9447011111', work: 'Shorten the top', promisedDay: '2026-12-31' })
    await createAlteration(s.ctx, s.admin, { customerId: s.latha, work: 'Stitch a blouse', promisedDay: '2026-12-31' })
    const find = async (search: string) => (await listAlterations(s.ctx, { view: 'all', search })).map((o) => o.number)
    expect(await find('mini')).toEqual(['A-0001'])
    expect(await find('98470')).toEqual(['A-0002'])
    expect(await find('A-0002')).toEqual(['A-0002'])
    expect(await find('2')).toEqual(['A-0002'])
    expect(await find('blouse')).toEqual(['A-0002'])
    expect(await find('100%')).toEqual([])
    expect((await listAlterations(s.ctx, { view: 'open', search: 'mini' })).length).toBe(1)
    expect((await listAlterations(s.ctx, { view: 'ready', search: 'mini' })).length).toBe(0)
    expect((await listAlterations(s.ctx, { view: 'all', limit: 1 })).length).toBe(1)
  })

  it('moves no stock and no money, from taking in to billed', async () => {
    const s = await shop()
    const dresses = await createCategory(s.ctx, s.admin, { name: 'Dresses' })
    const charge = await createProduct(s.ctx, s.admin, { name: 'Stitching charge', categoryId: dresses, sellingPrice: 150, trackStock: false, barcode: 'T1' })
    await createProduct(s.ctx, s.admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, openingStock: 5, barcode: 'K1' })
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: charge, quantity: 1, unitPrice: 150 }], paymentMethod: 'cash' })
    const before = await moneyRows(s.ctx)

    const order = await createAlteration(s.ctx, s.admin, { customerId: s.latha, work: 'Stitch a blouse', promisedDay: '2026-12-31', charge: 150, advanceNoted: 50 })
    await updateAlteration(s.ctx, s.admin, order.id, { customerId: s.latha, work: 'Stitch a blouse with lining', promisedDay: '2026-12-31', charge: 150, advanceNoted: 100 })
    await setAlterationStatus(s.ctx, s.admin, order.id, 'ready')
    await setAlterationStatus(s.ctx, s.admin, order.id, 'delivered')
    const billed = await markAlterationBilled(s.ctx, s.admin, order.id, bill.id)
    expect(billed).toMatchObject({ status: 'delivered', billed: true, invoiceId: bill.id })
    await expect(markAlterationBilled(s.ctx, s.admin, order.id, bill.id)).rejects.toThrow('This order is already billed.')
    const cancelled = await createAlteration(s.ctx, s.admin, { customerId: s.latha, work: 'Hem', promisedDay: '2026-12-31', charge: 80, advanceNoted: 80 })
    await cancelAlteration(s.ctx, s.admin, cancelled.id, 'Changed her mind')
    // Billed by hand: the bill is not known.
    const byHand = await createAlteration(s.ctx, s.admin, { customerName: 'Mini', work: 'Hem', promisedDay: '2026-12-31', charge: 60 })
    expect(await markAlterationBilled(s.ctx, s.admin, byHand.id, null)).toMatchObject({ billed: true, invoiceId: null, status: 'open' })
    await expect(cancelAlteration(s.ctx, s.admin, byHand.id, 'no')).rejects.toThrow('A delivered or billed order cannot be cancelled.')

    expect(await moneyRows(s.ctx)).toEqual(before)
    const balance = await s.ctx.db.get<{ total: number }>('SELECT total FROM customer_balances WHERE customer_id = ?', [s.latha])
    expect(balance?.total ?? 0).toBe(0)
  })
})
