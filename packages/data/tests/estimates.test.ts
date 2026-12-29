import { describe, expect, it } from 'vitest'
import {
  cancelEstimate, createCategory, createCustomer, createProduct, getEstimate, listEstimates, markEstimateBilled, saveBill, saveEstimate, searchActivity, shopContext, stockOf, Users,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

interface Cart { lines: Array<{ name: string; unitPrice: number; quantity: number }>; customerName?: string | null }

async function shop() {
  let clock = new Date(2026, 11, 29, 12, 0, 0).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti Blue M', categoryId: dresses, sellingPrice: 450, openingStock: 10, barcode: 'K1' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '98470 12345' })
  return { ctx, admin, kurti, latha, wait: (ms: number) => { clock += ms } }
}

const DAY_MS = 24 * 60 * 60 * 1000
const cart: Cart = { lines: [{ name: 'Kurti Blue M', unitPrice: 450, quantity: 2 }, { name: 'Lining', unitPrice: 60, quantity: 1.5 }] }
async function moneyRows(ctx: Ctx): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const table of ['stock_movements', 'customer_ledger', 'cash_movements', 'invoices', 'invoice_items', 'invoice_payments', 'bill_sequences']) out[table] = (await ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0
  return out
}

describe('estimates', () => {
  it('keeps the bill screen as an estimate with a number, good for 7 days', async () => {
    const s = await shop()
    const estimate = await saveEstimate<Cart>(s.ctx, s.admin, { payload: cart, total: 990, customerName: ' Mini ', customerPhone: '94470 11111', note: 'For the wedding' })
    expect(estimate).toMatchObject({
      number: 'E-0001', customerId: null, customerName: 'Mini', customerPhone: '9447011111', total: 990, itemCount: 2, validUntil: '2027-01-05', expired: false, note: 'For the wedding',
      status: 'open', invoiceId: null, userName: 'Sneha',
    })
    expect(estimate.payload).toEqual(cart)
    expect(await getEstimate(s.ctx, estimate.id)).toEqual(estimate)
    expect((await s.ctx.db.get<{ total_paise: number }>('SELECT total_paise FROM estimates'))?.total_paise).toBe(99000)
    expect((await searchActivity(s.ctx, { area: 'estimate' })).map((a) => a.action)).toEqual(['estimate:create'])
  })

  it('takes the customer from the list, a day of its own, or no last day', async () => {
    const s = await shop()
    const one = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 990, customerId: s.latha, validUntil: '2027-02-01', itemCount: 5 })
    expect(one).toMatchObject({ customerId: s.latha, customerName: 'Latha', customerPhone: '9847012345', validUntil: '2027-02-01', itemCount: 5 })
    const two = await saveEstimate(s.ctx, s.admin, { payload: 'not a cart', total: 0, validUntil: null })
    expect(two).toMatchObject({ customerName: null, validUntil: null, expired: false, itemCount: 0, payload: 'not a cart' })
    await expect(saveEstimate(s.ctx, s.admin, { payload: cart, total: 10, customerId: 'nobody' })).rejects.toThrow('This customer no longer exists.')
    await expect(saveEstimate(s.ctx, s.admin, { payload: cart, total: -1 })).rejects.toThrow('The total of an estimate cannot be below zero.')
    await expect(saveEstimate(s.ctx, s.admin, { payload: cart, total: 10, validUntil: 'soon' })).rejects.toThrow('Choose the last day the estimate is good for.')
    await expect(saveEstimate(s.ctx, s.admin, { payload: cart, total: 10, customerPhone: '123' })).rejects.toThrow('A phone number has 10 digits.')
    // The refused ones used no number.
    expect((await saveEstimate(s.ctx, s.admin, { payload: cart, total: 10 })).number).toBe('E-0003')
  })

  it('counts the numbers up; a cancelled estimate keeps its number', async () => {
    const s = await shop()
    const one = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 990 })
    const two = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 500 })
    await cancelEstimate(s.ctx, s.admin, two.id, 'Too costly')
    const three = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 700 })
    expect([one.number, two.number, three.number]).toEqual(['E-0001', 'E-0002', 'E-0003'])
    const rows = await s.ctx.db.all<{ number: string; status: string; deleted_at: string | null; cancel_reason: string | null }>('SELECT number, status, deleted_at, cancel_reason FROM estimates ORDER BY seq')
    expect(rows).toEqual([
      { number: 'E-0001', status: 'open', deleted_at: null, cancel_reason: null },
      { number: 'E-0002', status: 'cancelled', deleted_at: null, cancel_reason: 'Too costly' },
      { number: 'E-0003', status: 'open', deleted_at: null, cancel_reason: null },
    ])
    expect((await searchActivity(s.ctx, { area: 'estimate:cancel' }))[0]).toMatchObject({ important: true, details: { number: 'E-0002', reason: 'Too costly' } })
    await expect(cancelEstimate(s.ctx, s.admin, two.id)).rejects.toThrow('This estimate is already cancelled.')
    await expect(cancelEstimate(s.ctx, s.admin, 'nothing')).rejects.toThrow('This estimate no longer exists.')
    expect(await s.ctx.db.all('SELECT id FROM bill_sequences')).toEqual([])
  })

  it('replaces an open estimate and keeps its number', async () => {
    const s = await shop()
    const first = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 990, customerName: 'Mini' })
    const again = await saveEstimate<Cart>(s.ctx, { id: null, name: 'Anu' }, { payload: { lines: [cart.lines[0]] }, total: 900, customerName: 'Mini K' }, first.id)
    expect(again).toMatchObject({ id: first.id, number: 'E-0001', total: 900, itemCount: 1, customerName: 'Mini K', userName: 'Anu', status: 'open' })
    expect((await listEstimates(s.ctx)).length).toBe(1)
    await cancelEstimate(s.ctx, s.admin, first.id)
    await expect(saveEstimate(s.ctx, s.admin, { payload: cart, total: 1 }, first.id)).rejects.toThrow('This estimate is already billed or cancelled. It cannot be changed.')
    await expect(saveEstimate(s.ctx, s.admin, { payload: cart, total: 1 }, 'nothing')).rejects.toThrow('This estimate no longer exists.')
  })

  it('lists by view and search, and flags the expired ones by the local day', async () => {
    const s = await shop()
    const open = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 990, customerName: 'Mini', customerPhone: '9447011111' })
    const short = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 500, customerId: s.latha, validUntil: '2026-12-29' })
    const billed = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 450, customerName: 'Rema', validUntil: '2026-12-29' })
    const gone = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 100, customerName: 'Gita', validUntil: '2026-12-29' })
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    await markEstimateBilled(s.ctx, s.admin, billed.id, bill.id)
    await cancelEstimate(s.ctx, s.admin, gone.id)
    const numbers = async (query: Parameters<typeof listEstimates>[1]) => (await listEstimates(s.ctx, query)).map((e) => e.number)
    expect(await numbers({ view: 'open' })).toEqual(['E-0002', 'E-0001'])
    expect(await numbers({ view: 'billed' })).toEqual(['E-0003'])
    expect(await numbers({ view: 'all' })).toEqual(['E-0004', 'E-0003', 'E-0002', 'E-0001'])
    expect(await numbers({ search: 'mini' })).toEqual(['E-0001'])
    expect(await numbers({ search: '98470' })).toEqual(['E-0002'])
    expect(await numbers({ search: 'E-0003' })).toEqual(['E-0003'])
    expect(await numbers({ search: '4' })).toEqual(['E-0004'])
    expect(await numbers({ view: 'open', search: 'rema' })).toEqual([])
    expect(await numbers({ limit: 2 })).toEqual(['E-0004', 'E-0003'])
    // Good until today is still good today.
    expect((await listEstimates(s.ctx)).map((e) => e.expired)).toEqual([false, false, false, false])
    s.wait(DAY_MS)
    // Tomorrow the open one has run out; billed and cancelled ones are never "expired".
    expect((await listEstimates(s.ctx)).map((e) => [e.number, e.expired])).toEqual([['E-0004', false], ['E-0003', false], ['E-0002', true], ['E-0001', false]])
    expect((await getEstimate(s.ctx, short.id))?.expired).toBe(true)
    expect((await getEstimate(s.ctx, open.id))?.expired).toBe(false)
  })

  it('is marked billed once, and only while open', async () => {
    const s = await shop()
    const estimate = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 450 })
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    await markEstimateBilled(s.ctx, s.admin, estimate.id, bill.id)
    const read = await getEstimate(s.ctx, estimate.id)
    expect(read).toMatchObject({ status: 'billed', invoiceId: bill.id })
    expect(read?.billedAt).toMatch(/^2026-12-/)
    await expect(markEstimateBilled(s.ctx, s.admin, estimate.id, bill.id)).rejects.toThrow('This estimate was already made into a bill.')
    await expect(cancelEstimate(s.ctx, s.admin, estimate.id)).rejects.toThrow('This estimate was made into a bill. Cancel the bill instead.')
    await expect(saveEstimate(s.ctx, s.admin, { payload: cart, total: 1 }, estimate.id)).rejects.toThrow('This estimate is already billed or cancelled. It cannot be changed.')
    const other = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 450 })
    await cancelEstimate(s.ctx, s.admin, other.id)
    await expect(markEstimateBilled(s.ctx, s.admin, other.id, bill.id)).rejects.toThrow('A cancelled estimate cannot be made into a bill.')
    expect((await searchActivity(s.ctx, { area: 'estimate:billed' })).length).toBe(1)
  })

  it('moves no stock and no money', async () => {
    const s = await shop()
    const bill = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }], paymentMethod: 'cash' })
    const before = await moneyRows(s.ctx)
    const one = await saveEstimate(s.ctx, s.admin, { payload: { lines: [{ productId: s.kurti, name: 'Kurti Blue M', unitPrice: 450, quantity: 50 }] }, total: 22500, customerId: s.latha })
    await saveEstimate(s.ctx, s.admin, { payload: cart, total: 100, customerId: s.latha }, one.id)
    const two = await saveEstimate(s.ctx, s.admin, { payload: cart, total: 990 })
    await cancelEstimate(s.ctx, s.admin, two.id, 'No')
    await markEstimateBilled(s.ctx, s.admin, one.id, bill.id)
    expect(await moneyRows(s.ctx)).toEqual(before)
    expect(await stockOf(s.ctx, s.kurti)).toBe(9)
    expect((await s.ctx.db.get<{ total: number }>('SELECT total FROM customer_balances WHERE customer_id = ?', [s.latha]))?.total ?? 0).toBe(0)
  })
})
