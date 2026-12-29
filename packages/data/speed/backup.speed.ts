import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { restoreBackup, setBackupPassword, writeBackup, type ByteSink, type ByteSource } from '../src/backup'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import { SHOP_TABLES, checkTotals, newId, openDatabase, shopContext } from '../src/index'

/*
 * Backup and restore of a shop of about 200,000 rows, through files on disk
 * (both databases and the backup), the way the phone does it:
 *   npm run speed -- backup
 * It prints the time, the size of the file and the most memory used. The
 * numbers are for this computer; a mid-range phone is several times slower.
 * The limits are loose: they are there to catch a change that makes it many
 * times slower or makes memory grow with the size of the shop.
 */
const PRODUCTS = 5_000
const CUSTOMERS = 1_000
const BILLS = 40_000 // each with 2 lines, 1 payment; plus stock movements and ledger rows
const PASSWORD = 'mango-tree-by-the-well'

function fileSink(file: string): ByteSink & { close(): void } {
  const fd = fs.openSync(file, 'w')
  return {
    async write(chunk) {
      fs.writeSync(fd, chunk)
    },
    close: () => fs.closeSync(fd),
  }
}

function fileSource(file: string): ByteSource & { close(): void } {
  const fd = fs.openSync(file, 'r')
  return {
    async read(length) {
      const buffer = new Uint8Array(length)
      const got = fs.readSync(fd, buffer, 0, length, null)
      return buffer.subarray(0, got)
    },
    close: () => fs.closeSync(fd),
  }
}

const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** Runs the work and reports the time and the highest memory seen while it ran. */
async function measured<T>(work: (sample: () => void) => Promise<T>): Promise<{ value: T; ms: number; peakRss: number; peakHeap: number; startRss: number }> {
  global.gc?.()
  const startRss = process.memoryUsage().rss
  let peakRss = startRss
  let peakHeap = 0
  const sample = () => {
    const now = process.memoryUsage()
    peakRss = Math.max(peakRss, now.rss)
    peakHeap = Math.max(peakHeap, now.heapUsed)
  }
  const timer = setInterval(sample, 5)
  const start = performance.now()
  try {
    const value = await work(sample)
    sample()
    return { value, ms: performance.now() - start, peakRss, peakHeap, startRss }
  } finally {
    clearInterval(timer)
  }
}

it('backs up and restores about 200,000 rows', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-backup-speed-'))
  try {
    // ---- a shop ----
    const raw = new Database(path.join(dir, 'shop.db'))
    raw.pragma('journal_mode = WAL')
    const opened = await openDatabase(betterSqliteDriver(raw))
    const ctx = shopContext(opened)
    const dev = opened.device.id
    const at = '2026-12-29T10:00:00.000Z'
    const stamp = [at, at, dev]
    raw.transaction(() => {
      const category = newId()
      raw.prepare('INSERT INTO categories (id, name, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?)').run(category, 'Grocery', ...stamp)
      const product = raw.prepare('INSERT INTO products (id, name, name_ml, barcode, category_id, purchase_price_paise, selling_price_paise, gst_rate, search_key, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      const products: string[] = []
      for (let i = 0; i < PRODUCTS; i += 1) {
        const id = newId()
        products.push(id)
        product.run(id, `Nirapara Rice ${i} kg`, 'നിറപറ അരി', `890${String(i).padStart(10, '0')}`, category, 4000 + i, 5000 + i, 5, `nirapara rice ${i} kg`, ...stamp)
      }
      const customer = raw.prepare('INSERT INTO customers (id, name, phone, address, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      const customers: string[] = []
      for (let i = 0; i < CUSTOMERS; i += 1) {
        const id = newId()
        customers.push(id)
        customer.run(id, `Customer ${i}`, `98${String(i).padStart(8, '0')}`, 'Near the temple, Main Road', ...stamp)
      }
      const invoice = raw.prepare("INSERT INTO invoices (id, number, bill_date, customer_id, status, payment_method, total_paise, tax_paise, user_name, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, 'paid', 'cash', ?, ?, 'Sneha', ?, ?, ?)")
      const item = raw.prepare('INSERT INTO invoice_items (id, invoice_id, line_no, product_id, name, unit, qty_m, unit_price_paise, gst_rate, taxable_paise, tax_paise, total_paise, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      const payment = raw.prepare("INSERT INTO invoice_payments (id, invoice_id, method, amount_paise, at, created_at, updated_at, device_id) VALUES (?, ?, 'cash', ?, ?, ?, ?, ?)")
      const movement = raw.prepare("INSERT INTO stock_movements (id, product_id, qty_m, kind, ref_table, ref_id, at, created_at, updated_at, device_id) VALUES (?, ?, ?, 'sale', 'invoices', ?, ?, ?, ?, ?)")
      const ledger = raw.prepare("INSERT INTO customer_ledger (id, customer_id, amount_paise, kind, invoice_id, at, created_at, updated_at, device_id) VALUES (?, ?, ?, 'credit_sale', ?, ?, ?, ?, ?)")
      for (let i = 0; i < BILLS; i += 1) {
        const id = newId()
        const who = i % 8 === 0 ? customers[i % CUSTOMERS] : null
        invoice.run(id, `INV-A-2627-${String(i + 1).padStart(5, '0')}`, '2026-12-29 10:30:00', who, 10_500 + i, 500, ...stamp)
        for (let line = 0; line < 2; line += 1) {
          const p = products[(i * 7 + line) % PRODUCTS]
          item.run(newId(), id, line + 1, p, `Nirapara Rice ${i % PRODUCTS} kg`, 'Nos', 1000, 5250, 5, 5000, 250, 5250, ...stamp)
          if (line === 0 || i % 4 === 0) movement.run(newId(), p, -1000, id, at, ...stamp)
        }
        payment.run(newId(), id, 10_500 + i, at, ...stamp)
        if (who) ledger.run(newId(), who, 10_500 + i, id, at, ...stamp)
      }
    })()
    let rows = 0
    const counts: Record<string, number> = {}
    for (const table of SHOP_TABLES) {
      counts[table] = (raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
      rows += counts[table]
    }
    console.log(`shop: ${rows.toLocaleString('en-IN')} rows; database file ${mb(fs.statSync(path.join(dir, 'shop.db')).size)}`)
    expect(rows).toBeGreaterThan(190_000)

    const key = await measured(() => setBackupPassword(ctx, PASSWORD))
    console.log(`key from the password (scrypt N=2^16, r=8, p=1):     ${key.ms.toFixed(0).padStart(6)} ms`)

    // ---- back up ----
    const backupFile = path.join(dir, 'shop.posbackup')
    const sink = fileSink(backupFile)
    const made = await measured((sample) => writeBackup(ctx, 'stored', sink, { onProgress: sample }))
    sink.close()
    const size = fs.statSync(backupFile).size
    expect(size).toBe(made.value.bytes)
    expect(made.value.rows).toBe(rows)
    console.log(`backup:  ${made.ms.toFixed(0).padStart(6)} ms  ${Math.round(rows / (made.ms / 1000)).toLocaleString('en-IN')} rows/s  file ${mb(size)} (${made.value.frames} frames)`)
    console.log(`         memory: ${mb(made.startRss)} before, ${mb(made.peakRss)} at most (process), JavaScript heap at most ${mb(made.peakHeap)}`)

    // ---- restore onto a new phone ----
    const rawTarget = new Database(path.join(dir, 'new-phone.db'))
    rawTarget.pragma('journal_mode = WAL')
    const target = betterSqliteDriver(rawTarget)
    const source = fileSource(backupFile)
    const restored = await measured((sample) => restoreBackup(target, source, PASSWORD, { onProgress: sample }))
    source.close()
    console.log(`restore: ${restored.ms.toFixed(0).padStart(6)} ms  ${Math.round(rows / (restored.ms / 1000)).toLocaleString('en-IN')} rows/s  (key, rows, totals rebuilt and checked, one transaction)`)
    console.log(`         memory: ${mb(restored.startRss)} before, ${mb(restored.peakRss)} at most (process), JavaScript heap at most ${mb(restored.peakHeap)}`)

    expect(restored.value.rows).toBe(rows)
    expect(restored.value.counts).toEqual(counts)
    expect(await checkTotals(target)).toEqual([])
    for (const totals of ['stock_levels', 'customer_balances']) {
      expect(rawTarget.prepare(`SELECT * FROM ${totals} ORDER BY 1`).all()).toEqual(raw.prepare(`SELECT * FROM ${totals} ORDER BY 1`).all())
    }
    // Row for row on the two largest tables, a page at a time.
    for (const table of ['invoice_items', 'stock_movements']) {
      const a = raw.prepare(`SELECT * FROM ${table} ORDER BY id`).iterate()
      const b = rawTarget.prepare(`SELECT * FROM ${table} ORDER BY id`).iterate()
      let same = 0
      for (const row of a) {
        if (JSON.stringify(row) !== JSON.stringify(b.next().value)) throw new Error(`${table}: row ${same} differs after the restore`)
        same += 1
      }
      b.return?.()
      expect(same).toBe(counts[table])
    }
    expect((await openDatabase(target)).device).toEqual(opened.device)

    // Loose limits for this computer.
    expect(made.ms).toBeLessThan(30_000)
    expect(restored.ms).toBeLessThan(60_000)
    // The heap must not grow with the shop: a page of rows is well under a megabyte.
    expect(made.peakHeap).toBeLessThan(200 * 1024 * 1024)
    expect(restored.peakHeap).toBeLessThan(200 * 1024 * 1024)
    raw.close()
    rawTarget.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
