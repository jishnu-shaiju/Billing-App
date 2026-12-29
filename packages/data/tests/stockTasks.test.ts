import { describe, expect, it } from 'vitest'
import {
  addBatch, addStockMovement, adjustStock, cancelStockCount, checkTotals, countSheet, countSheetHtml, createCategory, createProduct, deleteSeason, expiryReport, expiryWarnings, finishStockCount,
  flagShelfEmpty, getOpenStockCount, getProduct, getShelfExpiry, getStockCount, inTransaction, insertRow, listRepacks, listSeasons, listShelves, listStockCounts, listStockMovements, listStockTable,
  localDay, markCountSame, markShelvesRefilled, noteShelfExpiry, removeBatchesOf, reorderList, saveBill, saveRepack, saveSeason, saveSettings, saveStockEdits, searchActivity, setCountLine,
  SHELF_BATCH, shopContext, startStockCount, stockOf, stockTableTotals, supplierOrderText, undoRepack, unflagShelfEmpty, updateProduct, Users, wastageReport, writeOffStock,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

const DAY_MS = 86_400_000

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  const cashierId = await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'cashier-pass-1', role: 'Cashier' })
  const cashier: Actor = { id: cashierId, name: 'Anu' }
  await saveSettings(ctx, admin, { roundOff: false, storeName: 'Sneha Stores', phone: '0484 123456' })
  const grocery = await createCategory(ctx, admin, { name: 'Grocery' })
  const soaps = await createCategory(ctx, admin, { name: 'Soaps' })
  const farms = await insertRow(ctx, 'suppliers', { name: 'Fresh Farms', phone: '98470 11111' })
  const rice = await createProduct(ctx, admin, { name: 'Rice sack', categoryId: grocery, sellingPrice: 60, purchasePrice: 40, unit: 'Kg', openingStock: 50, barcode: 'R1', shelfLocation: 'A1', supplierId: farms })
  const ricePack = await createProduct(ctx, admin, { name: 'Rice 1 kg pack', categoryId: grocery, sellingPrice: 65, purchasePrice: 0, openingStock: 0, barcode: 'R2', shelfLocation: 'A1' })
  const soap = await createProduct(ctx, admin, { name: 'Bath soap', categoryId: soaps, sellingPrice: 30, purchasePrice: 20, openingStock: 12, barcode: 'S1', shelfLocation: 'B2', lowStock: 15 })
  const milk = await createProduct(ctx, admin, { name: 'Milk packet', categoryId: grocery, sellingPrice: 28, purchasePrice: 25, openingStock: 10, barcode: 'M1' })
  const service = await createProduct(ctx, admin, { name: 'Home delivery', categoryId: grocery, sellingPrice: 20, trackStock: false, barcode: 'D1' })
  const movements = async (productId: string) => (await ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM stock_movements WHERE product_id = ?', [productId]))?.n ?? 0
  return { ctx, admin, cashier, grocery, soaps, farms, rice, ricePack, soap, milk, service, movements, wait: (ms: number) => { clock += ms }, now: () => new Date(clock) }
}

const sell = (s: Awaited<ReturnType<typeof shop>>, productId: string, quantity: number, unitPrice: number) => saveBill(s.ctx, s.cashier, { lines: [{ productId, quantity, unitPrice }], paymentMethod: 'cash' })

describe('the stock table', () => {
  it('lists products that keep stock with their state against the low level', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { sellWhenShort: true, lowStockDefault: 5 })
    await sell(s, s.milk, 12, 28)
    await adjustStock(s.ctx, s.admin, s.ricePack, 3, 'Found during count')
    const table = await listStockTable(s.ctx)
    expect(table.map((line) => [line.name, line.stock, line.lowLevel, line.state])).toEqual([
      ['Bath soap', 12, 15, 'low'], ['Milk packet', -2, 5, 'below'], ['Rice 1 kg pack', 3, 5, 'low'], ['Rice sack', 50, 5, 'in'],
    ])
    expect((await listStockTable(s.ctx, { state: 'attention' })).map((line) => line.name)).toEqual(['Milk packet', 'Rice 1 kg pack', 'Bath soap'])
    expect((await listStockTable(s.ctx, { state: 'below' })).map((line) => line.name)).toEqual(['Milk packet'])
    expect((await listStockTable(s.ctx, { state: 'in' })).map((line) => line.name)).toEqual(['Rice sack'])
    expect((await listStockTable(s.ctx, { shelf: 'a1' })).map((line) => line.name)).toEqual(['Rice 1 kg pack', 'Rice sack'])
    expect((await listStockTable(s.ctx, { categoryId: s.soaps })).map((line) => line.name)).toEqual(['Bath soap'])
    expect((await listStockTable(s.ctx, { search: 'soap' })).map((line) => line.name)).toEqual(['Bath soap'])
    expect((await listStockTable(s.ctx, { search: 'R1' })).map((line) => line.name)).toEqual(['Rice sack'])
    expect(await listShelves(s.ctx)).toEqual(['A1', 'B2'])
  })

  it('adds up the table: counts by state and the worth of the stock', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { sellWhenShort: true })
    await sell(s, s.milk, 12, 28)
    await adjustStock(s.ctx, s.admin, s.ricePack, 3, 'Found during count')
    // Rice 50 × 40 + soap 12 × 20 = 2240 at cost; the pack has no cost; milk below zero counts for nothing.
    expect(await stockTableTotals(s.ctx)).toEqual({ products: 4, inStock: 2, low: 1, out: 0, belowZero: 1, valueAtCost: 2240, valueAtSelling: 50 * 60 + 12 * 30 + 3 * 65, withoutCost: 1 })
  })

  it('saves quick edits together, one movement each with the reason, and never writes a stock number', async () => {
    const s = await shop()
    const saved = await saveStockEdits(s.ctx, s.admin, [
      { productId: s.rice, quantity: 48.5, expected: 50 },
      { productId: s.soap, quantity: 14, expected: 12, reason: 'Found during count' },
      { productId: s.milk, quantity: 10, expected: 10 },
    ], 'Counted on the shelf')
    expect(saved).toEqual([{ productId: s.rice, name: 'Rice sack', from: 50, to: 48.5 }, { productId: s.soap, name: 'Bath soap', from: 12, to: 14 }])
    expect(await stockOf(s.ctx, s.rice)).toBe(48.5)
    expect(await stockOf(s.ctx, s.soap)).toBe(14)
    expect((await listStockMovements(s.ctx, s.rice))[0]).toMatchObject({ kind: 'adjust', quantity: -1.5, reason: 'Counted on the shelf', unitCost: 40, userId: s.admin.id })
    expect((await listStockMovements(s.ctx, s.soap))[0]).toMatchObject({ kind: 'adjust', quantity: 2, reason: 'Found during count' })
    // The product that was not changed got no movement.
    expect(await s.movements(s.milk)).toBe(1)
    expect(await checkTotals(s.ctx.db)).toEqual([])
    const log = await searchActivity(s.ctx, { area: 'stock:edit' })
    expect(log).toHaveLength(1)
    expect(log[0].important).toBe(true)
  })

  it('saves none of the edits when one is wrong or the product was sold meanwhile', async () => {
    const s = await shop()
    await sell(s, s.soap, 2, 30)
    await expect(saveStockEdits(s.ctx, s.admin, [{ productId: s.rice, quantity: 40, expected: 50 }, { productId: s.soap, quantity: 11, expected: 12 }], 'Counted on the shelf')).rejects.toThrow('Bath soap was sold or received after you typed its stock. Check it again.')
    expect(await stockOf(s.ctx, s.rice)).toBe(50)
    await expect(saveStockEdits(s.ctx, s.admin, [{ productId: s.rice, quantity: -1, expected: 50 }], 'Other')).rejects.toThrow('Enter the quantity, 0 or more.')
    await expect(saveStockEdits(s.ctx, s.admin, [{ productId: s.rice, quantity: 40, expected: 50 }], ' ')).rejects.toThrow('Choose a reason.')
    await expect(saveStockEdits(s.ctx, s.admin, [], 'Other')).rejects.toThrow('Nothing was changed.')
    await expect(saveStockEdits(s.ctx, s.admin, [{ productId: s.rice, quantity: 4, expected: 50 }, { productId: s.rice, quantity: 5, expected: 50 }], 'Other')).rejects.toThrow('A product is in the changes twice.')
    await expect(saveStockEdits(s.ctx, s.admin, [{ productId: s.service, quantity: 4, expected: 0 }], 'Other')).rejects.toThrow('Home delivery does not keep a stock count.')
    expect(await s.movements(s.rice)).toBe(1)
  })
})

describe('counting stock', () => {
  it('counts a shelf: nothing moves until the count is finished, then one movement for each difference', async () => {
    const s = await shop()
    const id = await startStockCount(s.ctx, s.admin, { kind: 'shelf', shelf: 'a1' })
    expect(await getOpenStockCount(s.ctx)).toMatchObject({ id, scope: 'shelf', scopeName: 'a1', status: 'open', userName: 'Sneha' })
    let count = await getStockCount(s.ctx, id)
    expect(count.lines.map((line) => [line.name, line.stock, line.counted])).toEqual([['Rice 1 kg pack', 0, null], ['Rice sack', 50, null]])
    expect(count.summary).toEqual({ total: 2, counted: 0, short: 0, over: 0, shortValue: 0, overValue: 0, recount: 0 })

    await setCountLine(s.ctx, s.admin, id, s.rice, 47.5)
    await setCountLine(s.ctx, s.admin, id, s.ricePack, 2)
    count = await getStockCount(s.ctx, id)
    expect(count.lines.find((line) => line.productId === s.rice)).toMatchObject({ counted: 47.5, difference: -2.5, value: -100, recount: false })
    expect(count.summary).toEqual({ total: 2, counted: 2, short: 1, over: 1, shortValue: 100, overValue: 0, recount: 0 })
    // Counting has not touched the stock.
    expect(await stockOf(s.ctx, s.rice)).toBe(50)
    expect(await s.movements(s.rice)).toBe(1)
    expect(await s.movements(s.ricePack)).toBe(0)

    const result = await finishStockCount(s.ctx, s.admin, id)
    expect(result).toEqual({ counted: 2, short: 1, over: 1, shortValue: 100, overValue: 0, changed: 2 })
    expect(await stockOf(s.ctx, s.rice)).toBe(47.5)
    expect(await stockOf(s.ctx, s.ricePack)).toBe(2)
    expect((await listStockMovements(s.ctx, s.rice))[0]).toMatchObject({ kind: 'count', quantity: -2.5, reason: 'Short in a count', refTable: 'stock_counts', refId: id, unitCost: 40 })
    expect((await listStockMovements(s.ctx, s.ricePack))[0]).toMatchObject({ kind: 'count', quantity: 2, reason: 'Over in a count', refTable: 'stock_counts', refId: id })
    expect(await checkTotals(s.ctx.db)).toEqual([])
    expect(await getOpenStockCount(s.ctx)).toBeNull()
    const closed = await getStockCount(s.ctx, id)
    expect(closed).toMatchObject({ status: 'finished', linesCounted: 2, linesShort: 1, linesOver: 1, shortValue: 100, overValue: 0 })
    // A finished count reads as it was, even after the stock has moved on.
    await sell(s, s.rice, 5, 60)
    expect((await getStockCount(s.ctx, id)).lines.find((line) => line.productId === s.rice)).toMatchObject({ stock: 50, counted: 47.5, difference: -2.5, recount: false })
    expect((await searchActivity(s.ctx, { area: 'stock:countFinish' }))[0].important).toBe(true)
    await expect(finishStockCount(s.ctx, s.admin, id)).rejects.toThrow('This count is already closed.')
    await expect(setCountLine(s.ctx, s.admin, id, s.rice, 1)).rejects.toThrow('This count is already closed.')
  })

  it('"Same" agrees with the records and writes no movement', async () => {
    const s = await shop()
    const id = await startStockCount(s.ctx, s.admin, { kind: 'all' })
    await markCountSame(s.ctx, s.admin, id, [s.rice, s.soap])
    const count = await getStockCount(s.ctx, id)
    expect(count.lines.map((line) => line.name)).toEqual(['Rice 1 kg pack', 'Rice sack', 'Bath soap', 'Milk packet'])
    expect(count.summary).toMatchObject({ total: 4, counted: 2, short: 0, over: 0 })
    expect(await finishStockCount(s.ctx, s.admin, id)).toEqual({ counted: 2, short: 0, over: 0, shortValue: 0, overValue: 0, changed: 0 })
    expect(await s.movements(s.rice)).toBe(1)
    expect(await s.movements(s.soap)).toBe(1)
    // Products that were not counted are left alone.
    expect(await stockOf(s.ctx, s.milk)).toBe(10)
  })

  it('asks to count a line again when the item was sold after it was counted', async () => {
    const s = await shop()
    const id = await startStockCount(s.ctx, s.admin, { kind: 'category', categoryId: s.grocery })
    await setCountLine(s.ctx, s.admin, id, s.rice, 50)
    await setCountLine(s.ctx, s.admin, id, s.milk, 9)
    await sell(s, s.rice, 3, 60)
    let count = await getStockCount(s.ctx, id)
    expect(count.lines.find((line) => line.productId === s.rice)).toMatchObject({ recount: true, stock: 47, counted: 50 })
    expect(count.lines.find((line) => line.productId === s.milk)).toMatchObject({ recount: false })
    expect(count.summary.recount).toBe(1)
    await expect(finishStockCount(s.ctx, s.admin, id)).rejects.toThrow('Rice sack was sold or received after you counted it. Count it again.')
    // Nothing was written by the refused finish, not even for the line that was fine.
    expect(await stockOf(s.ctx, s.milk)).toBe(10)
    expect(await stockOf(s.ctx, s.rice)).toBe(47)

    await sell(s, s.milk, 1, 28)
    await expect(finishStockCount(s.ctx, s.admin, id)).rejects.toThrow('Milk packet and 1 more were sold or received after you counted them. Count them again.')
    await setCountLine(s.ctx, s.admin, id, s.rice, 46)
    await setCountLine(s.ctx, s.admin, id, s.milk, 9)
    count = await getStockCount(s.ctx, id)
    expect(count.summary.recount).toBe(0)
    expect(await finishStockCount(s.ctx, s.admin, id)).toMatchObject({ counted: 2, short: 1, over: 0, shortValue: 40, changed: 1 })
    expect(await stockOf(s.ctx, s.rice)).toBe(46)
    expect(await stockOf(s.ctx, s.milk)).toBe(9)
    expect(await checkTotals(s.ctx.db)).toEqual([])
  })

  it('a count changes stock only through movements: the stock is always their sum', async () => {
    const s = await shop()
    const id = await startStockCount(s.ctx, s.admin, { kind: 'all' })
    await setCountLine(s.ctx, s.admin, id, s.rice, 12.345)
    await setCountLine(s.ctx, s.admin, id, s.soap, 0)
    await setCountLine(s.ctx, s.admin, id, s.milk, 25)
    await finishStockCount(s.ctx, s.admin, id)
    for (const productId of [s.rice, s.soap, s.milk]) {
      const sum = await s.ctx.db.get<{ total: number }>('SELECT SUM(qty_m) AS total FROM stock_movements WHERE product_id = ? AND deleted_at IS NULL', [productId])
      expect((sum?.total ?? 0) / 1000).toBe(await stockOf(s.ctx, productId))
    }
    expect([await stockOf(s.ctx, s.rice), await stockOf(s.ctx, s.soap), await stockOf(s.ctx, s.milk)]).toEqual([12.345, 0, 25])
    // Short: rice 37.655 × 40 + soap 12 × 20. Over: milk 15 × 25.
    expect(await getStockCount(s.ctx, id)).toMatchObject({ shortValue: 1746.2, overValue: 375 })
    // No table other than stock_movements carries the new stock.
    const columns = await s.ctx.db.all<{ name: string }>('PRAGMA table_info(products)')
    expect(columns.map((c) => c.name).filter((name) => /stock_qty|on_hand/.test(name))).toEqual([])
  })

  it('takes a line out again, refuses bad numbers and products outside the count', async () => {
    const s = await shop()
    await expect(startStockCount(s.ctx, s.admin, { kind: 'shelf', shelf: 'Z9' })).rejects.toThrow('There is nothing to count there.')
    await expect(startStockCount(s.ctx, s.admin, { kind: 'shelf', shelf: ' ' })).rejects.toThrow('Choose a shelf.')
    await expect(startStockCount(s.ctx, s.admin, { kind: 'category', categoryId: 'nope' })).rejects.toThrow('Choose a category.')
    const id = await startStockCount(s.ctx, s.admin, { kind: 'category', categoryId: s.soaps })
    await expect(startStockCount(s.ctx, s.admin, { kind: 'all' })).rejects.toThrow('Another count is still open. Finish or cancel it first.')
    await expect(finishStockCount(s.ctx, s.admin, id)).rejects.toThrow('Nothing is counted yet.')
    await expect(setCountLine(s.ctx, s.admin, id, s.rice, 5)).rejects.toThrow('Rice sack is not part of this count.')
    await expect(setCountLine(s.ctx, s.admin, id, s.soap, -1)).rejects.toThrow('Enter the quantity, 0 or more.')
    await expect(setCountLine(s.ctx, s.admin, id, s.soap, 1.23456)).rejects.toThrow('Use at most 3 decimals.')
    await setCountLine(s.ctx, s.admin, id, s.soap, 5)
    await setCountLine(s.ctx, s.admin, id, s.soap, null)
    expect((await getStockCount(s.ctx, id)).summary.counted).toBe(0)
    await expect(finishStockCount(s.ctx, s.admin, id)).rejects.toThrow('Nothing is counted yet.')
    await expect(getStockCount(s.ctx, 'nope')).rejects.toThrow('This count no longer exists.')
  })

  it('a cancelled count leaves the stock as it was', async () => {
    const s = await shop()
    const id = await startStockCount(s.ctx, s.admin, { kind: 'all' })
    await setCountLine(s.ctx, s.admin, id, s.rice, 1)
    await cancelStockCount(s.ctx, s.admin, id)
    expect(await stockOf(s.ctx, s.rice)).toBe(50)
    expect(await s.movements(s.rice)).toBe(1)
    expect((await listStockCounts(s.ctx)).map((count) => count.status)).toEqual(['cancelled'])
    await startStockCount(s.ctx, s.admin, { kind: 'all' })
  })

  it('will not take "Same" for a product whose records are below zero', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { sellWhenShort: true })
    await sell(s, s.milk, 12, 28)
    const id = await startStockCount(s.ctx, s.admin, { kind: 'all' })
    await expect(markCountSame(s.ctx, s.admin, id, [s.milk])).rejects.toThrow('The records show less than zero for Milk packet. Count it and type the number.')
    await setCountLine(s.ctx, s.admin, id, s.milk, 3)
    await finishStockCount(s.ctx, s.admin, id)
    expect(await stockOf(s.ctx, s.milk)).toBe(3)
    expect((await listStockMovements(s.ctx, s.milk))[0]).toMatchObject({ kind: 'count', quantity: 5, reason: 'Over in a count' })
  })
})

describe('wastage', () => {
  it('writes stock off as one wastage movement at the purchase price of the day', async () => {
    const s = await shop()
    expect(await writeOffStock(s.ctx, s.admin, { productId: s.rice, quantity: 2.5, reason: 'Damaged', note: 'Sack torn' })).toBe(47.5)
    expect(await stockOf(s.ctx, s.rice)).toBe(47.5)
    expect((await listStockMovements(s.ctx, s.rice))[0]).toMatchObject({ kind: 'wastage', quantity: -2.5, reason: 'Damaged', note: 'Sack torn', unitCost: 40, userId: s.admin.id })
    const log = await searchActivity(s.ctx, { area: 'stock:wastage' })
    expect(log[0]).toMatchObject({ important: true, details: { name: 'Rice sack', quantity: 2.5, reason: 'Damaged', value: 100, after: 47.5 } })
    await expect(writeOffStock(s.ctx, s.admin, { productId: s.rice, quantity: 0, reason: 'Damaged' })).rejects.toThrow('Enter how much was lost.')
    await expect(writeOffStock(s.ctx, s.admin, { productId: s.rice, quantity: 1, reason: '' })).rejects.toThrow('Choose a reason.')
    await expect(writeOffStock(s.ctx, s.admin, { productId: s.rice, quantity: 48, reason: 'Expired' })).rejects.toThrow('Only 47.5 Kg of Rice sack in stock. Correct the count first.')
    await expect(writeOffStock(s.ctx, s.admin, { productId: s.service, quantity: 1, reason: 'Expired' })).rejects.toThrow('Home delivery does not keep a stock count.')
    expect(await stockOf(s.ctx, s.rice)).toBe(47.5)
  })

  it('totals the loss by reason and by product for a range of days, as a share of sales', async () => {
    const s = await shop()
    const today = localDay(s.ctx.now())
    await writeOffStock(s.ctx, s.admin, { productId: s.rice, quantity: 2, reason: 'Damaged' })
    await writeOffStock(s.ctx, s.admin, { productId: s.soap, quantity: 3, reason: 'Expired' })
    await writeOffStock(s.ctx, s.admin, { productId: s.rice, quantity: 1, reason: 'Expired' })
    // The price changes later: the loss stays valued at the price of the day it happened.
    await updateProduct(s.ctx, s.admin, s.rice, { purchasePrice: 45 })
    await adjustStock(s.ctx, s.admin, s.milk, -1, 'Used in the shop')
    await adjustStock(s.ctx, s.admin, s.milk, 4, 'Found during count')
    await sell(s, s.rice, 10, 60)
    const count = await startStockCount(s.ctx, s.admin, { kind: 'category', categoryId: s.soaps })
    await setCountLine(s.ctx, s.admin, count, s.soap, 8)
    await finishStockCount(s.ctx, s.admin, count)

    const report = await wastageReport(s.ctx, today, today)
    expect(report.value).toBe(80 + 60 + 40 + 25 + 20)
    expect(report.sales).toBe(600)
    expect(report.percentOfSales).toBe(37.5)
    expect(report.byReason).toEqual([
      { reason: 'Expired', value: 100, entries: 2 }, { reason: 'Damaged', value: 80, entries: 1 }, { reason: 'Used in the shop', value: 25, entries: 1 }, { reason: 'Short in a count', value: 20, entries: 1 },
    ])
    expect(report.byProduct).toEqual([
      { productId: s.rice, productName: 'Rice sack', unit: 'Kg', quantity: 3, value: 120, entries: 2 },
      { productId: s.soap, productName: 'Bath soap', unit: 'Nos', quantity: 4, value: 80, entries: 2 },
      { productId: s.milk, productName: 'Milk packet', unit: 'Nos', quantity: 1, value: 25, entries: 1 },
    ])
    expect(report.entries).toHaveLength(5)
    expect(report.entries[report.entries.length - 1]).toMatchObject({ productName: 'Rice sack', quantity: 2, reason: 'Damaged', value: 80, userName: 'Sneha' })
    expect(report.withoutCost).toBe(0)

    const yesterday = localDay(new Date(s.now().getTime() - DAY_MS))
    const before = await wastageReport(s.ctx, yesterday, yesterday)
    expect(before).toMatchObject({ value: 0, sales: 0, percentOfSales: null, entries: [], byReason: [], byProduct: [] })
    await expect(wastageReport(s.ctx, today, yesterday)).rejects.toThrow('Choose the first and last day.')
    await expect(wastageReport(s.ctx, '2026-02-30', today)).rejects.toThrow('Choose the first and last day.')
  })
})

describe('repacking', () => {
  it('moves the bulk into packs with the loss and the pack cost, in one go', async () => {
    const s = await shop()
    const repack = await saveRepack(s.ctx, s.admin, { sourceId: s.rice, targetId: s.ricePack, sourceQty: 10.2, packsMade: 10, perPack: 1, note: 'Morning' })
    expect(repack).toMatchObject({ sourceName: 'Rice sack', targetName: 'Rice 1 kg pack', sourceQty: 10.2, packsMade: 10, perPack: 1, lossQty: 0.2, costPerPack: 40.8, newCost: 40.8, note: 'Morning', userName: 'Sneha', undoneAt: null })
    expect(await stockOf(s.ctx, s.rice)).toBe(39.8)
    expect(await stockOf(s.ctx, s.ricePack)).toBe(10)
    expect((await listStockMovements(s.ctx, s.rice))[0]).toMatchObject({ kind: 'repack_out', quantity: -10.2, refTable: 'repacks', refId: repack.id, unitCost: 40 })
    expect((await listStockMovements(s.ctx, s.ricePack))[0]).toMatchObject({ kind: 'repack_in', quantity: 10, refTable: 'repacks', refId: repack.id, unitCost: 40.8 })
    expect((await getProduct(s.ctx, s.ricePack))!.purchasePrice).toBe(40.8)
    expect(await checkTotals(s.ctx.db)).toEqual([])
    expect((await searchActivity(s.ctx, { area: 'stock:repack' }))[0]).toMatchObject({ important: true, details: { from: 'Rice sack', to: 'Rice 1 kg pack', used: 10.2, packs: 10, loss: 0.2, costPerPack: 40.8, costFrom: 0, costTo: 40.8 } })

    // Same again: the packs already in stock keep their cost, so the price is the average.
    const last = (await listRepacks(s.ctx))[0]
    const again = await saveRepack(s.ctx, s.admin, { sourceId: last.sourceId, targetId: last.targetId, sourceQty: 10, packsMade: last.packsMade, perPack: last.perPack })
    expect(again).toMatchObject({ lossQty: 0, costPerPack: 40, newCost: 40.4 })
    expect((await getProduct(s.ctx, s.ricePack))!.purchasePrice).toBe(40.4)
    expect((await listRepacks(s.ctx)).map((r) => r.id)).toEqual([again.id, repack.id])
  })

  it('undo returns the stock exactly and puts the pack cost back, without removing a row', async () => {
    const s = await shop()
    const before = { rice: await stockOf(s.ctx, s.rice), pack: await stockOf(s.ctx, s.ricePack) }
    const repack = await saveRepack(s.ctx, s.admin, { sourceId: s.rice, targetId: s.ricePack, sourceQty: 7.335, packsMade: 14, perPack: 0.5 })
    expect(repack.lossQty).toBe(0.335)
    const rows = await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM stock_movements')
    const undone = await undoRepack(s.ctx, s.admin, repack.id)
    expect(undone.undoneAt).not.toBeNull()
    expect(await stockOf(s.ctx, s.rice)).toBe(before.rice)
    expect(await stockOf(s.ctx, s.ricePack)).toBe(before.pack)
    expect((await getProduct(s.ctx, s.ricePack))!.purchasePrice).toBe(0)
    // Two opposite movements were added; nothing was taken away or marked deleted.
    expect((await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM stock_movements WHERE deleted_at IS NULL'))!.n).toBe(rows!.n + 2)
    expect((await listStockMovements(s.ctx, s.rice))[0]).toMatchObject({ kind: 'cancel', quantity: 7.335, reason: 'Repack undone', refTable: 'repacks', refId: repack.id })
    expect((await listStockMovements(s.ctx, s.ricePack))[0]).toMatchObject({ kind: 'cancel', quantity: -14, reason: 'Repack undone', refTable: 'repacks', refId: repack.id })
    expect((await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM repacks WHERE deleted_at IS NULL'))!.n).toBe(1)
    expect(await checkTotals(s.ctx.db)).toEqual([])
    await expect(undoRepack(s.ctx, s.admin, repack.id)).rejects.toThrow('That repack was already undone.')
    expect((await searchActivity(s.ctx, { area: 'stock:repackUndo' }))[0].important).toBe(true)
  })

  it('refuses an undo once some of the packs are sold, and leaves a price somebody else set', async () => {
    const s = await shop()
    const repack = await saveRepack(s.ctx, s.admin, { sourceId: s.rice, targetId: s.ricePack, sourceQty: 5, packsMade: 5, perPack: 1 })
    await sell(s, s.ricePack, 2, 65)
    await expect(undoRepack(s.ctx, s.admin, repack.id)).rejects.toThrow('Only 3 of Rice 1 kg pack left; some of the 5 packs are sold. Correct the stock by hand instead.')
    expect(await stockOf(s.ctx, s.rice)).toBe(45)
    const second = await saveRepack(s.ctx, s.admin, { sourceId: s.rice, targetId: s.ricePack, sourceQty: 2, packsMade: 2, perPack: 1, updateCost: false })
    expect(second.newCost).toBeNull()
    await updateProduct(s.ctx, s.admin, s.ricePack, { purchasePrice: 44 })
    await undoRepack(s.ctx, s.admin, second.id)
    expect((await getProduct(s.ctx, s.ricePack))!.purchasePrice).toBe(44)
    await expect(undoRepack(s.ctx, s.admin, 'nope')).rejects.toThrow('That repack no longer exists.')
  })

  it('refuses a repack that cannot be right, and writes nothing', async () => {
    const s = await shop()
    const base = { sourceId: s.rice, targetId: s.ricePack, sourceQty: 5, packsMade: 5, perPack: 1 }
    await expect(saveRepack(s.ctx, s.admin, { ...base, targetId: s.rice })).rejects.toThrow('The bulk product and the pack product must be different.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, sourceId: '' })).rejects.toThrow('Choose the bulk product.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, targetId: '' })).rejects.toThrow('Choose the pack product.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, sourceQty: 0 })).rejects.toThrow('Enter how much of the bulk was used.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, packsMade: 0 })).rejects.toThrow('Enter how many packs were made.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, perPack: -1 })).rejects.toThrow('The pack size must be above 0.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, sourceQty: 51, packsMade: 51 })).rejects.toThrow('Only 50 Kg of Rice sack in stock. If the shelf has more, correct the count first.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, packsMade: 8 })).rejects.toThrow('8 packs need 8 Kg, more than the 5 used. Check the numbers.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, targetId: s.service })).rejects.toThrow('Both products must keep a stock count.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, targetId: 'nope' })).rejects.toThrow('The pack product no longer exists.')
    await expect(saveRepack(s.ctx, s.admin, { ...base, sourceId: 'nope' })).rejects.toThrow('The bulk product no longer exists.')
    expect(await s.movements(s.rice)).toBe(1)
    expect(await listRepacks(s.ctx)).toEqual([])
    // Without a pack size no loss is worked out.
    expect(await saveRepack(s.ctx, s.admin, { ...base, perPack: null })).toMatchObject({ perPack: null, lossQty: 0, costPerPack: 40 })
  })
})

describe('festival seasons', () => {
  it('adds, changes and deletes a season', async () => {
    const s = await shop()
    const id = await saveSeason(s.ctx, s.admin, null, { name: ' Onam ', startDate: '2027-08-20', endDate: '2027-09-05', extraPercent: 40, categoryId: s.grocery })
    await saveSeason(s.ctx, s.admin, null, { name: 'Monsoon', startDate: '2027-06-01', endDate: '2027-07-15', extraPercent: -20 })
    expect(await listSeasons(s.ctx)).toEqual([
      { id, name: 'Onam', startDate: '2027-08-20', endDate: '2027-09-05', extraPercent: 40, categoryId: s.grocery, categoryName: 'Grocery' },
      expect.objectContaining({ name: 'Monsoon', extraPercent: -20, categoryId: null, categoryName: null }),
    ])
    await saveSeason(s.ctx, s.admin, id, { name: 'Onam', startDate: '2027-08-22', endDate: '2027-09-05', extraPercent: 60 })
    expect((await listSeasons(s.ctx))[0]).toMatchObject({ startDate: '2027-08-22', extraPercent: 60, categoryId: null })
    await deleteSeason(s.ctx, s.admin, id)
    expect((await listSeasons(s.ctx)).map((season) => season.name)).toEqual(['Monsoon'])
    // Marked deleted, not removed.
    expect((await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM festival_seasons'))!.n).toBe(2)
    await expect(deleteSeason(s.ctx, s.admin, id)).rejects.toThrow('This season no longer exists.')
  })

  it('refuses a season that makes no sense', async () => {
    const s = await shop()
    const base = { name: 'Onam', startDate: '2027-08-20', endDate: '2027-09-05', extraPercent: 40 }
    await expect(saveSeason(s.ctx, s.admin, null, { ...base, name: ' ' })).rejects.toThrow('Give the season a name, e.g. Onam.')
    await expect(saveSeason(s.ctx, s.admin, null, { ...base, startDate: '2027-13-01' })).rejects.toThrow('Choose the first and last day.')
    await expect(saveSeason(s.ctx, s.admin, null, { ...base, endDate: '2027-08-01' })).rejects.toThrow('The last day is before the first day.')
    await expect(saveSeason(s.ctx, s.admin, null, { ...base, endDate: '2027-12-25' })).rejects.toThrow('A season can be at most 3 months long.')
    await expect(saveSeason(s.ctx, s.admin, null, { ...base, extraPercent: 0 })).rejects.toThrow('Extra sales must be a whole percent from -90 to 500 (not 0).')
    await expect(saveSeason(s.ctx, s.admin, null, { ...base, extraPercent: 12.5 })).rejects.toThrow('Extra sales must be a whole percent from -90 to 500 (not 0).')
    await expect(saveSeason(s.ctx, s.admin, null, { ...base, categoryId: 'nope' })).rejects.toThrow('That category no longer exists.')
    await expect(saveSeason(s.ctx, s.admin, 'nope', base)).rejects.toThrow('This season no longer exists.')
    expect(await listSeasons(s.ctx)).toEqual([])
  })
})

describe('the reorder list', () => {
  it('lists what is low or out by supplier, with how much to order', async () => {
    const s = await shop()
    await saveSettings(s.ctx, s.admin, { lowStockDefault: 5 })
    const list = await reorderList(s.ctx)
    // Soap 12 at its own level 15: low, order up to twice the level. The pack is out. Rice and milk are fine.
    expect(list.map((group) => [group.supplierName, group.lines.map((line) => [line.name, line.reason, line.suggestedQty])])).toEqual([
      [null, [['Rice 1 kg pack', 'out', 10], ['Bath soap', 'low', 18]]],
    ])
    expect(list[0].estimate).toBe(360)
    expect(list[0].lines[1]).toMatchObject({ stock: 12, lowLevel: 15, sold30: 0, expected: 0, notes: [], lastCost: 20, flaggedAt: null })
  })

  it('finds the usual supplier: the product\'s own, else of its latest purchase, else its category\'s', async () => {
    const s = await shop()
    const lakshmi = await insertRow(s.ctx, 'suppliers', { name: 'Lakshmi Traders', phone: ' ' })
    const soapWorks = await insertRow(s.ctx, 'suppliers', { name: 'Soap Works' })
    await s.ctx.db.run('UPDATE categories SET default_supplier_id = ? WHERE id = ?', [lakshmi, s.grocery])
    const purchase = await insertRow(s.ctx, 'purchases', { supplier_id: soapWorks, received_date: '2026-12-01', at: s.ctx.now().toISOString() })
    await insertRow(s.ctx, 'purchase_items', { purchase_id: purchase, line_no: 1, product_id: s.soap, name: 'Bath soap', qty_m: 1000 })
    await saveStockEdits(s.ctx, s.admin, [{ productId: s.rice, quantity: 0, expected: 50 }], 'Counted on the shelf')
    const list = await reorderList(s.ctx)
    expect(list.map((group) => [group.supplierName, group.supplierPhone, group.lines.map((line) => line.name)])).toEqual([
      ['Fresh Farms', '98470 11111', ['Rice sack']], ['Lakshmi Traders', null, ['Rice 1 kg pack']], ['Soap Works', null, ['Bath soap']],
    ])
  })

  it('counts recent sales and a festival season, and says why', async () => {
    const s = await shop()
    // 60 kg sold over three days of the last fortnight: 2 a day.
    await saveStockEdits(s.ctx, s.admin, [{ productId: s.rice, quantity: 70, expected: 50 }], 'Counted on the shelf')
    for (let day = 0; day < 3; day += 1) {
      await sell(s, s.rice, 20, 60)
      s.wait(3 * DAY_MS)
    }
    const today = localDay(s.ctx.now())
    let rice = (await reorderList(s.ctx)).flatMap((group) => group.lines).find((line) => line.productId === s.rice)
    // 10 left and 14 expected this week: running out. Two weeks need 28.
    expect(rice).toMatchObject({ stock: 10, sold30: 60, expected: 28, reason: 'running-out', suggestedQty: 18, notes: [] })

    await saveSeason(s.ctx, s.admin, null, { name: 'Onam', startDate: today, endDate: localDay(new Date(s.now().getTime() + 20 * DAY_MS)), extraPercent: 50, categoryId: s.grocery })
    rice = (await reorderList(s.ctx)).flatMap((group) => group.lines).find((line) => line.productId === s.rice)
    expect(rice).toMatchObject({ expected: 42, reason: 'running-out', suggestedQty: 32, notes: ['Onam: +50%'] })

    // A season for another category changes nothing for rice.
    const seasons = await listSeasons(s.ctx)
    await saveSeason(s.ctx, s.admin, seasons[0].id, { name: 'Onam', startDate: seasons[0].startDate, endDate: seasons[0].endDate, extraPercent: 50, categoryId: s.soaps })
    rice = (await reorderList(s.ctx)).flatMap((group) => group.lines).find((line) => line.productId === s.rice)
    expect(rice).toMatchObject({ expected: 28, suggestedQty: 18, notes: [] })
  })

  it('puts a product whose shelf was marked empty on the list until the shelf is refilled', async () => {
    const s = await shop()
    expect(await flagShelfEmpty(s.ctx, s.cashier, s.rice)).toEqual({ created: true })
    expect(await flagShelfEmpty(s.ctx, s.admin, s.rice)).toEqual({ created: false })
    let rice = (await reorderList(s.ctx)).flatMap((group) => group.lines).find((line) => line.productId === s.rice)
    expect(rice).toMatchObject({ reason: 'flagged', flaggedBy: 'Anu', suggestedQty: 1 })
    expect(rice!.flaggedAt).not.toBeNull()
    await expect(unflagShelfEmpty(s.ctx, s.admin, s.rice)).rejects.toThrow('This shelf was marked empty by someone else. A manager can clear it in Stock.')
    expect(await markShelvesRefilled(s.ctx, s.admin, [s.rice, s.soap])).toBe(1)
    rice = (await reorderList(s.ctx)).flatMap((group) => group.lines).find((line) => line.productId === s.rice)
    expect(rice).toBeUndefined()
    await flagShelfEmpty(s.ctx, s.cashier, s.rice)
    expect(await unflagShelfEmpty(s.ctx, s.cashier, s.rice)).toEqual({ removed: true })
    expect(await unflagShelfEmpty(s.ctx, s.cashier, s.rice)).toEqual({ removed: false })
    await expect(flagShelfEmpty(s.ctx, s.cashier, 'nope')).rejects.toThrow('This product no longer exists.')
  })

  it('writes the order for a supplier as text', async () => {
    const s = await shop()
    const [year, month, date] = localDay(s.ctx.now()).split('-')
    const order = await supplierOrderText(s.ctx, s.farms, [{ productId: s.rice, quantity: 25 }, { productId: s.soap, quantity: 18 }])
    expect(order.text).toBe(`*Order from Sneha Stores*\nPh: 0484 123456\nTo: Fresh Farms\nDate: ${date}/${month}/${year}\n\n1. Rice sack — *25 Kg*\n2. Bath soap — *18 Nos*\n\n2 items. Please confirm the rates and delivery date.`)
    expect(order).toMatchObject({ supplierName: 'Fresh Farms', phone: '98470 11111', estimate: 25 * 40 + 18 * 20 })
    const loose = await supplierOrderText(s.ctx, null, [{ productId: s.rice, quantity: 1 }])
    expect(loose.text).not.toContain('To:')
    expect(loose).toMatchObject({ supplierName: null, phone: null })
    await expect(supplierOrderText(s.ctx, s.farms, [])).rejects.toThrow('Add at least one product to the order.')
    await expect(supplierOrderText(s.ctx, s.farms, [{ productId: s.rice, quantity: 0 }])).rejects.toThrow('Each quantity must be more than 0.')
    await expect(supplierOrderText(s.ctx, s.farms, [{ productId: 'nope', quantity: 1 }])).rejects.toThrow('One of the products no longer exists. Open the list again.')
    await expect(supplierOrderText(s.ctx, 'nope', [{ productId: s.rice, quantity: 1 }])).rejects.toThrow('This supplier no longer exists.')
  })
})

describe('expiry', () => {
  const dayFrom = (s: Awaited<ReturnType<typeof shop>>, add: number) => localDay(new Date(s.now().getTime() + add * DAY_MS))

  it('estimates what is left of each batch: the stock on hand is from the newest goods', async () => {
    const s = await shop()
    // Milk: 10 in stock. An old batch of 8 and a newer one of 6: all 6 of the newer and 4 of the older are left.
    await inTransaction(s.ctx, async (tx) => {
      await addBatch(tx, s.admin, { productId: s.milk, batchNo: 'OLD', expiryDate: dayFrom(s, -2), quantity: 8, receivedDate: dayFrom(s, -20), unitCost: 24, refTable: 'purchases', refId: 'p1' })
      await addBatch(tx, s.admin, { productId: s.milk, batchNo: 'NEW', expiryDate: dayFrom(s, 5), quantity: 6, receivedDate: dayFrom(s, -3), unitCost: 26, refTable: 'purchases', refId: 'p2' })
      await addBatch(tx, s.admin, { productId: s.soap, batchNo: 'S9', expiryDate: dayFrom(s, 200), quantity: 12, refTable: 'purchases', refId: 'p2' })
    })
    // addBatch never moves stock.
    expect(await stockOf(s.ctx, s.milk)).toBe(10)
    expect(await s.movements(s.milk)).toBe(1)
    const report = await expiryReport(s.ctx)
    expect(report.map(({ productName, batch, expiryDate, daysLeft, quantity }) => ({ productName, batch, expiryDate, daysLeft, quantity }))).toEqual([
      { productName: 'Milk packet', batch: 'OLD', expiryDate: dayFrom(s, -2), daysLeft: -2, quantity: 4 },
      { productName: 'Milk packet', batch: 'NEW', expiryDate: dayFrom(s, 5), daysLeft: 5, quantity: 6 },
    ])
    expect(report[0]).toMatchObject({ productId: s.milk, unit: 'Nos', valueAtCost: 96, fromShelf: false })
    expect((await expiryReport(s.ctx, 365)).map((row) => row.batch)).toEqual(['OLD', 'NEW', 'S9'])
    expect((await expiryReport(s.ctx, 0)).map((row) => row.batch)).toEqual(['OLD'])

    // Six are sold: only the newest goods are taken to be left.
    await sell(s, s.milk, 6, 28)
    expect((await expiryReport(s.ctx)).map((row) => [row.batch, row.quantity])).toEqual([['NEW', 4]])
  })

  it('warns by the shop\'s "expiry alert days" setting', async () => {
    const s = await shop()
    await inTransaction(s.ctx, async (tx) => {
      await addBatch(tx, s.admin, { productId: s.soap, batchNo: 'S1', expiryDate: dayFrom(s, -1), quantity: 2, receivedDate: dayFrom(s, -9) })
      await addBatch(tx, s.admin, { productId: s.soap, batchNo: 'S2', expiryDate: dayFrom(s, 20), quantity: 5, receivedDate: dayFrom(s, -5) })
      await addBatch(tx, s.admin, { productId: s.soap, batchNo: 'S3', expiryDate: dayFrom(s, 45), quantity: 5, receivedDate: dayFrom(s, -1) })
    })
    let warnings = await expiryWarnings(s.ctx)
    expect(warnings.withinDays).toBe(30)
    expect(warnings.expired.map((row) => row.batch)).toEqual(['S1'])
    expect(warnings.expiringSoon.map((row) => row.batch)).toEqual(['S2'])
    expect(warnings.expiredValue).toBe(40)
    await saveSettings(s.ctx, s.admin, { expiryAlertDays: 60 })
    warnings = await expiryWarnings(s.ctx)
    expect(warnings.expiringSoon.map((row) => row.batch)).toEqual(['S2', 'S3'])
    await saveSettings(s.ctx, s.admin, { expiryAlertDays: 7 })
    expect((await expiryWarnings(s.ctx)).expiringSoon).toEqual([])
  })

  it('goods without a date still take up stock, and cancelled goods are taken out', async () => {
    const s = await shop()
    await inTransaction(s.ctx, async (tx) => {
      await addBatch(tx, s.admin, { productId: s.milk, batchNo: 'B1', expiryDate: dayFrom(s, 3), quantity: 10, receivedDate: dayFrom(s, -10), refTable: 'purchases', refId: 'p1' })
      await addBatch(tx, s.admin, { productId: s.milk, quantity: 7, receivedDate: dayFrom(s, -1), refTable: 'purchases', refId: 'p2' })
    })
    expect((await expiryReport(s.ctx)).map((row) => [row.batch, row.quantity])).toEqual([['B1', 3]])
    expect(await inTransaction(s.ctx, (tx) => removeBatchesOf(tx, 'purchases', 'p2'))).toBe(1)
    expect((await expiryReport(s.ctx)).map((row) => [row.batch, row.quantity])).toEqual([['B1', 10]])
    // Marked deleted, not removed.
    expect((await s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM product_batches'))!.n).toBe(2)
    await inTransaction(s.ctx, async (tx) => {
      await expect(addBatch(tx, s.admin, { productId: s.milk, expiryDate: '2027-02-30', quantity: 1 })).rejects.toThrow('The expiry date is not a real date.')
      await expect(addBatch(tx, s.admin, { productId: s.milk, expiryDate: '2027-02-20', quantity: 0 })).rejects.toThrow('The quantity of a batch must be more than 0.')
      await expect(addBatch(tx, s.admin, { productId: 'nope', expiryDate: '2027-02-20', quantity: 1 })).rejects.toThrow('This product no longer exists.')
      await expect(addBatch(tx, s.admin, { productId: s.milk, expiryDate: '2027-02-20', quantity: 1, receivedDate: 'soon' })).rejects.toThrow('Choose the day the goods came in.')
    })
  })

  it('a date read off the shelf speaks for the stock that was there, and newer goods are added to it', async () => {
    const s = await shop()
    await inTransaction(s.ctx, (tx) => addBatch(tx, s.admin, { productId: s.milk, batchNo: 'B1', expiryDate: dayFrom(s, 25), quantity: 10, receivedDate: dayFrom(s, -10) }))
    await noteShelfExpiry(s.ctx, s.cashier, s.milk, [{ expiryDate: dayFrom(s, 2), quantity: 3 }, { expiryDate: dayFrom(s, 9) }])
    expect((await expiryReport(s.ctx)).map((row) => [row.batch, row.daysLeft, row.quantity, row.fromShelf])).toEqual([[SHELF_BATCH, 2, 3, true], [SHELF_BATCH, 9, 7, true]])
    const known = await getShelfExpiry(s.ctx, s.milk)
    expect(known).toMatchObject({ dates: [{ expiryDate: dayFrom(s, 2), quantity: 3 }, { expiryDate: dayFrom(s, 9), quantity: null }], notedBy: 'Anu', fromBatches: [{ batch: 'B1', expiryDate: dayFrom(s, 25), quantity: 10 }] })
    expect(known.notedAt).not.toBeNull()

    // Goods that come in after the shelf was looked at are counted from their own batch.
    s.wait(2 * DAY_MS)
    await addStockMovement(s.ctx, s.admin, { productId: s.milk, quantity: 5, kind: 'purchase' })
    await inTransaction(s.ctx, (tx) => addBatch(tx, s.admin, { productId: s.milk, batchNo: 'B2', expiryDate: dayFrom(s, 28), quantity: 5 }))
    expect((await expiryReport(s.ctx)).map((row) => [row.batch, row.quantity])).toEqual([[SHELF_BATCH, 3], [SHELF_BATCH, 7], ['B2', 5]])

    // A new check replaces the old one; an empty one clears it. Old rows are only marked deleted.
    await noteShelfExpiry(s.ctx, s.admin, s.milk, [])
    expect((await getShelfExpiry(s.ctx, s.milk)).dates).toEqual([])
    expect((await s.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM product_batches WHERE source = 'shelf'"))!.n).toBe(2)
    await expect(noteShelfExpiry(s.ctx, s.admin, s.milk, [{ expiryDate: 'tomorrow' }])).rejects.toThrow('The expiry date is not a real date.')
    await expect(noteShelfExpiry(s.ctx, s.admin, s.milk, [{ expiryDate: '2027-01-05' }, { expiryDate: '2027-01-05' }])).rejects.toThrow('The same date is there twice.')
    await expect(noteShelfExpiry(s.ctx, s.admin, s.milk, [{ expiryDate: '2027-01-05', quantity: 0 }])).rejects.toThrow('The quantity of a batch must be more than 0.')
    await expect(noteShelfExpiry(s.ctx, s.admin, 'nope', [])).rejects.toThrow('This product no longer exists.')
  })
})

describe('the blank count sheet', () => {
  it('lists the products of a shelf, a category or the shop, without the stock on record', async () => {
    const s = await shop()
    const all = await countSheet(s.ctx, { kind: 'all' })
    expect(all).toMatchObject({ shopName: 'Sneha Stores', scopeName: null })
    expect(all.rows.map((row) => row.name)).toEqual(['Rice 1 kg pack', 'Rice sack', 'Bath soap', 'Milk packet'])
    expect((await countSheet(s.ctx, { kind: 'shelf', shelf: 'B2' })).rows).toEqual([{ name: 'Bath soap', unit: 'Nos', barcode: 'S1', categoryName: 'Soaps', shelf: 'B2' }])
    expect(await countSheet(s.ctx, { kind: 'category', categoryId: s.grocery })).toMatchObject({ scopeName: 'Grocery' })
    await expect(countSheet(s.ctx, { kind: 'shelf', shelf: 'Z9' })).rejects.toThrow('There is nothing to count there.')
  })

  it('escapes every value in the page', async () => {
    const s = await shop()
    await updateProduct(s.ctx, s.admin, s.soap, { name: '<script>alert("x")</script> & Sons\' soap', shelfLocation: '<b>B2</b>' })
    await saveSettings(s.ctx, s.admin, { storeName: 'Sneha <i>Stores</i>' })
    const html = countSheetHtml(await countSheet(s.ctx, { kind: 'category', categoryId: s.soaps }), {
      title: 'Count <sheet>', day: '29/12/2026', product: 'Product', code: 'Code', shelf: 'Shelf', unit: 'Unit', counted: 'Counted', countedBy: 'Counted "by"',
    })
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Sons&#39; soap')
    expect(html).toContain('<td>&lt;b&gt;B2&lt;/b&gt;</td>')
    expect(html).toContain('Sneha &lt;i&gt;Stores&lt;/i&gt; · Soaps · 29/12/2026')
    expect(html).toContain('<title>Count &lt;sheet&gt;</title>')
    expect(html).toContain('Counted &quot;by&quot;: ____')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<i>')
    // A blank sheet: the stock on record (12) is not printed.
    expect(html).not.toMatch(/>12</)
    expect(html).toContain('<td class="box"></td>')
  })
})
