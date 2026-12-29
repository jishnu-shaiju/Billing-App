import { Capacitor, registerPlugin } from '@capacitor/core'
import type { SqlDriver, SqlValue } from '@shop/data'

/*
 * A second SQLite file, opened read-only beside the shop's database (the
 * foreign* methods of android/…/ShopSqlitePlugin.kt). Used to read another
 * program's data for import. The file is first written into the app's
 * working folder with writeTemp() from ./files.
 *
 * Only one foreign file is open at a time; opening another closes the first.
 */
type Wire = string | number | null | { $b64: string }

interface ForeignPlugin {
  foreignOpen(options: { tempName: string }): Promise<void>
  foreignQuery(options: { sql: string; params: Wire[] }): Promise<{ rows: Record<string, Wire>[] }>
  foreignClose(): Promise<void>
  databaseList(): Promise<{ names: string[]; open: string | null }>
  databaseDelete(options: { name: string }): Promise<{ deleted: boolean }>
}

// The same native plugin as ./shopSqlite; Capacitor hands back the one already registered.
const plugin = registerPlugin<ForeignPlugin>('ShopSqlite')

const notHere = (): Promise<never> => Promise.reject(new Error('This works only in the Android app.'))

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function fromWire(row: Record<string, Wire>): Record<string, unknown> {
  for (const key of Object.keys(row)) {
    const value = row[key]
    if (value !== null && typeof value === 'object') (row as Record<string, unknown>)[key] = fromBase64(value.$b64)
  }
  return row
}

const READS = /^\s*(SELECT|PRAGMA|WITH|EXPLAIN)\b/i
const readOnly = (): never => {
  throw new Error('This database is read-only.')
}

/**
 * Opens the temp file `tempName` as a read-only database.
 * `run`, `exec` and anything that is not a query throw; `transaction` simply
 * runs its function (there is nothing to save). Close it when done.
 */
export async function openForeignDatabase(tempName: string): Promise<SqlDriver> {
  if (!Capacitor.isNativePlatform()) return notHere()
  await plugin.foreignOpen({ tempName })
  const all = async <T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> => {
    if (!READS.test(sql)) readOnly()
    const wire = params.map((p) => (p instanceof Uint8Array ? { $b64: toBase64(p) } : p))
    return (await plugin.foreignQuery({ sql, params: wire })).rows.map(fromWire) as T[]
  }
  const db: SqlDriver = {
    run: async () => readOnly(),
    all,
    get: async <T>(sql: string, params: readonly SqlValue[] = []) => (await all<T>(sql, params))[0],
    exec: async () => readOnly(),
    transaction: (fn) => fn(db),
    close: () => plugin.foreignClose(),
  }
  return db
}

/** Names of the database files in the app's private folder, and which one is open now. */
export function listDatabases(): Promise<{ names: string[]; open: string | null }> {
  return Capacitor.isNativePlatform() ? plugin.databaseList() : notHere()
}

/** Deletes a database file that is not open (for example the half-written target of a failed restore). */
export async function deleteDatabase(name: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return notHere()
  return (await plugin.databaseDelete({ name })).deleted
}
