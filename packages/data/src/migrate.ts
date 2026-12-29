import type { SqlDriver } from './driver'

/*
 * Schema versions. Version 1 is the whole first schema; a later change is a
 * new entry with the next number. A migration that has reached a shop is
 * never edited.
 */

export interface Migration {
  version: number
  name: string
  /** Statements run in one transaction. */
  sql: string
}

export interface MigrationResult {
  from: number
  to: number
  applied: number[]
}

export async function currentVersion(db: SqlDriver): Promise<number> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`)
  const row = await db.get<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_migrations')
  return row?.v ?? 0
}

export async function migrate(db: SqlDriver, migrations: readonly Migration[], now: () => Date = () => new Date()): Promise<MigrationResult> {
  const ordered = [...migrations].sort((a, b) => a.version - b.version)
  ordered.forEach((m, index) => {
    if (m.version !== index + 1) throw new Error(`Migrations must be numbered 1, 2, 3… without gaps (found ${m.version} at place ${index + 1}).`)
  })
  const from = await currentVersion(db)
  const newest = ordered.length
  if (from > newest) {
    throw new Error(`This data was made by a newer version of the app (schema ${from}; this app knows ${newest}). Install the newer app.`)
  }
  const applied: number[] = []
  for (const migration of ordered.slice(from)) {
    await db.transaction(async (tx) => {
      await tx.exec(migration.sql)
      await tx.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [migration.version, migration.name, now().toISOString()])
    })
    applied.push(migration.version)
  }
  return { from, to: from + applied.length, applied }
}
