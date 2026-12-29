import { describe, expect, it } from 'vitest'
import { gstinCheckChar } from '@shop/core/gstin'
import {
  cancelSupplierPayment, checkTotals, createCategory, createProduct, createSupplier, deleteSupplier, getSupplier, listSupplierPayments, listSuppliers, localDay, newId, paySupplier, savePurchase, searchActivity,
  shopContext, supplierBalance, supplierLedger, supplierOpenPurchases, suppliersDue, supplierTotals, updateSupplier, Users,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

const DAY = 86_400_000

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashier: Actor = { id: await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' }), name: 'Anu' }
  const manager: Actor = { id: await users.createUser(admin, { username: 'manu', fullName: 'Manu', password: 'manager-pass-1', role: 'Manager' }), name: 'Manu' }
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti Blue M', categoryId: dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1' })
  const openTill = async () => {
    const id = newId()
    const at = ctx.now().toISOString()
    await ctx.db.run("INSERT INTO cash_sessions (id, status, opened_at, created_at, updated_at, device_id) VALUES (?, 'open', ?, ?, ?, ?)", [id, at, at, at, ctx.device.id])
    return id
  }
  return { ctx, admin, cashier, manager, kurti, openTill, wait: (ms: number) => { clock += ms } }
}

const gstin = (first14: string) => first14 + gstinCheckChar(first14)

describe('suppliers', () => {
  it('adds a supplier, with what was already owed as an opening row', async () => {
    const s = await shop()
    const id = await createSupplier(s.ctx, s.admin, { name: ' Kochi Textiles ', contactPerson: 'Rafi', phone: '0484 2345678', gstin: gstin('32ABCDE1234F1Z').toLowerCase(), paymentDays: 30, openingBalance: 1500.5 })
    expect(await getSupplier(s.ctx, id)).toEqual({ id, name: 'Kochi Textiles', contactPerson: 'Rafi', phone: '0484 2345678', email: null, address: null, gstin: gstin('32ABCDE1234F1Z'), paymentDays: 30, active: true, balance: 1500.5 })
    expect(await supplierLedger(s.ctx, id)).toMatchObject([{ kind: 'opening', amount: 1500.5, balance: 1500.5, paymentId: null }])
    const plain = await createSupplier(s.ctx, s.admin, { name: 'Anil Traders' })
    expect(await getSupplier(s.ctx, plain)).toMatchObject({ balance: 0, paymentDays: 0, gstin: null })
    expect(await supplierLedger(s.ctx, plain)).toEqual([])
    expect((await searchActivity(s.ctx, { area: 'supplier:create' })).length).toBe(2)
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('refuses a supplier without a name, with a name already saved, or with wrong details', async () => {
    const s = await shop()
    await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles' })
    await expect(createSupplier(s.ctx, s.admin, { name: '  ' })).rejects.toThrow("Enter the supplier's name.")
    await expect(createSupplier(s.ctx, s.admin, { name: 'kochi textiles' })).rejects.toThrow('A supplier named kochi textiles is already saved.')
    await expect(createSupplier(s.ctx, s.admin, { name: 'A', gstin: '32ABCDE1234F1Z0' })).rejects.toThrow('The GST number is not right.')
    await expect(createSupplier(s.ctx, s.admin, { name: 'A', paymentDays: 400 })).rejects.toThrow('Days to pay must be between 0 and 365.')
    await expect(createSupplier(s.ctx, s.admin, { name: 'A', phone: 'call me' })).rejects.toThrow('The phone number can have only digits')
    await expect(createSupplier(s.ctx, s.admin, { name: 'A', openingBalance: -5 })).rejects.toThrow('The amount already owed cannot be below zero.')
    expect((await listSuppliers(s.ctx)).map((x) => x.name)).toEqual(['Kochi Textiles'])
  })

  it('changes a supplier, and lists, finds and sorts them', async () => {
    const s = await shop()
    const kochi = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles', phone: '9847012345', openingBalance: 200 })
    const anil = await createSupplier(s.ctx, s.admin, { name: 'Anil Traders', contactPerson: 'Anil', openingBalance: 900 })
    const zed = await createSupplier(s.ctx, s.admin, { name: 'Zed Laces' })
    await updateSupplier(s.ctx, s.admin, kochi, { name: 'Kochi Textiles Ltd', paymentDays: 15, phone: '' })
    expect(await getSupplier(s.ctx, kochi)).toMatchObject({ name: 'Kochi Textiles Ltd', paymentDays: 15, phone: null, balance: 200 })
    await expect(updateSupplier(s.ctx, s.admin, kochi, { name: 'Anil Traders' })).rejects.toThrow('already saved')
    await expect(updateSupplier(s.ctx, s.admin, kochi, { name: '' })).rejects.toThrow("Enter the supplier's name.")
    await expect(updateSupplier(s.ctx, s.admin, newId(), { name: 'X' })).rejects.toThrow('This supplier no longer exists.')
    expect((await listSuppliers(s.ctx)).map((x) => x.name)).toEqual(['Anil Traders', 'Kochi Textiles Ltd', 'Zed Laces'])
    expect((await listSuppliers(s.ctx, { owing: true, sort: 'owed' })).map((x) => x.id)).toEqual([anil, kochi])
    expect((await listSuppliers(s.ctx, { search: 'anil' })).map((x) => x.id)).toEqual([anil])
    expect((await listSuppliers(s.ctx, { search: '100%' }))).toEqual([])
    await updateSupplier(s.ctx, s.admin, zed, { active: false })
    expect((await listSuppliers(s.ctx)).map((x) => x.id)).not.toContain(zed)
    expect((await listSuppliers(s.ctx, { includeInactive: true })).map((x) => x.id)).toContain(zed)
  })

  it('removes a supplier only when no money is owed either way', async () => {
    const s = await shop()
    const kochi = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles', openingBalance: 200 })
    await expect(deleteSupplier(s.ctx, s.admin, kochi)).rejects.toThrow('The shop still owes Kochi Textiles ₹200.00. Pay it first.')
    await paySupplier(s.ctx, s.admin, kochi, { amount: 200, method: 'upi' })
    await deleteSupplier(s.ctx, s.admin, kochi)
    expect(await getSupplier(s.ctx, kochi)).toBeNull()
    expect(await listSuppliers(s.ctx, { includeInactive: true })).toEqual([])
    // Nothing was really removed: the row and its ledger are still there.
    expect((await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM suppliers'))?.n).toBe(1)
    expect((await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM supplier_ledger WHERE supplier_id = ?', [kochi]))?.n).toBe(2)
    await expect(deleteSupplier(s.ctx, s.admin, kochi)).rejects.toThrow('This supplier no longer exists.')
    // The supplier owes the shop: a minus balance.
    const anil = await createSupplier(s.ctx, s.admin, { name: 'Anil Traders' })
    await s.ctx.db.run("INSERT INTO supplier_ledger (id, supplier_id, amount_paise, kind, at, created_at, updated_at, device_id) VALUES (?, ?, -5000, 'return', ?, ?, ?, ?)", [newId(), anil, 'x', 'x', 'x', s.ctx.device.id])
    await expect(deleteSupplier(s.ctx, s.admin, anil)).rejects.toThrow('Anil Traders still owes the shop ₹50.00. Settle it first.')
    // The name of a removed supplier is free again.
    await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles' })
  })
})

describe('paying a supplier', () => {
  it('takes the payment off what is owed and keeps it for the cash register', async () => {
    const s = await shop()
    const kochi = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles', openingBalance: 1000 })
    const noTill = await paySupplier(s.ctx, s.cashier, kochi, { amount: 100, method: 'cash' })
    expect(noTill.balance).toBe(900)
    const till = await s.openTill()
    const cash = await paySupplier(s.ctx, s.cashier, kochi, { amount: 250.5, method: 'cash', note: 'to the van driver' })
    const upi = await paySupplier(s.ctx, s.admin, kochi, { amount: 300, method: 'upi', reference: 'UTR77' })
    expect(upi.balance).toBe(349.5)
    expect(await supplierBalance(s.ctx, kochi)).toBe(349.5)
    const rows = await s.ctx.db.all<{ id: string; amount_paise: number; method: string; cash_session_id: string | null; ledger_id: string; reference: string | null; user_id: string }>('SELECT id, amount_paise, method, cash_session_id, ledger_id, reference, user_id FROM supplier_payments ORDER BY at')
    expect(rows.map((r) => [r.amount_paise, r.method, r.cash_session_id, r.reference])).toEqual([[10000, 'cash', null, null], [25050, 'cash', till, null], [30000, 'upi', null, 'UTR77']])
    expect(rows[1].user_id).toBe(s.cashier.id)
    const ledger = await supplierLedger(s.ctx, kochi)
    expect(ledger.map((l) => [l.kind, l.amount, l.balance, l.method])).toEqual([['payment', -300, 349.5, 'upi'], ['payment', -250.5, 649.5, 'cash'], ['payment', -100, 900, 'cash'], ['opening', 1000, 1000, null]])
    expect(ledger[1]).toMatchObject({ paymentId: cash.id, note: 'to the van driver' })
    expect(ledger[1].id).toBe(rows[1].ledger_id)
    const list = await listSupplierPayments(s.ctx, { supplierId: kochi })
    expect(list.map((p) => p.amount)).toEqual([300, 250.5, 100])
    expect(list[1]).toMatchObject({ supplierName: 'Kochi Textiles', method: 'cash', cashSessionId: till, cancelled: false, purchaseId: null })
    const today = localDay(s.ctx.now())
    expect((await listSupplierPayments(s.ctx, { from: today, to: today })).length).toBe(3)
    expect(await listSupplierPayments(s.ctx, { from: '2027-01-05' })).toEqual([])
    expect((await searchActivity(s.ctx, { area: 'supplier:payment', importantOnly: true })).length).toBe(3)
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('refuses a payment that is wrong', async () => {
    const s = await shop()
    const kochi = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles', openingBalance: 1000 })
    await expect(paySupplier(s.ctx, s.admin, kochi, { amount: 0, method: 'cash' })).rejects.toThrow('Enter the amount paid.')
    await expect(paySupplier(s.ctx, s.admin, kochi, { amount: Number.NaN, method: 'cash' })).rejects.toThrow('Enter the amount paid.')
    await expect(paySupplier(s.ctx, s.admin, kochi, { amount: 10, method: 'gold' })).rejects.toThrow('Choose how it was paid.')
    await expect(paySupplier(s.ctx, s.admin, kochi, { amount: 1000.01, method: 'cash' })).rejects.toThrow('₹1000.01 is more than the shop owes Kochi Textiles (₹1000.00).')
    await expect(paySupplier(s.ctx, s.admin, newId(), { amount: 10, method: 'cash' })).rejects.toThrow('This supplier no longer exists.')
    expect(await supplierBalance(s.ctx, kochi)).toBe(1000)
    expect(await listSupplierPayments(s.ctx)).toEqual([])
  })

  it('takes back a payment entered by mistake with an opposite row, once, by a Manager', async () => {
    const s = await shop()
    const kochi = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles', openingBalance: 1000 })
    const till = await s.openTill()
    const paid = await paySupplier(s.ctx, s.cashier, kochi, { amount: 400, method: 'cash' })
    await expect(cancelSupplierPayment(s.ctx, s.cashier, paid.id, 'typed twice')).rejects.toThrow('Only a Manager or the owner can cancel a payment to a supplier.')
    await expect(cancelSupplierPayment(s.ctx, s.manager, paid.id, ' ')).rejects.toThrow('Write the reason.')
    expect(await cancelSupplierPayment(s.ctx, s.manager, paid.id, 'typed twice')).toBe(1000)
    await expect(cancelSupplierPayment(s.ctx, s.manager, paid.id, 'again')).rejects.toThrow('This payment is already cancelled.')
    const list = await listSupplierPayments(s.ctx)
    expect(list.map((p) => [p.amount, p.cancelled, p.reversesId, p.cashSessionId])).toEqual([[-400, false, paid.id, till], [400, true, null, till]])
    // The row that took it back is not a payment that can be cancelled.
    await expect(cancelSupplierPayment(s.ctx, s.manager, list[0].id, 'x')).rejects.toThrow('This payment no longer exists.')
    const ledger = await supplierLedger(s.ctx, kochi)
    expect(ledger.map((l) => [l.kind, l.amount, l.balance])).toEqual([['payment', 400, 1000], ['payment', -400, 600], ['opening', 1000, 1000]])
    expect(ledger[0].note).toBe('Cancelled: typed twice')
    expect(ledger.map((l) => l.paymentCancelled)).toEqual([false, true, false])
    expect((await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM supplier_ledger'))?.n).toBe(3)
    expect((await searchActivity(s.ctx, { area: 'supplier:payment_cancel' }))[0]).toMatchObject({ important: true, userName: 'Manu' })
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('does not take back, on its own, money paid with a purchase', async () => {
    const s = await shop()
    const kochi = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles' })
    await savePurchase(s.ctx, s.admin, { supplierId: kochi, lines: [{ productId: s.kurti, quantity: 1, cost: 100 }], amountPaid: 50, paymentMethod: 'cash' })
    const [payment] = await listSupplierPayments(s.ctx)
    await expect(cancelSupplierPayment(s.ctx, s.admin, payment.id, 'x')).rejects.toThrow('This payment was made with a purchase. Cancel the purchase instead.')
  })
})

describe('what the shop owes', () => {
  it('sets payments against the oldest bill first', async () => {
    const s = await shop()
    const kochi = await createSupplier(s.ctx, s.admin, { name: 'Kochi Textiles', openingBalance: 500 })
    const day = localDay(s.ctx.now())
    const first = await savePurchase(s.ctx, s.admin, { supplierId: kochi, billNumber: 'KT-1', lines: [{ productId: s.kurti, quantity: 2, cost: 100 }] })
    const second = await savePurchase(s.ctx, s.admin, { supplierId: kochi, billNumber: 'KT-2', lines: [{ productId: s.kurti, quantity: 4, cost: 100 }], amountPaid: 20, paymentMethod: 'upi' })
    expect(await supplierOpenPurchases(s.ctx, kochi)).toEqual([
      { purchaseId: null, billNumber: null, date: day, amount: 500, due: 480 },
      { purchaseId: first.id, billNumber: 'KT-1', date: day, amount: 210, due: 210 },
      { purchaseId: second.id, billNumber: 'KT-2', date: day, amount: 420, due: 420 },
    ])
    await paySupplier(s.ctx, s.admin, kochi, { amount: 600, method: 'bank' })
    expect(await supplierOpenPurchases(s.ctx, kochi)).toEqual([
      { purchaseId: first.id, billNumber: 'KT-1', date: day, amount: 210, due: 90 },
      { purchaseId: second.id, billNumber: 'KT-2', date: day, amount: 420, due: 420 },
    ])
    expect(await supplierBalance(s.ctx, kochi)).toBe(510)
    await paySupplier(s.ctx, s.admin, kochi, { amount: 510, method: 'cheque', reference: '000123' })
    expect(await supplierOpenPurchases(s.ctx, kochi)).toEqual([])
    const ledger = await supplierLedger(s.ctx, kochi)
    expect(ledger.find((l) => l.purchaseId === second.id && l.kind === 'purchase')).toMatchObject({ billNumber: 'KT-2', amount: 420 })
    expect(ledger[0].balance).toBe(0)
  })

  it('tells which suppliers are late and which fall due this week', async () => {
    const s = await shop()
    const late = await createSupplier(s.ctx, s.admin, { name: 'Late Laces', paymentDays: 7 })
    const soon = await createSupplier(s.ctx, s.admin, { name: 'Soon Silks', paymentDays: 12 })
    const far = await createSupplier(s.ctx, s.admin, { name: 'Far Fabrics', paymentDays: 60 })
    const none = await createSupplier(s.ctx, s.admin, { name: 'No Terms' })
    await createSupplier(s.ctx, s.admin, { name: 'Old Debt', paymentDays: 30, openingBalance: 75 })
    await createSupplier(s.ctx, s.admin, { name: 'Paid Up', paymentDays: 7 })
    for (const supplierId of [late, soon, far, none]) await savePurchase(s.ctx, s.admin, { supplierId, lines: [{ productId: s.kurti, quantity: 1, cost: 100, gstRate: 0 }] })
    s.wait(10 * DAY)
    const due = await suppliersDue(s.ctx)
    expect(due.map((d) => [d.name, d.state, d.days, d.balance])).toEqual([
      ['Late Laces', 'late', -3, 100], ['Old Debt', 'late', 0, 75], ['Soon Silks', 'soon', 2, 100], ['Far Fabrics', 'ok', 50, 100], ['No Terms', 'no-terms', null, 100],
    ])
    expect(due[1].oldest).toBe('opening')
    expect(await supplierTotals(s.ctx)).toEqual({ suppliers: 6, owing: 5, owed: 475, owedToShop: 0, overdue: 175, overdueCount: 2, dueThisWeek: 100, dueThisWeekCount: 1 })
    await paySupplier(s.ctx, s.admin, late, { amount: 100, method: 'cash' })
    expect((await suppliersDue(s.ctx)).map((d) => d.supplierId)).not.toContain(late)
    expect(await supplierTotals(s.ctx)).toMatchObject({ owing: 4, owed: 375, overdue: 75, overdueCount: 1 })
  })
})
