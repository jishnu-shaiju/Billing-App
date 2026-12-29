import { describe, expect, it } from 'vitest'
import {
  cancelBill, cashDaySummary, createCategory, createCustomer, createOffer, createProduct, customerPoints, customersWithPoints, findVoucher, getBill, getVoucher, issueVouchers, listVouchers, localDay, openCashDay,
  pointsHistory, salesTotals, saleRules, saveBill, saveSettings, searchActivity, shopContext, takeBackPointsForReturn, Users, voidVoucher, voucherHistory, voucherSalesOfDay, vouchersOutstanding, workOutSale,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const cashier: Actor = { id: cashierId, name: 'Anu' }
  // 2 points for every ₹100; a point is worth 50 paise; at least 10 points at a time.
  await saveSettings(ctx, admin, { roundOff: false, loyaltyEnabled: true, loyaltyEarnPer100: 2, loyaltyPointValue: 0.5, loyaltyMinRedeem: 10 })
  const grocery = await createCategory(ctx, admin, { name: 'Grocery' })
  const tea = await createProduct(ctx, admin, { name: 'Tea', categoryId: grocery, sellingPrice: 120, purchasePrice: 90, gstRate: 5, openingStock: 500, barcode: 'TE' })
  const latha = await createCustomer(ctx, admin, { name: 'Latha', phone: '98470 12345' })
  const sell = (quantity: number, extra: Partial<Parameters<typeof saveBill>[2]> = {}, by: Actor = cashier) =>
    saveBill(ctx, by, { lines: [{ productId: tea, quantity, unitPrice: 120 }], paymentMethod: 'cash', ...extra })
  return { ctx, users, admin, cashier, cashierId, grocery, tea, latha, sell, today: () => localDay(ctx.now()), wait: (ms: number) => { clock += ms } }
}

describe('loyalty points', () => {
  it('earns points on a bill with a customer, on what the bill comes to', async () => {
    const s = await shop()
    // ₹1,199.99 would earn 23, not 24: points are whole and rounded down.
    const bill = await s.sell(10, { customerId: s.latha })
    expect(bill.loyalty).toEqual({ redeemed: 0, discount: 0, earned: 24, balance: 24 })
    expect(await customerPoints(s.ctx, s.latha)).toBe(24)
    const short = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.tea, quantity: 10, unitPrice: 120, discount: 0.01 }], paymentMethod: 'cash', customerId: s.latha })
    expect(short.loyalty!.earned).toBe(23)
    // A walk-in bill earns nothing and has nothing to say about points.
    const walkIn = await s.sell(10)
    expect(walkIn.loyalty).toBeNull()
    expect(await s.ctx.db.get('SELECT loyalty_earned, loyalty_redeemed, loyalty_discount_paise FROM invoices WHERE id = ?', [bill.id])).toEqual({ loyalty_earned: 24, loyalty_redeemed: 0, loyalty_discount_paise: 0 })
    expect(await customersWithPoints(s.ctx)).toEqual([{ customerId: s.latha, name: 'Latha', phone: '9847012345', points: 47 }])
  })

  it('earns nothing while loyalty is switched off', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { loyaltyEnabled: false })
    expect((await s.sell(10, { customerId: s.latha })).loyalty).toBeNull()
    expect(await customerPoints(s.ctx, s.latha)).toBe(0)
    await expect(s.sell(1, { customerId: s.latha, redeemPoints: 10 })).rejects.toThrow('Loyalty points are switched off.')
  })

  it('uses points as rupees off the bill, and earns on what is left', async () => {
    const s = await shop()
    await s.sell(25, { customerId: s.latha })
    expect(await customerPoints(s.ctx, s.latha)).toBe(60)
    // 40 points are ₹20: the bill of ₹240 comes to ₹220, which earns 4.
    const bill = await s.sell(2, { customerId: s.latha, redeemPoints: 40 })
    expect(bill).toMatchObject({ total: 220, discount: 20, received: 220 })
    expect(bill.loyalty).toEqual({ redeemed: 40, discount: 20, earned: 4, balance: 24 })
    // GST is on what was paid: 220 at 5% inside.
    expect(bill.tax).toBe(10.48)
    expect(await s.ctx.db.get('SELECT loyalty_earned, loyalty_redeemed, loyalty_discount_paise, discount_paise FROM invoices WHERE id = ?', [bill.id])).toEqual({ loyalty_earned: 4, loyalty_redeemed: 40, loyalty_discount_paise: 2000, discount_paise: 2000 })
    expect((await getBill(s.ctx, bill.id))!.loyalty).toEqual(bill.loyalty)
    // Points are not a discount a Cashier needs a Manager for: this one was saved by a Cashier.
    const history = await pointsHistory(s.ctx, s.latha)
    expect(history.map((entry) => [entry.kind, entry.points, entry.billNumber])).toEqual([['earn', 4, bill.number], ['redeem', -40, bill.number], ['earn', 60, 'INV-A-2627-00001']])
  })

  it('checks points before using them', async () => {
    const s = await shop()
    await s.sell(25, { customerId: s.latha })
    await expect(s.sell(1, { redeemPoints: 10 })).rejects.toThrow('Choose the customer to use loyalty points.')
    await expect(s.sell(1, { customerId: s.latha, redeemPoints: 61 })).rejects.toThrow('The customer has only 60 points.')
    await expect(s.sell(1, { customerId: s.latha, redeemPoints: 5 })).rejects.toThrow('At least 10 points must be used at a time.')
    await expect(s.sell(1, { customerId: s.latha, redeemPoints: 2.5 })).rejects.toThrow('Points to use must be a whole number.')
    // 60 points are ₹30, more than a bill of ₹24.
    await expect(saveBill(s.ctx, s.admin, { lines: [{ productId: s.tea, quantity: 0.2, unitPrice: 120 }], paymentMethod: 'cash', customerId: s.latha, redeemPoints: 60 })).rejects.toThrow('The points are worth more than the bill. Use fewer points.')
    expect(await customerPoints(s.ctx, s.latha)).toBe(60)
    // "Max" on the screen: as many as the customer has, never worth more than the bill, never under the least.
    const rules = await saleRules(s.ctx)
    const most = (quantity: number, pointsAvailable: number) => workOutSale({ lines: [{ productId: s.tea, quantity, unitPrice: 120 }], at: s.ctx.now(), member: true, pointsAvailable }, rules).maxRedeem
    expect(most(2, 60)).toBe(60)
    expect(most(0.2, 60)).toBe(48)
    expect(most(2, 9)).toBe(0)
    expect(workOutSale({ lines: [{ productId: s.tea, quantity: 2, unitPrice: 120 }], at: s.ctx.now(), member: false, pointsAvailable: 60 }, rules).maxRedeem).toBe(0)
  })

  it('cannot spend the same points twice', async () => {
    const s = await shop()
    await s.sell(25, { customerId: s.latha })
    await s.sell(2, { customerId: s.latha, redeemPoints: 60 })
    // 60 used, 4 earned on ₹210.
    expect(await customerPoints(s.ctx, s.latha)).toBe(4)
    await expect(s.sell(2, { customerId: s.latha, redeemPoints: 60 })).rejects.toThrow('The customer has only 4 points.')
  })

  it('takes back what a cancelled bill earned and gives back what it used', async () => {
    const s = await shop()
    await s.sell(25, { customerId: s.latha })
    const bill = await s.sell(2, { customerId: s.latha, redeemPoints: 40 })
    expect(await customerPoints(s.ctx, s.latha)).toBe(24)
    await cancelBill(s.ctx, s.admin, bill.id, 'Wrong customer')
    // 40 used come back, 4 earned go: 36 more than before the cancel.
    expect(await customerPoints(s.ctx, s.latha)).toBe(60)
    expect((await pointsHistory(s.ctx, s.latha))[0]).toMatchObject({ kind: 'reverse', points: 36, billNumber: bill.number, note: 'Wrong customer' })
    expect((await searchActivity(s.ctx, { area: 'bill' })).find((entry) => entry.action === 'bill:cancel')!.details).toMatchObject({ pointsChange: 36 })
  })

  it('never takes a customer below zero points when a bill is cancelled after its points were spent', async () => {
    const s = await shop()
    const first = await s.sell(25, { customerId: s.latha })
    await s.sell(2, { customerId: s.latha, redeemPoints: 50 })
    // 60 earned, 50 used, 4 earned on ₹215: 14 left. The first bill earned 60, but only 14 are there to take.
    expect(await customerPoints(s.ctx, s.latha)).toBe(14)
    await cancelBill(s.ctx, s.admin, first.id, 'Mistake')
    expect(await customerPoints(s.ctx, s.latha)).toBe(0)
    expect((await pointsHistory(s.ctx, s.latha))[0]).toMatchObject({ kind: 'reverse', points: -14 })
  })

  it('takes back the points of items that come back, in step with what was returned', async () => {
    const s = await shop()
    const bill = await s.sell(10, { customerId: s.latha })
    expect(await customerPoints(s.ctx, s.latha)).toBe(24)
    // Half of the bill returned: half of the 24 points.
    expect(await takeBackPointsForReturn(s.ctx, s.admin, { invoiceId: bill.id, returnId: 'r1', returnedTotalSoFar: 600 })).toBe(12)
    // Another quarter: 18 in all so far, so 6 more now.
    expect(await takeBackPointsForReturn(s.ctx, s.admin, { invoiceId: bill.id, returnId: 'r2', returnedTotalSoFar: 900 })).toBe(6)
    expect(await takeBackPointsForReturn(s.ctx, s.admin, { invoiceId: bill.id, returnId: 'r3', returnedTotalSoFar: 1200 })).toBe(6)
    expect(await takeBackPointsForReturn(s.ctx, s.admin, { invoiceId: bill.id, returnId: 'r4', returnedTotalSoFar: 1200 })).toBe(0)
    expect(await customerPoints(s.ctx, s.latha)).toBe(0)
    expect((await pointsHistory(s.ctx, s.latha)).filter((entry) => entry.kind === 'return').map((entry) => [entry.points, entry.returnId])).toEqual([[-6, 'r3'], [-6, 'r2'], [-12, 'r1']])
  })

  it('keeps points as rows that cannot be changed or removed', async () => {
    const s = await shop()
    await s.sell(25, { customerId: s.latha })
    await expect(s.ctx.db.run('UPDATE loyalty_ledger SET points = 9999')).rejects.toThrow(/never changed/)
    await expect(s.ctx.db.run('DELETE FROM loyalty_ledger')).rejects.toThrow(/never deleted/)
    expect(await customerPoints(s.ctx, s.latha)).toBe(60)
  })

  it('works with an offer on the same bill: offer first, then points, then earning', async () => {
    const s = await shop()
    await s.sell(25, { customerId: s.latha })
    await createOffer(s.ctx, s.admin, { name: 'Tea 10%', kind: 'percent', productId: s.tea, value: 10 })
    // 5 teas: 600 less 60 (offer) less 30 (60 points) = 510, which earns 10.
    const bill = await s.sell(5, { customerId: s.latha, redeemPoints: 60 })
    expect(bill).toMatchObject({ total: 510, discount: 90 })
    expect(bill.lines[0]).toMatchObject({ offerName: 'Tea 10%', offerDiscount: 60, discount: 60 })
    expect(bill.loyalty).toEqual({ redeemed: 60, discount: 30, earned: 10, balance: 10 })
  })
})

describe('gift vouchers', () => {
  // Codes are made from numbers picked one after another, so each call makes different, known codes.
  const picker = () => {
    let n = 0
    return (max: number) => (n++ * 7) % max
  }

  it('issues many at once, each with its own code and its full value', async () => {
    const s = await shop()
    const made = await issueVouchers(s.ctx, s.admin, { amount: 500, count: 3, paidMethod: 'cash', expiresOn: '2027-12-31', customerId: s.latha, note: 'Onam gift' }, picker())
    expect(made).toHaveLength(3)
    expect(new Set(made.map((v) => v.code)).size).toBe(3)
    for (const voucher of made) {
      expect(voucher.code).toMatch(/^GV-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
      expect(voucher).toMatchObject({ amount: 500, balance: 500, paidMethod: 'cash', expiresOn: '2027-12-31', customerName: 'Latha', note: 'Onam gift', status: 'active', issuedBy: 'Sneha', uses: 0 })
    }
    expect((await listVouchers(s.ctx)).map((v) => v.id).sort()).toEqual(made.map((v) => v.id).sort())
    // Typed loosely, the code is still found.
    expect((await findVoucher(s.ctx, made[0].code.toLowerCase().replace(/-/g, ' ')))!.id).toBe(made[0].id)
    expect(await findVoucher(s.ctx, 'GV-0000-0000')).toBeNull()
    expect(await vouchersOutstanding(s.ctx)).toEqual({ count: 3, value: 1500 })
    expect((await searchActivity(s.ctx, { area: 'vouchers' }))[0]).toMatchObject({ action: 'vouchers:issue', important: true })
  })

  it('checks what is issued and who issues it', async () => {
    const s = await shop()
    const issue = (input: Partial<Parameters<typeof issueVouchers>[2]>, by: Actor = s.admin) => issueVouchers(s.ctx, by, { amount: 500, paidMethod: 'cash', ...input })
    await expect(issue({ amount: 5 })).rejects.toThrow('The voucher value must be from ₹10 to ₹50000.')
    await expect(issue({ count: 51 })).rejects.toThrow('Issue 1 to 50 vouchers at a time.')
    await expect(issue({ paidMethod: 'cheque' as never })).rejects.toThrow('Choose how the voucher was paid for.')
    await expect(issue({ expiresOn: '2026-02-31' })).rejects.toThrow('The last day is not a valid date.')
    await expect(issue({ expiresOn: '2026-01-01' })).rejects.toThrow('The last day is in the past.')
    await expect(issue({ customerId: 'gone' })).rejects.toThrow('This customer no longer exists.')
    await expect(issue({}, s.cashier)).rejects.toThrow('Only a Manager or someone given "Offers" can do this.')
    await s.users.setPermissions(s.admin, s.cashierId, ['offers'])
    await expect(issue({ paidMethod: 'free' }, s.cashier)).rejects.toThrow("A free voucher needs a Manager's approval.")
    expect(await issue({}, s.cashier)).toHaveLength(1)
    expect(await listVouchers(s.ctx)).toHaveLength(1)
  })

  it('counts the money taken for vouchers in the register day, by how it was paid', async () => {
    const s = await shop()
    const day = await openCashDay(s.ctx, s.admin, { openingCash: 1000 })
    await issueVouchers(s.ctx, s.admin, { amount: 500, count: 2, paidMethod: 'cash' })
    await issueVouchers(s.ctx, s.admin, { amount: 250, paidMethod: 'upi' })
    await issueVouchers(s.ctx, s.admin, { amount: 100, paidMethod: 'free' })
    expect(await voucherSalesOfDay(s.ctx, day.id)).toEqual({ cash: 1000, upi: 250 })
    // Paying a bill with a voucher is not cash in the drawer.
    const [voucher] = await issueVouchers(s.ctx, s.admin, { amount: 300, paidMethod: 'card' })
    const bill = await s.sell(2, { voucher: { code: voucher.code, amount: 240 } })
    expect(bill.payments).toEqual([{ method: 'voucher', amount: 240, reference: voucher.code, at: bill.payments[0].at }])
    const summary = await cashDaySummary(s.ctx, day.id)
    expect(summary!.salesByMethod).toEqual({ voucher: 240 })
  })

  it('pays a bill, part of a bill, and keeps what is left on the voucher', async () => {
    const s = await shop()
    const [voucher] = await issueVouchers(s.ctx, s.admin, { amount: 500, paidMethod: 'cash' })
    // ₹360 bill: 300 from the voucher, the rest in cash, with change.
    const first = await s.sell(3, { voucher: { code: voucher.code, amount: 300 }, amountReceived: 100 })
    expect(first).toMatchObject({ total: 360, received: 360, change: 40, status: 'paid', paymentMethod: 'cash', tax: 17.14 })
    expect(first.payments.map((p) => [p.method, p.amount, p.reference])).toEqual([['cash', 60, null], ['voucher', 300, voucher.code]])
    expect((await getVoucher(s.ctx, voucher.id))!).toMatchObject({ balance: 200, status: 'active', uses: 1 })
    // Asked for more than the bill needs: only the bill is taken.
    const second = await s.sell(1, { voucher: { code: voucher.code, amount: 200 } })
    expect(second).toMatchObject({ total: 120, received: 120, change: 0, paymentMethod: 'voucher', status: 'paid' })
    expect((await getVoucher(s.ctx, voucher.id))!.balance).toBe(80)
    // More than is left: refused, and nothing is written.
    await expect(s.sell(1, { voucher: { code: voucher.code, amount: 120 } })).rejects.toThrow(`Voucher ${voucher.code} has only ₹80.00 left.`)
    expect((await getVoucher(s.ctx, voucher.id))!.balance).toBe(80)
    const third = await s.sell(1, { voucher: { code: voucher.code, amount: 80 } })
    expect(third.payments.map((p) => [p.method, p.amount])).toEqual([['cash', 40], ['voucher', 80]])
    // Nothing left: the voucher is used up and cannot go below zero.
    expect((await getVoucher(s.ctx, voucher.id))!).toMatchObject({ balance: 0, status: 'used', uses: 3 })
    await expect(s.sell(1, { voucher: { code: voucher.code, amount: 1 } })).rejects.toThrow(`Voucher ${voucher.code} has no balance left.`)
    expect((await s.ctx.db.get<{ left: number }>('SELECT SUM(value_paise) AS left FROM voucher_ledger WHERE voucher_id = ?', [voucher.id]))!.left).toBe(0)
    expect((await voucherHistory(s.ctx, voucher.id)).map((row) => [row.kind, row.amount, row.billNumber])).toEqual([['issue', 500, null], ['use', -300, first.number], ['use', -120, second.number], ['use', -80, third.number]])
    expect(await vouchersOutstanding(s.ctx)).toEqual({ count: 0, value: 0 })
    // A voucher is a payment, not a discount: sales and GST are the bills' full worth.
    expect(await salesTotals(s.ctx, s.today(), s.today())).toMatchObject({ bills: 3, total: 600, discount: 0, byMethod: { cash: 100, voucher: 500 } })
  })

  it('pays with a split, on credit and with points on the same bill', async () => {
    const s = await shop()
    const [voucher] = await issueVouchers(s.ctx, s.admin, { amount: 100, paidMethod: 'cash' })
    await s.sell(25, { customerId: s.latha })
    // ₹240 less ₹20 of points; 100 by voucher; 50 cash + 70 UPI.
    const bill = await s.sell(2, { customerId: s.latha, redeemPoints: 40, voucher: { code: voucher.code, amount: 100 }, paymentMethod: 'split', payments: [{ method: 'cash', amount: 50 }, { method: 'upi', amount: 70 }] })
    expect(bill).toMatchObject({ total: 220, received: 220, credit: 0, paymentMethod: 'split' })
    expect(bill.payments.map((p) => [p.method, p.amount])).toEqual([['cash', 50], ['upi', 70], ['voucher', 100]])
    const [other] = await issueVouchers(s.ctx, s.admin, { amount: 100, paidMethod: 'cash' })
    const onCredit = await s.sell(2, { customerId: s.latha, voucher: { code: other.code, amount: 100 }, paymentMethod: 'credit' })
    expect(onCredit).toMatchObject({ total: 240, received: 100, credit: 140, status: 'partial', paymentMethod: 'credit' })
  })

  it('refuses a voucher that is unknown, cancelled or past its last day', async () => {
    const s = await shop()
    await expect(s.sell(1, { voucher: { code: 'GV-AAAA-BBBB', amount: 50 } })).rejects.toThrow('No gift voucher has this code.')
    const [voucher, lost] = await issueVouchers(s.ctx, s.admin, { amount: 200, count: 2, paidMethod: 'cash', expiresOn: s.today() })
    await expect(s.sell(1, { voucher: { code: voucher.code, amount: 0 } })).rejects.toThrow('Enter the amount to take from the voucher.')
    await expect(voidVoucher(s.ctx, s.cashier, lost.id, 'Lost')).rejects.toThrow("Cancelling a voucher needs a Manager's approval.")
    await expect(voidVoucher(s.ctx, s.admin, lost.id, ' ')).rejects.toThrow('Write the reason.')
    await voidVoucher(s.ctx, s.admin, lost.id, 'Lost by the customer')
    await expect(voidVoucher(s.ctx, s.admin, lost.id, 'Again')).rejects.toThrow('This voucher is already cancelled.')
    expect(await getVoucher(s.ctx, lost.id)).toMatchObject({ status: 'void', voidReason: 'Lost by the customer', balance: 200 })
    await expect(s.sell(1, { voucher: { code: lost.code, amount: 50 } })).rejects.toThrow(`Voucher ${lost.code} was cancelled.`)
    expect(await vouchersOutstanding(s.ctx)).toEqual({ count: 1, value: 200 })
    // Good on its last day, not the day after.
    await s.sell(1, { voucher: { code: voucher.code, amount: 50 } })
    s.wait(86_400_000)
    await expect(s.sell(1, { voucher: { code: voucher.code, amount: 50 } })).rejects.toThrow(`Voucher ${voucher.code} expired on ${voucher.expiresOn}.`)
    expect(await getVoucher(s.ctx, voucher.id)).toMatchObject({ status: 'expired', balance: 150 })
  })

  it('puts the money back on the voucher when the bill is cancelled', async () => {
    const s = await shop()
    const [voucher] = await issueVouchers(s.ctx, s.admin, { amount: 500, paidMethod: 'cash' })
    const bill = await s.sell(3, { voucher: { code: voucher.code, amount: 300 } })
    expect((await getVoucher(s.ctx, voucher.id))!.balance).toBe(200)
    await cancelBill(s.ctx, s.admin, bill.id, 'Wrong items')
    expect((await getVoucher(s.ctx, voucher.id))!).toMatchObject({ balance: 500, status: 'active', uses: 1 })
    expect((await voucherHistory(s.ctx, voucher.id)).map((row) => [row.kind, row.amount])).toEqual([['issue', 500], ['use', -300], ['put_back', 300]])
    // The bill's payments are undone method by method; nothing is left counted as taken.
    expect((await salesTotals(s.ctx, s.today(), s.today())).byMethod).toEqual({})
    await expect(cancelBill(s.ctx, s.admin, bill.id, 'Again')).rejects.toThrow('This bill is already cancelled.')
    expect((await getVoucher(s.ctx, voucher.id))!.balance).toBe(500)
    // The whole value can be spent again.
    expect((await s.sell(5, { voucher: { code: voucher.code, amount: 500 } })).payments.map((p) => [p.method, p.amount])).toEqual([['cash', 100], ['voucher', 500]])
  })

  it('keeps the voucher rows as they were written', async () => {
    const s = await shop()
    await issueVouchers(s.ctx, s.admin, { amount: 500, paidMethod: 'cash' })
    await expect(s.ctx.db.run('UPDATE voucher_ledger SET value_paise = 999999')).rejects.toThrow(/never changed/)
    await expect(s.ctx.db.run('DELETE FROM voucher_ledger')).rejects.toThrow(/never deleted/)
  })
})
