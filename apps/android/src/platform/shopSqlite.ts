import { registerPlugin } from '@capacitor/core'
import { serialized, splitSql, type RawConnection, type SqlDriver, type SqlValue } from '@shop/data'

/*
 * The app's own small SQLite plugin (android/app/src/main/java/…/ShopSqlitePlugin.kt).
 * It runs one statement at a time exactly as given; nothing is rewritten on
 * the way. Bytes travel as { $b64: "…" }.
 */
type Wire = string | number | null | { $b64: string }

interface ShopSqlitePlugin {
  open(options: { name: string }): Promise<{ sqliteVersion: string }>
  run(options: { sql: string; params: Wire[] }): Promise<{ changes: number }>
  query(options: { sql: string; params: Wire[] }): Promise<{ rows: Record<string, Wire>[] }>
  begin(): Promise<void>
  commit(): Promise<void>
  rollback(): Promise<void>
  close(): Promise<void>
}

const plugin = registerPlugin<ShopSqlitePlugin>('ShopSqlite')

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

const toWire = (params: readonly SqlValue[]): Wire[] => params.map((p) => (p instanceof Uint8Array ? { $b64: toBase64(p) } : p))

function fromWire(row: Record<string, Wire>): Record<string, unknown> {
  for (const key of Object.keys(row)) {
    const value = row[key]
    if (value !== null && typeof value === 'object') (row as Record<string, unknown>)[key] = fromBase64(value.$b64)
  }
  return row
}

const READS = /^\s*(SELECT|PRAGMA|WITH|EXPLAIN)\b/i

export async function openShopDatabase(name: string): Promise<{ db: SqlDriver; sqliteVersion: string }> {
  const { sqliteVersion } = await plugin.open({ name })
  const raw: RawConnection = {
    run: (sql, params) => plugin.run({ sql, params: toWire(params) }),
    all: async (sql, params) => {
      if (!READS.test(sql)) {
        await plugin.run({ sql, params: toWire(params) })
        return []
      }
      return (await plugin.query({ sql, params: toWire(params) })).rows.map(fromWire)
    },
    exec: async (sql) => {
      for (const statement of splitSql(sql)) {
        if (READS.test(statement)) await plugin.query({ sql: statement, params: [] })
        else await plugin.run({ sql: statement, params: [] })
      }
    },
    begin: () => plugin.begin(),
    commit: () => plugin.commit(),
    rollback: () => plugin.rollback(),
    close: () => plugin.close(),
  }
  return { db: serialized(raw), sqliteVersion }
}
