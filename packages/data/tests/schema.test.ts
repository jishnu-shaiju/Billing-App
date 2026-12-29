import { describe, expect, it } from 'vitest'
import { checkTotals, isId, LOCAL_TABLES, newId, rebuildTotals, SHOP_TABLES } from '../src/index'
import { addCategory, addProduct, AT, freshDatabase, moveStock, stamps } from './helpers'

interface Column { name: string; type: string; notnull: number; pk: number }

describe('schema version 1: rules for phase two', () => {
  it('lists every table as a shop table or a local one', async () => {
    const { db } = await freshDatabase()
    const tables = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((r) => r.name).sort()
    expect(tables).toEqual([...SHOP_TABLES, ...LOCAL_TABLES].sort())
  })

  it.each(SHOP_TABLES)('%s has a text id, the time stamps, soft delete and the device', async (table) => {
    const { db } = await freshDatabase()
    const columns = await db.all<Column>(`PRAGMA table_info(${table})`)
    const byName = new Map(columns.map((c) => [c.name, c]))
    expect(byName.get('id')).toMatchObject({ type: 'TEXT', pk: 1 })
    expect(byName.get('created_at')).toMatchObject({ type: 'TEXT', notnull: 1 })
    expect(byName.get('updated_at')).toMatchObject({ type: 'TEXT', notnull: 1 })
    expect(byName.get('deleted_at')).toMatchObject({ type: 'TEXT', notnull: 0 })
    expect(byName.get('device_id')).toMatchObject({ type: 'TEXT', notnull: 1 })
  })

  it('keeps money and quantities as whole numbers', async () => {
    const { db } = await freshDatabase()
    for (const table of SHOP_TABLES) {
      for (const column of await db.all<Column>(`PRAGMA table_info(${table})`)) {
        if (/_paise$|_m$/.test(column.name)) expect(`${table}.${column.name} ${column.type}`).toBe(`${table}.${column.name} INTEGER`)
        if (/price|amount|total|cash|qty|quantity/.test(column.name) && column.type !== 'TEXT') expect(`${table}.${column.name}`).toMatch(/_paise$|_m$/)
      }
    }
  })

  it('has no column that stores stock or a balance', async () => {
    const { db } = await freshDatabase()
    for (const table of ['products', 'customers', 'suppliers']) {
      const names = (await db.all<Column>(`PRAGMA table_info(${table})`)).map((c) => c.name)
      expect(names.filter((n) => /stock_qty|balance|outstanding|points/.test(n))).toEqual([])
    }
  })

  it('makes ids that are UUIDs and sort by time', () => {
    const early = newId(1_000)
    const late = newId(2_000)
    expect(isId(early)).toBe(true)
    expect(early < late).toBe(true)
    expect(new Set(Array.from({ length: 500 }, () => newId())).size).toBe(500)
    expect(isId('12')).toBe(false)
  })
})

describe('stock is the sum of its movements', () => {
  async function shop() {
    const opened = await freshDatabase()
    const category = await addCategory(opened.db, opened.device.id)
    const rice = await addProduct(opened.db, opened.device.id, category, 'Rice', 'R1')
    const stock = async () => (await opened.db.get<{ total: number }>('SELECT total FROM stock_levels WHERE product_id = ?', [rice]))?.total ?? 0
    return { ...opened, rice, stock }
  }

  it('adds each movement to the running total', async () => {
    const { db, device, rice, stock } = await shop()
    await moveStock(db, device.id, rice, 50_000, 'purchase')
    await moveStock(db, device.id, rice, -1_500, 'sale')
    await moveStock(db, device.id, rice, -250, 'wastage')
    expect(await stock()).toBe(48_250)
    expect(await checkTotals(db)).toEqual([])
  })

  it('takes a movement out of the total when it is marked deleted, and back when restored', async () => {
    const { db, device, rice, stock } = await shop()
    await moveStock(db, device.id, rice, 10_000)
    const wrong = await moveStock(db, device.id, rice, 3_000)
    await db.run('UPDATE stock_movements SET deleted_at = ? WHERE id = ?', [AT, wrong])
    expect(await stock()).toBe(10_000)
    await db.run('UPDATE stock_movements SET deleted_at = NULL WHERE id = ?', [wrong])
    expect(await stock()).toBe(13_000)
    expect(await checkTotals(db)).toEqual([])
  })

  it('refuses to change the quantity of a movement or to remove one', async () => {
    const { db, device, rice, stock } = await shop()
    const id = await moveStock(db, device.id, rice, 10_000)
    await expect(db.run('UPDATE stock_movements SET qty_m = 1 WHERE id = ?', [id])).rejects.toThrow(/never changed/)
    await expect(db.run('DELETE FROM stock_movements WHERE id = ?', [id])).rejects.toThrow(/never deleted/)
    await db.run("UPDATE stock_movements SET note = 'checked' WHERE id = ?", [id])
    expect(await stock()).toBe(10_000)
  })

  it('finds and repairs a running total that has gone wrong', async () => {
    const { db, device, rice, stock } = await shop()
    await moveStock(db, device.id, rice, 10_000)
    await db.run('UPDATE stock_levels SET total = 7 WHERE product_id = ?', [rice])
    expect(await checkTotals(db)).toEqual([{ totals: 'stock_levels', owner: rice, kept: 7, summed: 10_000 }])
    await rebuildTotals(db)
    expect(await stock()).toBe(10_000)
    expect(await checkTotals(db)).toEqual([])
  })

  it('adds 0.1 kg a thousand times to exactly 100 kg', async () => {
    const { db, device, rice, stock } = await shop()
    await db.transaction(async (tx) => {
      for (let i = 0; i < 1000; i += 1) await moveStock(tx, device.id, rice, 100)
    })
    expect(await stock()).toBe(100_000)
  })
})

describe('what customers and suppliers owe is the sum of their ledger', () => {
  it('adds credit bills and payments for a customer; below zero is an advance', async () => {
    const { db, device } = await freshDatabase()
    const customer = newId()
    await db.run('INSERT INTO customers (id, name, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?)', [customer, 'Sunil', ...stamps(device.id)])
    const entry = (amount: number, kind: string) =>
      db.run('INSERT INTO customer_ledger (id, customer_id, amount_paise, kind, at, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [newId(), customer, amount, kind, AT, ...stamps(device.id)])
    const balance = async () => (await db.get<{ total: number }>('SELECT total FROM customer_balances WHERE customer_id = ?', [customer]))?.total
    await entry(50_000, 'credit_sale')
    await entry(-20_000, 'payment')
    expect(await balance()).toBe(30_000)
    await entry(-45_000, 'payment')
    expect(await balance()).toBe(-15_000)
    expect(await checkTotals(db)).toEqual([])
  })

  it('adds purchases and payments for a supplier', async () => {
    const { db, device } = await freshDatabase()
    const supplier = newId()
    await db.run('INSERT INTO suppliers (id, name, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?)', [supplier, 'Fresh Farms', ...stamps(device.id)])
    for (const [amount, kind] of [[120_000, 'purchase'], [-70_000, 'payment']] as const) {
      await db.run('INSERT INTO supplier_ledger (id, supplier_id, amount_paise, kind, at, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [newId(), supplier, amount, kind, AT, ...stamps(device.id)])
    }
    expect((await db.get<{ total: number }>('SELECT total FROM supplier_balances WHERE supplier_id = ?', [supplier]))?.total).toBe(50_000)
  })
})

describe('other rules of the schema', () => {
  it('lets a phone have only one open cash register day', async () => {
    const { db, device } = await freshDatabase()
    const open = () => db.run("INSERT INTO cash_sessions (id, status, opened_at, created_at, updated_at, device_id) VALUES (?, 'open', ?, ?, ?, ?)", [newId(), AT, ...stamps(device.id)])
    await open()
    await expect(open()).rejects.toThrow(/UNIQUE/)
    await db.run("UPDATE cash_sessions SET status = 'closed'")
    await open()
  })

  it('lets a barcode be used again after its product is marked deleted', async () => {
    const { db, device } = await freshDatabase()
    const category = await addCategory(db, device.id)
    const first = await addProduct(db, device.id, category, 'Soap', '890')
    await expect(addProduct(db, device.id, category, 'Other soap', '890')).rejects.toThrow(/UNIQUE/)
    await db.run('UPDATE products SET deleted_at = ? WHERE id = ?', [AT, first])
    await addProduct(db, device.id, category, 'Other soap', '890')
  })

  it('keeps one bill series per phone, series and financial year', async () => {
    const { db, device } = await freshDatabase()
    const add = (deviceId: string, year: string) =>
      db.run("INSERT INTO bill_sequences (id, series, financial_year, created_at, updated_at, device_id) VALUES (?, 'invoice', ?, ?, ?, ?)", [newId(), year, AT, AT, deviceId])
    await add(device.id, '2627')
    await add(device.id, '2728')
    await add('another-phone', '2627')
    await expect(add(device.id, '2627')).rejects.toThrow(/UNIQUE/)
  })

  it('refuses a row that points at a record that does not exist', async () => {
    const { db, device } = await freshDatabase()
    await expect(addProduct(db, device.id, 'no-such-category', 'Ghost', 'G1')).rejects.toThrow(/FOREIGN KEY/)
  })
})
