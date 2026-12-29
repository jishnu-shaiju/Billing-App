import type { SqlDriver } from './driver'
import { ensureDevice, type Device } from './device'
import { migrate, type MigrationResult } from './migrate'
import { MIGRATIONS } from './schema'

export type { RawConnection, RunResult, SqlDriver, SqlValue } from './driver'
export { serialized } from './driver'
export { ensureDevice, isBillLetter, type Device } from './device'
export { isId, newId } from './ids'
export { currentVersion, migrate, type Migration, type MigrationResult } from './migrate'
export { BASE_TABLES, LOCAL_TABLES, MIGRATIONS, SHOP_TABLES } from './schema'
export { checkTotals, rebuildTotals, type TotalMismatch } from './totals'
export { fromMilli, fromPaise, toMilli, toPaise } from './units'

export interface OpenedDatabase {
  db: SqlDriver
  device: Device
  migration: MigrationResult
}

/** Brings a database to the newest schema and makes sure this install has its device id. */
export async function openDatabase(db: SqlDriver, options: { deviceName?: string; now?: () => Date } = {}): Promise<OpenedDatabase> {
  const now = options.now ?? (() => new Date())
  await db.exec('PRAGMA foreign_keys = ON')
  const migration = await migrate(db, MIGRATIONS, now)
  const device = await ensureDevice(db, options.deviceName, now)
  return { db, device, migration }
}

export * from './activity'
export * from './billNumbers'
export * from './bills'
export * from './customers'
export * from './heldBills'
export * from './printJobs'
export * from './categories'
export * from './context'
export * from './products'
export * from './settings'
export * from './stock'

/** The context the queries take, for a database that has been opened. */
export function shopContext(opened: OpenedDatabase, now: () => Date = () => new Date()): import('./context').Ctx {
  return { db: opened.db, device: opened.device, now }
}
export * from './users'
export { splitSql } from './splitSql'
export * from './backup'
export { importVyapar, type VyaparReport } from './import/vyapar'
export * from './suppliers'
export * from './purchases'
export * from './cashRegister'
export * from './expenses'
export * from './returns'
export * from './reports'
export * from './employees'
export * from './stockTasks'
export * from './customerCredit'
export * from './offers'
export { importVyaparExpenses, type VyaparExpensesReport } from './import/vyaparExpenses'
export * from './shopTools'
export * from './photos'
export * from './designs'
export * from './alterations'
export * from './estimates'
export * from './daySummary'
export * from './reminders'
