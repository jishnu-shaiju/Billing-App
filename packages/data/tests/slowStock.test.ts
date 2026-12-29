import { describe, expect, it } from 'vitest'
import { columnTotals } from '@shop/core/reportTable'
import { adjustStock, cancelBill, createCategory, createProduct, REPORTS, REPORT_GROUPS, saveBill, saveSettings, shopContext, Users, type Actor, type Ctx, type ReportRange } from '../src/index'
import { freshDatabase } from './helpers'

const DAY = 86_400_000

/** Opens on 5 October 2026 at noon on the phone's own clock. */
async function shop() {
  let clock = new Date(2026, 9, 5, 12, 0, 0).getTime()
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const first = await new Users(ctx).createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'shop-owner-77' })
  const admin: Actor = { id: first.user.id, name: 'Sneha' }
  await saveSettings(ctx, admin, { roundOff: false })
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const extras = await createCategory(ctx, admin, { name: 'Extras' })
  const kurti = await createProduct(ctx, admin, { name: 'Kurti', categoryId: dresses, sellingPrice: 450, purchasePrice: 300, gstRate: 5, openingStock: 10, barcode: 'K1', size: 'M', colour: 'Blue' })
  const saree = await createProduct(ctx, admin, { name: 'Saree', categoryId: dresses, sellingPrice: 1200, purchasePrice: 900, gstRate: 12, openingStock: 3, barcode: 'S1' })
  const ribbon = await createProduct(ctx, admin, { name: 'Ribbon', categoryId: extras, sellingPrice: 10, purchasePrice: 4, unit: 'Mtr', openingStock: 50.5, barcode: 'R1' })
  const shawl = await createProduct(ctx, admin, { name: 'Shawl', categoryId: extras, sellingPrice: 300, purchasePrice: 200, openingStock: 1, barcode: 'W1' })
  await createProduct(ctx, admin, { name: 'Stitching', categoryId: extras, sellingPrice: 150, trackStock: false, barcode: 'T1' })
  const report = REPORTS.find((r) => r.id === 'stock-slow')!
  return { ctx, admin, kurti, saree, ribbon, shawl, run: (range: ReportRange) => report.run(ctx, range), wait: (ms: number) => { clock += ms } }
}

describe('the slow and old stock report', () => {
  it('is one of the stock reports, listed after Low stock, and uses the dates', async () => {
    const at = REPORTS.findIndex((r) => r.id === 'stock-slow')
    expect(REPORTS[at]).toMatchObject({ group: 'stock', title: 'Slow and old stock', usesDates: true })
    expect(REPORTS[at - 1].id).toBe('stock-low')
    expect(REPORT_GROUPS.some((group) => group.id === REPORTS[at].group)).toBe(true)
    expect(new Set(REPORTS.map((r) => r.id)).size).toBe(REPORTS.length)
  })

  it('lists what is in stock and has not sold since the first day of the range, the most money first', async () => {
    const s = await shop()
    // 5 October: a kurti and the only shawl are sold; a saree bill is cancelled.
    await saveBill(s.ctx, s.admin, { lines: [{ productId: s.kurti, quantity: 1, unitPrice: 450 }, { productId: s.shawl, quantity: 1, unitPrice: 300 }], paymentMethod: 'cash' })
    const wrong = await saveBill(s.ctx, s.admin, { lines: [{ productId: s.saree, quantity: 1, unitPrice: 1200 }], paymentMethod: 'cash' })
    await cancelBill(s.ctx, s.admin, wrong.id, 'Wrong colour')
    // 14 November: ribbon is sold.
    s.wait(40 * DAY)
    await saveBill(s.ctx, s.admin, { lines: [{ productId: s.ribbon, quantity: 0.5, unitPrice: 10 }], paymentMethod: 'cash' })
    // 29 December: the report.
    s.wait(45 * DAY)

    const sinceDecember = await s.run({ from: '2026-12-01', to: '2026-12-31' })
    expect(sinceDecember).toEqual([
      // The cancelled bill is not a sale: the saree never sold.
      { productName: 'Saree', categoryName: 'Dresses', stockQty: 3, valueAtCost: 2700, lastSold: 'never', daysUnsold: null },
      { productName: 'Kurti M Blue', categoryName: 'Dresses', stockQty: 9, valueAtCost: 2700, lastSold: '2026-10-05', daysUnsold: 85 },
      { productName: 'Ribbon', categoryName: 'Extras', stockQty: 50, valueAtCost: 200, lastSold: '2026-11-14', daysUnsold: 45 },
    ].sort((a, b) => b.valueAtCost - a.valueAtCost || a.productName.localeCompare(b.productName)))
    // The totals row of the report table adds up the value.
    expect(columnTotals(sinceDecember)).toEqual({ valueAtCost: 5600 })

    // Sold on the first day of the range: not slow. Sold the day before it: slow.
    expect((await s.run({ from: '2026-11-14', to: '2026-12-31' })).map((row) => row.productName)).toEqual(['Kurti M Blue', 'Saree'])
    expect((await s.run({ from: '2026-11-15', to: '2026-12-31' })).map((row) => row.productName)).toEqual(['Kurti M Blue', 'Saree', 'Ribbon'])
    expect((await s.run({ from: '2026-10-05', to: '2026-10-05' })).map((row) => row.productName)).toEqual(['Saree'])
    // The last day of the range changes nothing.
    expect(await s.run({ from: '2026-12-01', to: '2026-12-01' })).toEqual(sinceDecember)
  })

  it('leaves out what has no stock, and products that keep no stock count', async () => {
    const s = await shop()
    s.wait(60 * DAY)
    await adjustStock(s.ctx, s.admin, s.saree, -3, 'Damaged')
    await adjustStock(s.ctx, s.admin, s.ribbon, -60, 'Counted')
    const names = (await s.run({ from: '2026-12-01', to: '2026-12-31' })).map((row) => row.productName)
    expect(names).toEqual(['Kurti M Blue', 'Shawl'])
  })
})
