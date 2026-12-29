import type { Database } from 'better-sqlite3'
import { serialized, type RawConnection, type SqlDriver, type SqlValue } from '../driver'

/*
 * better-sqlite3 behind the async interface: used by the tests now and by a
 * desktop application later. The caller opens the database and passes it in,
 * so this package does not load the native module by itself.
 */
export function betterSqliteDriver(db: Database): SqlDriver {
  db.pragma('foreign_keys = ON')
  const raw: RawConnection = {
    async run(sql, params) {
      return { changes: db.prepare(sql).run(...(params as SqlValue[])).changes }
    },
    async all(sql, params) {
      const statement = db.prepare(sql)
      // A statement that returns nothing (PRAGMA x = y, INSERT) has no rows to read.
      if (!statement.reader) {
        statement.run(...(params as SqlValue[]))
        return []
      }
      return statement.all(...(params as SqlValue[]))
    },
    async exec(sql) {
      db.exec(sql)
    },
    async close() {
      db.close()
    },
  }
  return serialized(raw)
}
