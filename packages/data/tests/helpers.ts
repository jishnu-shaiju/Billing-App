import Database from 'better-sqlite3'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import { openDatabase, newId, type OpenedDatabase, type SqlDriver } from '../src/index'

/** A fresh in-memory database at the newest schema, with its device row. */
export async function freshDatabase(): Promise<OpenedDatabase> {
  return openDatabase(betterSqliteDriver(new Database(':memory:')))
}

export const AT = '2026-12-29T10:00:00.000Z'

/** The four stamp values every shop row needs, for inserts written out in tests. */
export const stamps = (deviceId: string) => [AT, AT, deviceId] as const

export async function addCategory(db: SqlDriver, deviceId: string, name = 'Grocery'): Promise<string> {
  const id = newId()
  await db.run('INSERT INTO categories (id, name, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?)', [id, name, ...stamps(deviceId)])
  return id
}

export async function addProduct(db: SqlDriver, deviceId: string, categoryId: string, name: string, barcode: string): Promise<string> {
  const id = newId()
  await db.run('INSERT INTO products (id, name, barcode, category_id, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, name, barcode, categoryId, ...stamps(deviceId)])
  return id
}

export async function moveStock(db: SqlDriver, deviceId: string, productId: string, qtyM: number, kind = 'adjust'): Promise<string> {
  const id = newId()
  await db.run('INSERT INTO stock_movements (id, product_id, qty_m, kind, at, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, productId, qtyM, kind, AT, ...stamps(deviceId)])
  return id
}
