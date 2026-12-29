import Database from 'better-sqlite3'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  checkBackupPassword, hasBackupPassword, lastBackup, listBackupLog, memorySink, memorySource, readBackupHeader, restoreBackup, setBackupPassword, storedBackupKey, writeBackup,
  BACKUP_KDF_COST, backupPasswordError, type BackupSummary, type RestoreReport,
} from '../src/backup'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import {
  BASE_TABLES, LOCAL_TABLES, MIGRATIONS, SHOP_TABLES, ShopError, Users, checkTotals, ensureDevice, insertRow, migrate, newId, nextBillNumber, openDatabase, previewBillNumber, saveSettings, shopContext,
  softDelete, type Actor, type Ctx, type Migration, type SqlDriver,
} from '../src/index'

/*
 * Backup and restore, end to end: a shop is made on one "phone", backed up,
 * and restored onto a second, new one. Then every way of spoiling the file.
 */

const BACKUP_PASSWORD = 'mango-tree-by-the-well'
const SIGN_IN = 'shop-owner-77'
/** A light scrypt cost so the tests are quick. One test uses the real cost. */
const cost = { N: 2 ** 10, r: 8, p: 1 }

const blank = (): SqlDriver => betterSqliteDriver(new Database(':memory:'))

async function dump(db: SqlDriver, tables: readonly string[]): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const table of tables) out[table] = await db.all(`SELECT * FROM ${table} ORDER BY 1`)
  return out
}

const TOTALS = ['stock_levels', 'customer_balances', 'supplier_balances'] as const

async function shopRows(db: SqlDriver): Promise<number> {
  let rows = 0
  for (const table of SHOP_TABLES) rows += (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0
  return rows
}

interface Shop {
  db: SqlDriver
  ctx: Ctx
  admin: Actor
  blobId: string
  products: string[]
}

/** A small shop with something in every shop table. */
async function makeShop(): Promise<Shop> {
  const db = blank()
  const opened = await openDatabase(db, { deviceName: 'Counter phone' })
  // Not the letter a new install would pick, so the test shows it is kept.
  await db.run("UPDATE devices SET bill_letter = 'K' WHERE id = ?", [opened.device.id])
  let clock = Date.parse('2026-12-29T04:30:00.000Z')
  const ctx = shopContext({ ...opened, device: { ...opened.device, billLetter: 'K' } }, () => new Date((clock += 1000)))

  // A second phone that was retired: its row must come along, and must not be mistaken for this one.
  await db.run('INSERT INTO devices (id, name, bill_letter, created_at, updated_at, deleted_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [newId(), 'Old tablet', 'A', '2026-01-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', opened.device.id])

  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: SIGN_IN })
  const admin: Actor = { id: first.user.id, name: first.user.fullName }
  const cashier = await users.createUser(admin, { username: 'anu', fullName: 'Anu', password: 'counter-desk-41', role: 'Cashier' })
  await users.setPin(admin, cashier, '4821')
  await users.setPermissions(admin, cashier, ['discount', 'refund', 'stock', 'reports', 'products', 'customers'])
  await saveSettings(ctx, admin, { storeName: 'Sneha Stores', invoicePrefix: 'SS', defaultGstRate: 12.5, receiptFooter: 'നന്ദി, വീണ്ടും വരിക' })

  const supplier = await insertRow(ctx, 'suppliers', { name: 'Kochi Traders', phone: '9847000001', payment_days: 15 })
  // The child category has the smaller id: rows go back in id order, so the parent arrives after the child.
  const childId = newId(1_000)
  const parentId = newId(2_000)
  await insertRow(ctx, 'categories', { name: 'Grocery', default_supplier_id: supplier, default_gst_rate: 5 }, parentId)
  await insertRow(ctx, 'categories', { name: 'Rice', parent_id: parentId, default_gst_rate: 2.5 }, childId)

  const products: string[] = []
  for (let i = 0; i < 12; i += 1) {
    products.push(await insertRow(ctx, 'products', {
      name: `Product ${i}`, name_ml: i % 2 ? 'അരി' : null, barcode: `890${String(i).padStart(10, '0')}`, category_id: childId, supplier_id: i % 3 ? supplier : null,
      purchase_price_paise: 4000 + i, selling_price_paise: 5000 + i, gst_rate: i % 2 ? 12.5 : 5, search_key: `product ${i}`,
    }))
  }
  let blobId = ''
  for (const [i, product] of products.entries()) {
    await insertRow(ctx, 'stock_movements', { product_id: product, qty_m: 50_000 + i, kind: 'opening', at: ctx.now().toISOString() })
    const out = await insertRow(ctx, 'stock_movements', { product_id: product, qty_m: -1500, kind: 'sale', at: ctx.now().toISOString() })
    if (i === 3) await softDelete(ctx, 'stock_movements', out)
    // No shop table has a BLOB column, but SQLite keeps bytes in any column, and the file must carry them.
    if (i === 5) blobId = await insertRow(ctx, 'stock_movements', { product_id: product, qty_m: 1, kind: 'adjust', note: new Uint8Array([0, 255, 1, 128, 10, 13, 0]), at: ctx.now().toISOString() })
  }

  const customers: string[] = []
  for (let i = 0; i < 5; i += 1) customers.push(await insertRow(ctx, 'customers', { name: `Customer ${i} "Rahim's"`, phone: `98950000${i}0`, credit_limit_paise: 500_000 }))
  for (const [i, customer] of customers.entries()) {
    await insertRow(ctx, 'customer_ledger', { customer_id: customer, amount_paise: 120_000 + i, kind: 'credit_sale', at: ctx.now().toISOString() })
    const paid = await insertRow(ctx, 'customer_ledger', { customer_id: customer, amount_paise: -20_000, kind: 'payment', method: 'upi', at: ctx.now().toISOString() })
    if (i === 1) await softDelete(ctx, 'customer_ledger', paid)
  }
  await insertRow(ctx, 'supplier_ledger', { supplier_id: supplier, amount_paise: 900_000, kind: 'purchase', at: ctx.now().toISOString() })
  await insertRow(ctx, 'supplier_ledger', { supplier_id: supplier, amount_paise: -400_000, kind: 'payment', at: ctx.now().toISOString() })

  const session = await insertRow(ctx, 'cash_sessions', { opened_at: ctx.now().toISOString(), opened_by: admin.id, opening_cash_paise: 200_000 })
  await insertRow(ctx, 'cash_movements', { session_id: session, kind: 'out', amount_paise: 5000, reason: 'Tea', at: ctx.now().toISOString() })

  for (let i = 0; i < 7; i += 1) {
    const number = await nextBillNumber(ctx, 'invoice', 'SS', new Date('2026-12-29T05:00:00.000Z'))
    const invoice = await insertRow(ctx, 'invoices', {
      number, bill_date: '2026-12-29 10:30:00', customer_id: i % 2 ? customers[i % 5] : null, status: 'paid', payment_method: 'cash', total_paise: 10_500, tax_paise: 500, user_id: admin.id,
      user_name: admin.name, cash_session_id: session,
    })
    for (let line = 0; line < 3; line += 1) {
      await insertRow(ctx, 'invoice_items', { invoice_id: invoice, line_no: line + 1, product_id: line === 2 ? null : products[(i + line) % 12], name: `Line ${line}`, qty_m: 1500, unit_price_paise: 3500, gst_rate: 2.5, total_paise: 3500 })
    }
    await insertRow(ctx, 'invoice_payments', { invoice_id: invoice, method: 'cash', amount_paise: 10_500, cash_session_id: session, at: ctx.now().toISOString() })
  }
  await insertRow(ctx, 'held_bills', { kind: 'held', reference: 'Table by the door', customer_id: customers[0], payload: JSON.stringify({ lines: [{ id: products[0], qty: 2 }] }), total_paise: 7000 })
  return { db, ctx, admin, blobId, products }
}

async function backUp(shop: Shop, pageRows = 5): Promise<{ file: Uint8Array; summary: BackupSummary }> {
  const sink = memorySink()
  const summary = await writeBackup(shop.ctx, 'stored', sink, { pageRows })
  expect(sink.size).toBe(summary.bytes)
  return { file: sink.bytes(), summary }
}

/** Where the header ends and where each frame lies, read from the layout in format.ts. */
function layout(file: Uint8Array): { headerEnd: number; frames: Array<{ start: number; end: number; kind: number }> } {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const headerEnd = 8 + 4 + view.getUint32(8) + 32
  const frames: Array<{ start: number; end: number; kind: number }> = []
  for (let at = headerEnd; at < file.length; ) {
    const end = at + 33 + view.getUint32(at + 5)
    frames.push({ start: at, end, kind: file[at] })
    at = end
  }
  return { headerEnd, frames }
}

const join = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

describe('restore onto a new phone', () => {
  let shop: Shop
  let file: Uint8Array
  let summary: BackupSummary
  let target: SqlDriver
  let report: RestoreReport

  beforeAll(async () => {
    shop = await makeShop()
    await setBackupPassword(shop.ctx, BACKUP_PASSWORD, { cost })
    ;({ file, summary } = await backUp(shop))
    target = blank()
    report = await restoreBackup(target, memorySource(file), BACKUP_PASSWORD, { fileName: 'shop-backup-20261229-101500-K.posbackup', userName: 'Sneha' })
  }, 60_000)

  it('has something in every shop table and several pages for the large ones', async () => {
    for (const table of BASE_TABLES) expect(summary.counts[table], table).toBeGreaterThan(0)
    expect(summary.rows).toBe(await shopRows(shop.db))
    expect(summary.header.totalRows).toBe(summary.rows)
    // 5 rows to a page: 24 stock movements alone need 5 frames.
    expect(summary.frames).toBeGreaterThan(BASE_TABLES.length + 10)
    expect(layout(file).frames).toHaveLength(summary.frames)
  })

  it('brings back every shop table row for row', async () => {
    expect(report.rows).toBe(summary.rows)
    expect(report.counts).toEqual(summary.counts)
    expect(report.frames).toBe(summary.frames)
    expect(report.bytes).toBe(file.length)
    const before = await dump(shop.db, SHOP_TABLES)
    const after = await dump(target, SHOP_TABLES)
    for (const table of SHOP_TABLES) expect(after[table], table).toEqual(before[table])
  })

  it('keeps bytes as bytes, decimals as decimals and Malayalam as written', async () => {
    const note = await target.get<{ note: Uint8Array; kind: string }>('SELECT note, typeof(note) AS kind FROM stock_movements WHERE id = ?', [shop.blobId])
    expect(note?.kind).toBe('blob')
    expect([...(note?.note ?? [])]).toEqual([0, 255, 1, 128, 10, 13, 0])
    expect(await target.all('SELECT DISTINCT gst_rate, typeof(gst_rate) AS kind FROM products ORDER BY 1')).toEqual([{ gst_rate: 5, kind: 'real' }, { gst_rate: 12.5, kind: 'real' }])
    expect((await target.get<{ name_ml: string }>('SELECT name_ml FROM products WHERE name_ml IS NOT NULL'))?.name_ml).toBe('അരി')
  })

  it('makes the running totals again, equal to the old phone and to the rows', async () => {
    expect(await dump(target, TOTALS)).toEqual(await dump(shop.db, TOTALS))
    expect(await checkTotals(target)).toEqual([])
    expect((await target.get<{ n: number }>('SELECT COUNT(*) AS n FROM stock_levels'))?.n).toBe(12)
    // The row marked deleted is out of the sum on both.
    expect((await target.get<{ total: number }>('SELECT total FROM stock_levels WHERE product_id = ?', [shop.products[3]]))?.total).toBe(50_003)
  })

  it('gives the new phone the identity of the old one, and its bill numbers go on', async () => {
    expect(report.device).toEqual({ id: shop.ctx.device.id, name: 'Counter phone', billLetter: 'K' })
    expect(report.replacedUnusedDevice).toBe(false)
    const opened = await openDatabase(target, { deviceName: 'Some other name' })
    expect(opened.device).toEqual(report.device)
    expect(opened.migration.applied).toEqual([])
    expect(await ensureDevice(target)).toEqual(report.device)
    const ctx = shopContext(opened, () => new Date('2026-12-30T05:00:00.000Z'))
    expect(await previewBillNumber(ctx, 'invoice', 'SS')).toBe('SS-K-2627-00008')
    await target.transaction(async (tx) => {
      expect(await nextBillNumber({ ...ctx, db: tx }, 'invoice', 'SS')).toBe('SS-K-2627-00008')
      throw new Error('undo') // leave the restored shop as it was for the other tests
    }).catch((error: Error) => expect(error.message).toBe('undo'))
  })

  it('lets the same people sign in', async () => {
    const ctx = shopContext(await openDatabase(target))
    // Signing in writes last_login_at and the activity log; do it in a transaction that is undone.
    await target.transaction(async (tx) => {
      const users = new Users({ ...ctx, db: tx })
      expect(await users.needsSetup()).toBe(false)
      expect(await users.signIn('sneha', SIGN_IN)).toMatchObject({ username: 'sneha', role: 'Admin' })
      const anu = (await users.listUsers()).find((u) => u.username === 'anu')
      expect(anu?.permissions.length).toBeGreaterThan(0)
      expect(await users.signInWithPin(anu?.id as string, '4821')).toMatchObject({ username: 'anu', role: 'Cashier' })
      await expect(users.signIn('sneha', 'not-the-password')).rejects.toThrow(ShopError)
      throw new Error('undo')
    }).catch((error: Error) => expect(error.message).toBe('undo'))
  })

  it('carries the backup key over, so the daily backup goes on without asking', async () => {
    const ctx = shopContext(await openDatabase(target))
    expect(await hasBackupPassword(ctx)).toBe(true)
    expect(await checkBackupPassword(ctx, BACKUP_PASSWORD)).toBe(true)
    expect(await checkBackupPassword(ctx, 'some-other-words')).toBe(false)
    const again = memorySink()
    await writeBackup(ctx, 'stored', again)
    const third = blank()
    const second = await restoreBackup(third, memorySource(again.bytes()), BACKUP_PASSWORD)
    expect(second.rows).toBe(summary.rows)
    expect(await dump(third, SHOP_TABLES)).toEqual(await dump(shop.db, SHOP_TABLES))
  })

  it('writes the restore into the history of the new phone, and brings nothing else that was local', async () => {
    const ctx = shopContext(await openDatabase(target))
    const log = await listBackupLog(ctx)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'restored', fileName: 'shop-backup-20261229-101500-K.posbackup', bytes: file.length, userName: 'Sneha', kind: null, error: null })
    expect(await lastBackup(ctx)).toBeNull()
    expect((await target.get<{ n: number }>('SELECT COUNT(*) AS n FROM print_jobs'))?.n).toBe(0)
  })

  it('says what the file is without the password', async () => {
    const header = await readBackupHeader(memorySource(file))
    expect(header).toEqual(summary.header)
    expect(header).toMatchObject({ app: 'shop-backup', format: 1, schemaVersion: MIGRATIONS.length, shopName: 'Sneha Stores', device: { id: shop.ctx.device.id, name: 'Counter phone', billLetter: 'K' }, pageRows: 5 })
    expect(header.counts.invoices).toBe(7)
    expect(header.counts.invoice_items).toBe(21)
    expect(header.tables).toEqual([...SHOP_TABLES])
    expect(header.kdf).toMatchObject({ name: 'scrypt', ...cost })
  })

  it('shows nothing of the shop outside the header, and holds neither key nor password', async () => {
    const text = Buffer.from(file).toString('latin1')
    const afterHeader = text.slice(layout(file).headerEnd)
    // '$2b$' is the start of a password hash. (A shorter needle such as '$2' turns up by chance in a few thousand random bytes.)
    for (const secret of ['Customer', 'Rahim', 'Product', 'sneha', '$2b$', 'Kochi', 'INSERT', 'invoice']) expect(afterHeader).not.toContain(secret)
    const key = await storedBackupKey(shop.db)
    expect(key).not.toBeNull()
    expect(text).not.toContain(BACKUP_PASSWORD)
    expect(text).not.toContain(Buffer.from(key?.key as Uint8Array).toString('hex'))
    expect(Buffer.from(file).includes(Buffer.from(key?.key as Uint8Array))).toBe(false)
    // The key and the backup history are local: no table of the phone's own is in the file.
    for (const table of LOCAL_TABLES) expect(summary.header.tables).not.toContain(table)
  })

  it('restores into a database the app has already opened (the unused device row gives way)', async () => {
    const db = blank()
    const fresh = await openDatabase(db)
    expect(fresh.device.id).not.toBe(shop.ctx.device.id)
    const again = await restoreBackup(db, memorySource(file), BACKUP_PASSWORD)
    expect(again.replacedUnusedDevice).toBe(true)
    expect(await dump(db, SHOP_TABLES)).toEqual(await dump(shop.db, SHOP_TABLES))
    expect((await openDatabase(db)).device).toEqual(report.device)
  })

  it('works whatever the page size and the statement size', async () => {
    for (const [pageRows, maxVariables] of [[1, 1], [3, 40], [1000, 900], [7, 32_000]] as const) {
      const sink = memorySink()
      await writeBackup(shop.ctx, 'stored', sink, { pageRows })
      const db = blank()
      await restoreBackup(db, memorySource(sink.bytes()), BACKUP_PASSWORD, { maxVariables })
      expect(await dump(db, SHOP_TABLES), `${pageRows}/${maxVariables}`).toEqual(await dump(shop.db, SHOP_TABLES))
    }
  })

  it('tells how far it has got', async () => {
    const wrote: number[] = []
    const sink = memorySink()
    await writeBackup(shop.ctx, 'stored', sink, { pageRows: 10, onProgress: (p) => wrote.push(p.rowsDone / p.rowsTotal) })
    const keySteps: number[] = []
    const read: Array<{ table: string; rowsDone: number; rowsTotal: number }> = []
    await restoreBackup(blank(), memorySource(sink.bytes()), BACKUP_PASSWORD, { onKeyProgress: (f) => keySteps.push(f), onProgress: (p) => read.push(p) })
    expect(wrote.at(-1)).toBe(1)
    expect(wrote).toEqual([...wrote].sort((a, b) => a - b))
    // The last table that has rows; later parts of the schema are still empty in this shop.
    expect(read.at(-1)).toMatchObject({ rowsDone: summary.rows, rowsTotal: summary.rows })
    expect(SHOP_TABLES).toContain(read.at(-1)!.table)
    expect(read.length).toBe(wrote.length)
    expect(keySteps.at(-1)).toBe(1)
    expect(keySteps.length).toBeGreaterThan(5)
    expect(keySteps.length).toBeLessThanOrEqual(101)
  })

  // ---- refusals. One target is used for all of them: each must leave it as it found it. ----

  describe('a file that must not be restored', () => {
    let empty: SqlDriver
    const untouched = async () => {
      expect(await empty.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([])
    }
    const refused = async (bytes: Uint8Array, message: RegExp, password = BACKUP_PASSWORD) => {
      const attempt = restoreBackup(empty, memorySource(bytes), password)
      await expect(attempt).rejects.toThrow(message)
      await expect(attempt).rejects.toBeInstanceOf(ShopError)
    }
    const DAMAGED = /^The backup file is damaged and cannot be restored\.$/
    const CUT_OFF = /^The backup file is not complete\. Copy it to this phone again and try once more\.$/

    beforeAll(() => {
      empty = blank()
    })

    it('a wrong password', async () => {
      await refused(file, /^That is not the password this backup was made with\.$/, 'mango-tree-by-the-wall')
      await refused(file, /not the password/, '')
      await untouched()
    })

    it('one changed byte, wherever it is', async () => {
      // A small file (a new shop with one category), spoiled at every single byte in turn…
      const small = blank()
      const smallCtx = shopContext(await openDatabase(small))
      await setBackupPassword(smallCtx, BACKUP_PASSWORD, { cost })
      await insertRow(smallCtx, 'categories', { name: 'Grocery' })
      const smallSink = memorySink()
      expect((await writeBackup(smallCtx, 'stored', smallSink)).frames).toBe(3)
      const tries: Array<{ file: Uint8Array; at: number }> = []
      for (let at = 0; at < smallSink.size; at += 1) tries.push({ file: smallSink.bytes(), at })
      // …and the large one at the nine leading bytes of its first frames, at every 331st byte, and in its last 40.
      const places = new Set<number>()
      const { headerEnd, frames } = layout(file)
      for (let at = headerEnd; at < file.length; at += 331) places.add(at)
      for (let at = file.length - 40; at < file.length; at += 1) places.add(at)
      for (const frame of frames.slice(0, 4)) for (let at = frame.start; at < frame.start + 9; at += 1) places.add(at)
      for (const at of places) tries.push({ file, at })
      expect(tries.length).toBeGreaterThan(smallSink.size + 100)
      const said = new Set<string>()
      for (const { file: whole, at } of tries) {
        const spoiled = whole.slice()
        spoiled[at] ^= 1 << (at % 8)
        const error = await restoreBackup(empty, memorySource(spoiled), BACKUP_PASSWORD).then(() => null, (e: unknown) => e)
        if (!(error instanceof ShopError)) throw new Error(`A changed byte at ${at} of ${whole.length} was not refused properly: ${String(error)}`)
        said.add(error.message)
      }
      // Never "wrong password" and never a raw error: a spoiled file is called damaged, not complete, or not a backup.
      expect([...said].sort()).toEqual([
        'The backup file is damaged and cannot be restored.',
        'The backup file is not complete. Copy it to this phone again and try once more.',
        'This file is not a backup made by this app.',
      ])
      await untouched()
    }, 120_000)

    it('a file cut short, at any length', async () => {
      const { headerEnd, frames } = layout(file)
      const lengths = new Set<number>([0, 1, 7, 8, 11, 12, headerEnd - 1, headerEnd, headerEnd + 1, file.length - 1, file.length - 17])
      for (const frame of frames) for (const at of [frame.start, frame.start + 20, frame.start + 33, frame.end - 1]) lengths.add(at)
      for (let at = 0; at < file.length; at += 211) lengths.add(at)
      for (const length of lengths) {
        const error = await restoreBackup(empty, memorySource(file.subarray(0, length)), BACKUP_PASSWORD).then(() => null, (e: unknown) => e)
        if (!(error instanceof ShopError)) throw new Error(`A file cut to ${length} of ${file.length} bytes was not refused properly: ${String(error)}`)
        expect(error.message, String(length)).toMatch(length < 8 ? /^This file is not a backup made by this app\.$/ : CUT_OFF)
      }
      // Cut exactly before the end frame: every frame there is whole and good, and still it is refused.
      await refused(file.subarray(0, frames[frames.length - 1].start), CUT_OFF)
      await untouched()
    }, 60_000)

    it('frames swapped, left out, repeated, or added after the end', async () => {
      const { headerEnd, frames } = layout(file)
      const head = file.subarray(0, headerEnd)
      const part = (i: number) => file.subarray(frames[i].start, frames[i].end)
      const all = frames.map((_, i) => part(i))
      const swap = [...all]
      ;[swap[2], swap[3]] = [swap[3], swap[2]]
      await refused(join(head, ...swap), DAMAGED)

      // Swapped, with the counters put right by hand: the seal still knows the place of each.
      const a = part(2).slice()
      const b = part(3).slice()
      const counterA = a.slice(1, 5)
      a.set(b.subarray(1, 5), 1)
      b.set(counterA, 1)
      const relabelled = [...all]
      relabelled[2] = b
      relabelled[3] = a
      await refused(join(head, ...relabelled), DAMAGED)

      await refused(join(head, ...all.filter((_, i) => i !== 4)), DAMAGED)
      await refused(join(head, ...all.slice(0, 3), all[2], ...all.slice(3)), DAMAGED)
      await refused(join(file, Uint8Array.of(0)), DAMAGED)
      await refused(join(file, all[all.length - 1]), DAMAGED)
      // The end frame moved up to hide the rows after it.
      const end = all[all.length - 1].slice()
      end.set(all[5].subarray(1, 5), 1)
      await refused(join(head, ...all.slice(0, 5), end), DAMAGED)
      await untouched()
    })

    it('a frame from another backup of the same shop, made with the same key', async () => {
      const other = (await backUp(shop)).file
      const theirs = layout(other)
      const { headerEnd, frames } = layout(file)
      expect(theirs.frames.length).toBe(frames.length)
      const ours = frames.map((f) => file.subarray(f.start, f.end))
      ours[2] = other.subarray(theirs.frames[2].start, theirs.frames[2].end)
      await refused(join(file.subarray(0, headerEnd), ...ours), DAMAGED)
      // Their header on our frames.
      await refused(join(other.subarray(0, theirs.headerEnd), file.subarray(headerEnd)), DAMAGED)
      await untouched()
    })

    it('something that is not a backup at all', async () => {
      await refused(new Uint8Array(0), /^This file is not a backup made by this app\.$/)
      await refused(new TextEncoder().encode('SQLite format 3\0 and then a great deal more of it, as a database file would have'), /not a backup made by this app/)
      await untouched()
      // …and after all that, the good file still goes in.
      const good = await restoreBackup(empty, memorySource(file), BACKUP_PASSWORD)
      expect(good.rows).toBe(summary.rows)
      expect(await dump(empty, SHOP_TABLES)).toEqual(await dump(shop.db, SHOP_TABLES))
    })
  })

  describe('a phone that already has a shop', () => {
    it('is not written over', async () => {
      const other = await makeShop()
      const before = await dump(other.db, [...SHOP_TABLES, ...TOTALS, 'local_meta'])
      await expect(restoreBackup(other.db, memorySource(file), BACKUP_PASSWORD)).rejects.toThrow(/^This phone already has shop records\. A backup can only be restored onto a new, empty app\.$/)
      expect(await dump(other.db, [...SHOP_TABLES, ...TOTALS, 'local_meta'])).toEqual(before)
      // The restored phone itself is no longer empty either.
      await expect(restoreBackup(target, memorySource(file), BACKUP_PASSWORD)).rejects.toThrow(/already has shop records/)
    }, 30_000)

    it('even when all it has is one record', async () => {
      const db = blank()
      const ctx = shopContext(await openDatabase(db))
      await insertRow(ctx, 'categories', { name: 'Grocery' })
      await expect(restoreBackup(db, memorySource(file), BACKUP_PASSWORD)).rejects.toThrow(/already has shop records/)
      expect(await shopRows(db)).toBe(2)

      // A second device row means another phone has been here: not a new install.
      const two = blank()
      const opened = await openDatabase(two)
      await two.run('INSERT INTO devices (id, name, bill_letter, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?)', [newId(), 'Phone 2', 'B', 'x', 'x', opened.device.id])
      await expect(restoreBackup(two, memorySource(file), BACKUP_PASSWORD)).rejects.toThrow(/already has shop records/)
    })
  })

  it('undoes everything when the rows do not hold together', async () => {
    // A backup whose bill lines point at a bill that is not there. Such a file cannot come from the app
    // (the database refuses the row), so the link is broken with foreign keys switched off for a moment.
    const raw = new Database(':memory:')
    const db = betterSqliteDriver(raw)
    const ctx = shopContext(await openDatabase(db))
    await setBackupPassword(ctx, BACKUP_PASSWORD, { cost })
    raw.pragma('foreign_keys = OFF')
    await insertRow(ctx, 'invoice_items', { invoice_id: newId(), line_no: 1, name: 'Orphan', qty_m: 1000 })
    raw.pragma('foreign_keys = ON')
    const sink = memorySink()
    await writeBackup(ctx, 'stored', sink)
    const fresh = blank()
    await openDatabase(fresh)
    const before = await dump(fresh, [...SHOP_TABLES, 'local_meta', 'backup_log'])
    const attempt = restoreBackup(fresh, memorySource(sink.bytes()), BACKUP_PASSWORD)
    await expect(attempt).rejects.toThrow(/^The backup could not be restored\. Nothing was changed on this phone\.$/)
    await expect(attempt).rejects.toBeInstanceOf(ShopError)
    expect(await dump(fresh, [...SHOP_TABLES, 'local_meta', 'backup_log'])).toEqual(before)
    // The database is not left inside a transaction.
    await fresh.run("INSERT INTO local_meta (key, value) VALUES ('still', 'works')")
  })
})

describe('an empty shop', () => {
  it('backs up and restores', async () => {
    const db = blank()
    const opened = await openDatabase(db, { deviceName: 'Brand new' })
    const ctx = shopContext(opened)
    await setBackupPassword(ctx, BACKUP_PASSWORD, { cost })
    const sink = memorySink()
    const summary = await writeBackup(ctx, 'stored', sink)
    expect(summary.rows).toBe(1) // the phone's own device row
    expect(summary.header.shopName).toBeNull()
    expect(summary.frames).toBe(2)

    const target = blank()
    const report = await restoreBackup(target, memorySource(sink.bytes()), BACKUP_PASSWORD)
    expect(report.rows).toBe(1)
    expect((await openDatabase(target)).device).toEqual(opened.device)
    expect(await dump(target, SHOP_TABLES)).toEqual(await dump(db, SHOP_TABLES))
    expect(await new Users(shopContext(await openDatabase(target))).needsSetup()).toBe(true)
  })
})

describe('the backup password', () => {
  it('must be set before a backup can be made', async () => {
    const ctx = shopContext(await openDatabase(blank()))
    expect(await hasBackupPassword(ctx)).toBe(false)
    expect(await checkBackupPassword(ctx, BACKUP_PASSWORD)).toBe(false)
    const sink = memorySink()
    await expect(writeBackup(ctx, 'stored', sink)).rejects.toThrow(/^Set the backup password first\. A backup cannot be made without it\.$/)
    expect(sink.size).toBe(0)
  })

  it('is refused when too short or too long', async () => {
    const ctx = shopContext(await openDatabase(blank()))
    expect(backupPasswordError('1234567')).toBe('The backup password must have at least 8 characters.')
    expect(backupPasswordError('x'.repeat(201))).toBe('The backup password is too long.')
    expect(backupPasswordError(12345678)).toMatch(/at least 8/)
    expect(backupPasswordError('12345678')).toBeNull()
    await expect(setBackupPassword(ctx, 'short', { cost })).rejects.toThrow(ShopError)
    expect(await hasBackupPassword(ctx)).toBe(false)
    await expect(writeBackup(ctx, { password: 'short' }, memorySink(), { cost })).rejects.toThrow(/at least 8 characters/)
  })

  it('is kept only as a key, at the real cost, and is checked', async () => {
    const db = blank()
    const ctx = shopContext(await openDatabase(db))
    const steps: number[] = []
    await setBackupPassword(ctx, BACKUP_PASSWORD, { onKeyProgress: (f) => steps.push(f) })
    expect(steps.at(-1)).toBe(1)
    const meta = await db.all<{ key: string; value: string }>('SELECT key, value FROM local_meta ORDER BY key')
    expect(meta.map((m) => m.key)).toEqual(['backup_kdf', 'backup_key', 'device_id'])
    expect(JSON.stringify(meta)).not.toContain(BACKUP_PASSWORD)
    const stored = await storedBackupKey(db)
    expect(stored?.kdf).toMatchObject({ name: 'scrypt', ...BACKUP_KDF_COST })
    expect(stored?.kdf.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(stored?.key).toHaveLength(32)
    expect(await checkBackupPassword(ctx, BACKUP_PASSWORD)).toBe(true)
    expect(await checkBackupPassword(ctx, BACKUP_PASSWORD.toUpperCase())).toBe(false)

    // A file made at the real cost restores with the password alone.
    const sink = memorySink()
    await writeBackup(ctx, 'stored', sink)
    expect((await restoreBackup(blank(), memorySource(sink.bytes()), BACKUP_PASSWORD)).rows).toBe(1)
  }, 30_000)

  it('can be changed: new backups need the new one, old files still open with the old one', async () => {
    const ctx = shopContext(await openDatabase(blank()))
    await setBackupPassword(ctx, 'the-first-password', { cost })
    const old = memorySink()
    await writeBackup(ctx, 'stored', old)
    await setBackupPassword(ctx, 'the-second-password', { cost })
    const fresh = memorySink()
    await writeBackup(ctx, 'stored', fresh)
    expect(await checkBackupPassword(ctx, 'the-first-password')).toBe(false)
    expect(await checkBackupPassword(ctx, 'the-second-password')).toBe(true)
    await expect(restoreBackup(blank(), memorySource(fresh.bytes()), 'the-first-password')).rejects.toThrow(/not the password/)
    expect((await restoreBackup(blank(), memorySource(fresh.bytes()), 'the-second-password')).rows).toBe(1)
    const target = blank()
    expect((await restoreBackup(target, memorySource(old.bytes()), 'the-first-password')).rows).toBe(1)
    // The phone restored from the old file makes its backups with the old password's key.
    expect(await checkBackupPassword(shopContext(await openDatabase(target)), 'the-first-password')).toBe(true)
  })

  it('a backup can be made with a password of its own, without touching the stored key', async () => {
    const db = blank()
    const ctx = shopContext(await openDatabase(db))
    const sink = memorySink()
    await writeBackup(ctx, { password: 'only-for-this-file' }, sink, { cost })
    expect(await hasBackupPassword(ctx)).toBe(false)
    await expect(restoreBackup(blank(), memorySource(sink.bytes()), BACKUP_PASSWORD)).rejects.toThrow(/not the password/)
    expect((await restoreBackup(blank(), memorySource(sink.bytes()), 'only-for-this-file')).rows).toBe(1)
  })

  it('two backups of the same shop are different files', async () => {
    const ctx = shopContext(await openDatabase(blank()))
    await setBackupPassword(ctx, BACKUP_PASSWORD, { cost })
    const a = memorySink()
    const b = memorySink()
    await writeBackup(ctx, 'stored', a)
    await writeBackup(ctx, 'stored', b)
    expect((await readBackupHeader(memorySource(a.bytes()))).fileId).not.toBe((await readBackupHeader(memorySource(b.bytes()))).fileId)
    expect(Buffer.from(a.bytes()).equals(Buffer.from(b.bytes()))).toBe(false)
  })
})

describe('schema versions', () => {
  // A made-up next schema version, to try what the real versions cannot show.
  const V2: Migration = {
    version: MIGRATIONS.length + 1,
    name: 'test: nicknames',
    sql: "ALTER TABLE customers ADD COLUMN nickname TEXT; UPDATE customers SET nickname = 'was ' || name; CREATE TABLE test_notes (id TEXT PRIMARY KEY, body TEXT NOT NULL);",
  }
  const BOTH = [...MIGRATIONS, V2]

  async function versionOneBackup(): Promise<{ file: Uint8Array; db: SqlDriver; rows: number }> {
    const db = blank()
    const ctx = shopContext(await openDatabase(db))
    await setBackupPassword(ctx, BACKUP_PASSWORD, { cost })
    const customer = await insertRow(ctx, 'customers', { name: 'Rahim' })
    await insertRow(ctx, 'customer_ledger', { customer_id: customer, amount_paise: 5000, kind: 'opening', at: ctx.now().toISOString() })
    const sink = memorySink()
    const summary = await writeBackup(ctx, 'stored', sink)
    return { file: sink.bytes(), db, rows: summary.rows }
  }

  it('a backup from a newer schema is refused, and nothing is made in the target', async () => {
    const db = blank()
    await db.exec('PRAGMA foreign_keys = ON')
    await migrate(db, BOTH)
    const device = await ensureDevice(db)
    const ctx: Ctx = { db, device, now: () => new Date() }
    await setBackupPassword(ctx, BACKUP_PASSWORD, { cost })
    const sink = memorySink()
    const summary = await writeBackup(ctx, 'stored', sink)
    expect(summary.header.schemaVersion).toBe(MIGRATIONS.length + 1)

    const target = blank()
    await expect(restoreBackup(target, memorySource(sink.bytes()), BACKUP_PASSWORD)).rejects.toThrow(/^This backup was made by a newer version of the app\. Update the app on this phone first, then restore\.$/)
    expect(await target.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([])
    // An app that knows that schema takes it.
    expect((await restoreBackup(target, memorySource(sink.bytes()), BACKUP_PASSWORD, { migrations: BOTH })).schema).toEqual({ from: BOTH.length, to: BOTH.length })
  })

  it('a backup from an older schema is restored, then brought up to date', async () => {
    const { file, db, rows } = await versionOneBackup()
    const target = blank()
    const report = await restoreBackup(target, memorySource(file), BACKUP_PASSWORD, { migrations: BOTH })
    expect(report.schema).toEqual({ from: MIGRATIONS.length, to: MIGRATIONS.length + 1 })
    expect(report.rows).toBe(rows)
    expect(await target.all('SELECT version FROM schema_migrations ORDER BY version')).toEqual(BOTH.map((m) => ({ version: m.version })))
    // The migration ran over the restored rows.
    expect(await target.all('SELECT name, nickname FROM customers')).toEqual([{ name: 'Rahim', nickname: 'was Rahim' }])
    expect(await target.all('SELECT * FROM test_notes')).toEqual([])
    expect(await dump(target, TOTALS)).toEqual(await dump(db, TOTALS))
    expect(await checkTotals(target)).toEqual([])
  })

  it('an older backup is not put into a database that is already past it', async () => {
    const { file } = await versionOneBackup()
    const target = blank()
    await target.exec('PRAGMA foreign_keys = ON')
    await migrate(target, BOTH)
    await expect(restoreBackup(target, memorySource(file), BACKUP_PASSWORD, { migrations: BOTH })).rejects.toThrow(/^This backup is from an older version of the app\. Restore it on a newly installed app, before anything else is set up\.$/)
    expect(await shopRows(target)).toBe(0)
  })

  it('a file of a newer format is refused before the password is asked', async () => {
    const { file } = await versionOneBackup()
    const header = await readBackupHeader(memorySource(file))
    // Rewrite the header as format 2, with its length and checksum put right.
    const { encodeHeader } = await import('../src/backup/format')
    const { headerEnd } = layout(file)
    const newer = join(encodeHeader({ ...header, format: 2 }).bytes, file.subarray(headerEnd))
    await expect(readBackupHeader(memorySource(newer))).rejects.toThrow(/^This backup was made by a newer version of the app\./)
    await expect(restoreBackup(blank(), memorySource(newer), BACKUP_PASSWORD)).rejects.toThrow(/newer version of the app/)
    // The honest header changed in any other way: every frame refuses it.
    const renamed = join(encodeHeader({ ...header, device: { ...header.device, billLetter: 'Z' } }).bytes, file.subarray(headerEnd))
    expect((await readBackupHeader(memorySource(renamed))).device.billLetter).toBe('Z')
    await expect(restoreBackup(blank(), memorySource(renamed), BACKUP_PASSWORD)).rejects.toThrow(/damaged/)
  })
})
