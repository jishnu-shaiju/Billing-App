import Database from 'better-sqlite3'
import { beforeAll, describe, expect, it } from 'vitest'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import { checkTotals, getProductByCode, listProducts, listStockMovements, newId, openDatabase, searchKeyFor, shopContext, type Ctx } from '../src/index'

/*
 * A shop after about four years: 15,000 products, 3,000 customers,
 * 400,000 bills with 1.2 million lines and as many stock movements.
 * The limits below are for this computer. A mid-range phone is several times
 * slower, so each limit is set at a fifth of what a screen can bear (100 ms
 * for a scan or a key press, 300 ms for opening a list).
 */
const PRODUCTS = 15_000
const CUSTOMERS = 3_000
const BILLS = 400_000
const WORDS = ['Rice', 'Sugar', 'Milk', 'Tea', 'Soap', 'Oil', 'Atta', 'Dal', 'Salt', 'Biscuit', 'Tomato', 'Onion', 'Coffee', 'Ghee', 'Paste', 'Shampoo', 'Juice', 'Bread', 'Butter', 'Rava']
const BRANDS = ['Nirapara', 'Milma', 'Tata', 'Eastern', 'Double Horse', 'Brahmins', 'Aashirvaad', 'Kannan Devan', 'Medimix', 'Britannia']

let ctx: Ctx
let raw: Database.Database
const productIds: string[] = []
const customerIds: string[] = []

async function timed<T>(label: string, limitMs: number, work: () => Promise<T>): Promise<T> {
  await work() // once to warm the statement
  const runs = 5
  const start = performance.now()
  let result!: T
  for (let i = 0; i < runs; i += 1) result = await work()
  const ms = (performance.now() - start) / runs
  console.log(`${label.padEnd(58)} ${ms.toFixed(1).padStart(7)} ms  (limit ${limitMs})`)
  expect(ms).toBeLessThan(limitMs)
  return result
}

beforeAll(async () => {
  raw = new Database(':memory:')
  const opened = await openDatabase(betterSqliteDriver(raw))
  ctx = shopContext(opened)
  const dev = opened.device.id
  const at = '2023-01-01T00:00:00.000Z'
  let seed = 7
  const rand = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n
  const fill = raw.transaction(() => {
    const category = raw.prepare('INSERT INTO categories (id, name, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?)')
    const categories = Array.from({ length: 40 }, (_, i) => { const id = newId(); category.run(id, `Category ${i}`, at, at, dev); return id })
    const product = raw.prepare('INSERT INTO products (id, name, name_ml, barcode, item_code, category_id, selling_price_paise, purchase_price_paise, low_stock_m, search_key, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    for (let i = 0; i < PRODUCTS; i += 1) {
      const id = newId()
      const name = `${BRANDS[i % BRANDS.length]} ${WORDS[i % WORDS.length]} ${100 + (i % 9) * 50}g #${i}`
      const ml = i % 20 === 10 ? 'തക്കാളി' : null
      product.run(id, name, ml, String(8900000000000 + i), `P${i}`, categories[i % 40], 1000 + (i % 500) * 10, 800 + (i % 500) * 8, 5000, searchKeyFor(name, ml), at, at, dev)
      productIds.push(id)
    }
    const customer = raw.prepare('INSERT INTO customers (id, name, phone, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?)')
    for (let i = 0; i < CUSTOMERS; i += 1) { const id = newId(); customer.run(id, `Customer ${i}`, String(9800000000 + i), at, at, dev); customerIds.push(id) }
    const move = raw.prepare('INSERT INTO stock_movements (id, product_id, qty_m, kind, ref_table, ref_id, at, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    for (const id of productIds) move.run(newId(), id, 500_000_000, 'opening', null, null, at, at, at, dev)
    const invoice = raw.prepare("INSERT INTO invoices (id, number, bill_date, customer_id, status, payment_method, total_paise, received_paise, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, 'paid', 'cash', ?, ?, ?, ?, ?)")
    const item = raw.prepare('INSERT INTO invoice_items (id, invoice_id, line_no, product_id, name, qty_m, unit_price_paise, total_paise, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    const pay = raw.prepare("INSERT INTO invoice_payments (id, invoice_id, method, amount_paise, at, created_at, updated_at, device_id) VALUES (?, ?, 'cash', ?, ?, ?, ?, ?)")
    const start = Date.parse('2023-01-01T03:30:00.000Z')
    const step = (4 * 365 * 86_400_000) / BILLS
    for (let b = 0; b < BILLS; b += 1) {
      const when = new Date(start + b * step).toISOString()
      const id = newId(start + b * step)
      invoice.run(id, `INV-A-${b}`, when, rand(3) === 0 ? customerIds[rand(CUSTOMERS)] : null, 30_000, 30_000, when, when, dev)
      for (let line = 0; line < 3; line += 1) {
        const p = productIds[rand(PRODUCTS)]
        item.run(newId(), id, line, p, 'Item', 1000, 10_000, 10_000, when, when, dev)
        move.run(newId(), p, -1000, 'sale', 'invoices', id, when, when, when, dev)
      }
      pay.run(newId(), id, 30_000, when, when, when, dev)
    }
  })
  const began = performance.now()
  fill()
  const counts = raw.prepare('SELECT (SELECT COUNT(*) FROM invoices) AS bills, (SELECT COUNT(*) FROM invoice_items) AS lines, (SELECT COUNT(*) FROM stock_movements) AS moves').get()
  console.log(`sample made in ${((performance.now() - began) / 1000).toFixed(1)} s`, counts)
})

describe('a large shop stays fast', () => {
  it('scan: one product by barcode, with its stock', async () => {
    const found = await timed('scan a barcode', 20, () => getProductByCode(ctx, '8900000007777'))
    expect(found?.stock).toBeLessThanOrEqual(500_000)
  })

  it('product search while typing', async () => {
    expect(await timed('search "rice" (750 products match)', 60, () => listProducts(ctx, { search: 'rice', limit: 30 }))).toHaveLength(30)
    expect(await timed('search "tata milk 250"', 60, () => listProducts(ctx, { search: 'tata milk 250', limit: 30 }))).not.toHaveLength(0)
    expect(await timed('search "thakkali" (Manglish)', 60, () => listProducts(ctx, { search: 'thakkali', limit: 30 }))).toHaveLength(30)
    expect(await timed('search with no match', 60, () => listProducts(ctx, { search: 'qqqqzz', limit: 30 }))).toHaveLength(0)
    expect(await timed('search part of a barcode "0000777"', 60, () => listProducts(ctx, { search: '0000777', limit: 30 }))).not.toHaveLength(0)
  })

  it('product list pages and the low-stock list', async () => {
    await timed('first page of products', 60, () => listProducts(ctx, { limit: 50 }))
    await timed('page 200 of products', 60, () => listProducts(ctx, { limit: 50, offset: 10_000 }))
    await timed('low or out of stock list', 60, () => listProducts(ctx, { lowOnly: true, shopLowStock: 5, limit: 50 }))
  })

  it('bills: newest page, one day, one customer, one bill', async () => {
    const page = await timed('newest 50 bills', 60, () => ctx.db.all<{ id: string }>('SELECT id, number, bill_date, total_paise, status FROM invoices WHERE deleted_at IS NULL ORDER BY bill_date DESC LIMIT 50'))
    await timed('bills of one day', 60, () => ctx.db.all("SELECT id, number, total_paise FROM invoices WHERE deleted_at IS NULL AND bill_date >= '2025-06-01' AND bill_date < '2025-06-02' ORDER BY bill_date DESC"))
    await timed('totals of one month', 60, () => ctx.db.get("SELECT COUNT(*) AS n, SUM(total_paise) AS total FROM invoices WHERE deleted_at IS NULL AND bill_date >= '2025-06-01' AND bill_date < '2025-07-01'"))
    await timed('bills of one customer', 60, () => ctx.db.all('SELECT id, number, total_paise FROM invoices WHERE customer_id = ? AND deleted_at IS NULL ORDER BY bill_date DESC LIMIT 50', [customerIds[5]]))
    await timed('find a bill by its number', 20, () => ctx.db.get("SELECT id FROM invoices WHERE number = 'INV-A-123456'"))
    await timed('lines of one bill', 20, () => ctx.db.all('SELECT name, qty_m, total_paise FROM invoice_items WHERE invoice_id = ? ORDER BY line_no', [page[0].id]))
  })

  it('stock history of one product', async () => {
    await timed('last 100 movements of a product', 20, () => listStockMovements(ctx, productIds[42]))
  })

  it('running totals still equal the sums of 1.6 million rows', async () => {
    const began = performance.now()
    expect(await checkTotals(ctx.db)).toEqual([])
    console.log(`full check of the running totals: ${(performance.now() - began).toFixed(0)} ms (done at backup time, not on a screen)`)
  })
})
